// Node 22. AEGIS_LOAD_BASE=http://127.0.0.1:4197, optional AEGIS_LOAD_OUT.
// One run is one request or one five-page walk. Latencies include JSON decoding.
import { writeFile } from 'node:fs/promises';

const mix = ['first', 'filtered', 'paging', 'me'];
const filters = [{ game: 'valorant' }, { game: 'valorant', language: 'English' }, { sort: 'price', kind: 'weekly_plan' }];

function endpoint(base) {
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/i.test(base)) {
    throw new Error('AEGIS_LOAD_BASE must be an HTTP(S) origin on 127.0.0.1 or localhost.');
  }
  const url = new URL('/api/market', base);
  url.hostname = '127.0.0.1';
  return url;
}

function setting(name, fallback, max) {
  const n = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(name + ' must be an integer from 1 to ' + max);
  return n;
}

async function post(url, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      redirect: 'error', signal: controller.signal
    });
    const data = await res.json();
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return data;
  } finally {
    clearTimeout(timer);
  }
}

function percentile(sorted, p) {
  return +sorted[Math.ceil(sorted.length * p / 100) - 1].toFixed(2);
}

async function measure(scenario, runs, concurrency, send) {
  const times = [];
  let job = 0, errors = 0, firstError;
  async function worker() {
    while (job < runs) {
      const i = job++;
      const mixed = scenario === 'mixed';
      const kind = mixed ? mix[i % mix.length] : scenario;
      const iteration = mixed ? Math.floor(i / mix.length) : i;
      const body = kind === 'me' ? { action: 'me' } : { action: 'browse' };
      if (kind === 'filtered') Object.assign(body, filters[iteration % filters.length]);
      const pages = kind === 'paging' ? 5 : 1;
      for (let page = 1; page <= pages; page++) {
        const start = performance.now();
        try {
          const data = await send(body);
          if (kind === 'me') {
            if (data !== null) throw new Error('Expected guest me');
          } else if (!Array.isArray(data?.coaches) || !data.coaches.length) {
            throw new Error('Expected seeded listings');
          }
          if (page < pages) {
            if (typeof data.next !== 'string' || !data.next || data.next === body.cursor) {
              throw new Error('Missing or repeated next cursor');
            }
            body.cursor = data.next;
          }
        } catch (error) {
          firstError ??= error.message;
          errors++;
          break;
        } finally {
          times.push(performance.now() - start);
        }
      }
    }
  }
  const begin = performance.now();
  await Promise.all(Array.from({ length: Math.min(concurrency, runs) }, worker));
  const elapsed = performance.now() - begin;
  times.sort((a, b) => a - b);
  return {
    scenario, requests: times.length, requestsPerSec: +(times.length * 1000 / elapsed).toFixed(2),
    p50Ms: percentile(times, 50), p95Ms: percentile(times, 95), p99Ms: percentile(times, 99),
    errors, firstError
  };
}

async function main() {
  const url = endpoint(process.env.AEGIS_LOAD_BASE);
  const runs = setting('AEGIS_LOAD_RUNS', 500, 10000);
  const concurrency = setting('AEGIS_LOAD_CONCURRENCY', 10, 64);
  const send = body => post(url, body);
  const results = [];
  for (const scenario of [...mix, 'mixed']) {
    await measure(scenario, concurrency, concurrency, send); // Warm up the pool.
    results.push(await measure(scenario, runs, concurrency, send));
  }
  console.table(results);
  const json = JSON.stringify({ runs, concurrency, results }, null, 2);
  if (process.env.AEGIS_LOAD_OUT) await writeFile(process.env.AEGIS_LOAD_OUT, json + '\n');
  else console.log(json);
  if (results.some(row => row.errors)) process.exitCode = 1;
}

// Offline checks: node --test tests/load.mjs
if (process.env.NODE_TEST_CONTEXT || process.execArgv.includes('--test')) {
  const { test } = await import('node:test');
  const { default: assert } = await import('node:assert/strict');

  test('only literal loopback origins reach the marketplace', () => {
    for (const base of [undefined, 'https://example.org', 'http://localhost.example.org',
      'http://localhost@other', 'http://127.1', 'file://localhost', 'http://127.0.0.1/path']) {
      assert.throws(() => endpoint(base));
    }
    assert.equal(endpoint('http://localhost:4197/').href, 'http://127.0.0.1:4197/api/market');
  });

  test('mixed workers follow independent cursors and count each request', async () => {
    let active = 0, peak = 0, guests = 0, filtered = 0, walks = 0;
    const row = await measure('mixed', 8, 3, async body => {
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      if (body.action === 'me') { guests++; return null; }
      if (body.game) filtered++;
      const page = Number(body.cursor ?? 0) + 1;
      if (page === 5) walks++;
      return { coaches: [{}], next: String(page) };
    });
    assert.deepEqual([row.requests, row.errors, peak, guests, filtered, walks], [16, 0, 3, 2, 2, 2]);
  });

  test('short walks and failed requests count once and release the worker', async () => {
    let calls = 0;
    const row = await measure('paging', 3, 1, async () => {
      if (++calls === 1) throw new Error('offline');
      return { coaches: [{}], next: 'stuck' };
    });
    assert.deepEqual([row.requests, row.errors], [5, 3]);
    assert.equal(percentile([1, 2, 3, 4], 50), 2);
    assert.equal(percentile([1, 2, 3, 4], 99), 4);
  });
} else {
  await main();
}
