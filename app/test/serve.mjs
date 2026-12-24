// Serve the exported browser app and a freshly seeded local Aegis server from one origin.
// Start it with start.ps1, which supplies DATABASE_URL. `node serve.mjs --stop` cleans up a run.
import {execFileSync, spawn} from 'node:child_process';
import {closeSync, createReadStream, existsSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
// Lanes let several runs test different builds side by side. Lane 0 serves app/dist.
const lane = Number(process.env.APP_TEST_LANE || 0);
if (!Number.isInteger(lane) || lane < 0 || lane > 9) throw new Error('APP_TEST_LANE must be 0 to 9.');
const payments = process.env.APP_TEST_PAYMENTS || 'off';
if (!['off', 'fake', 'test', 'cashfree'].includes(payments)) throw new Error('APP_TEST_PAYMENTS must be off, fake, test or cashfree.');
const cashfree = payments === 'cashfree' ? JSON.parse(readFileSync(path.join(root, '.aegis', 'cashfree-test.json'), 'utf8')) : null;
// Razorpay's own test mode. The keys stay in this private file and no real money moves.
const razorpay = payments === 'test' ? JSON.parse(readFileSync(path.join(root, '.aegis', 'razorpay-test.json'), 'utf8')) : null;
const suffix = lane ? `-${lane}` : '';
const dist = lane ? path.join(root, 'target', `app-dist-${lane}`) : path.join(root, 'app', 'dist');
const stateFile = path.join(root, '.aegis', `app-test${suffix}.json`);
const API_PORT = 4183 + lane, WEB_PORT = 8099 + lane;
const DB_NAME = /^aegis_carbon_app_\d+$/;
const log = text => console.error(`[app-test] ${text}`);

// Check before parsing: an invalid URL error would print the password.
if (!URL.canParse(process.env.DATABASE_URL || '')) throw new Error('Set DATABASE_URL, or use start.ps1.');
const dbUrl = new URL(process.env.DATABASE_URL);
if (dbUrl.hostname !== '127.0.0.1' || dbUrl.port !== '55483') throw new Error('Use only the local cluster on port 55483.');

// Drop inherited settings that could redirect psql or change how the server runs.
const cleanEnv = Object.fromEntries(Object.entries(process.env)
  .filter(([k]) => !/^(PG|AEGIS_|DATABASE_URL$|ANTHROPIC_)/i.test(k)));
const psql = sql => execFileSync(path.join(process.env.ProgramFiles, 'PostgreSQL', '18', 'bin', 'psql.exe'),
  ['-X', '-w', '-h', dbUrl.hostname, '-p', dbUrl.port, '-U', decodeURIComponent(dbUrl.username), '-d', 'postgres',
   '-v', 'ON_ERROR_STOP=1', '-qtAc', sql],
  {encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
   env: {...cleanEnv, PGPASSWORD: decodeURIComponent(dbUrl.password)}}).trim();

// A process id can be reused, so remember when each process started as well.
const started = pid => execFileSync('powershell.exe', ['-NoProfile', '-Command',
  `$p = Get-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue; if ($p) { $p.StartTime.ToFileTimeUtc() }; exit 0`],
  {encoding: 'utf8', windowsHide: true}).trim();
const alive = p => started(p.pid) === p.started;
const sleep = ms => new Promise(done => setTimeout(done, ms));

async function cleanup(state) {
  if (!DB_NAME.test(state.database)) throw new Error('Unexpected database name in the state file.');
  for (const p of state.processes) {
    if (p.pid === process.pid || !alive(p)) continue;
    process.kill(p.pid);
    for (let i = 0; i < 20 && alive(p); i++) await sleep(250);
  }
  psql(`DROP DATABASE IF EXISTS ${state.database} WITH (FORCE)`);
  rmSync(path.join(root, '.aegis', `${state.database}-accounts.txt`), {force: true});
  rmSync(stateFile, {force: true});
}

function newest(...names) {
  let latest = 0;
  for (const name of names) {
    const full = path.join(root, name);
    const files = statSync(full).isDirectory()
      ? readdirSync(full, {recursive: true}).map(f => path.join(full, f)) : [full];
    for (const file of files) {
      const stat = statSync(file);
      if (stat.isFile()) latest = Math.max(latest, stat.mtimeMs);
    }
  }
  return latest;
}

// Windows refuses to replace a program that is running.
function inUse(file) {
  try { closeSync(openSync(file, 'r+')); return false; } catch (err) { return err.code !== 'ENOENT'; }
}

// Return a current server program, building it if the sources are newer.
function build() {
  const age = file => statSync(file, {throwIfNoEntry: false})?.mtimeMs ?? 0;
  const sources = newest('src', 'migrations', 'Cargo.toml', 'Cargo.lock');
  let target = path.join(root, 'target');
  const program = () => path.join(target, 'debug', 'aegis.exe');
  if (age(program()) >= sources) return program();
  // Another preview may be running the old program. Leave it alone and build beside it.
  if (inUse(program())) {
    target = path.join(target, 'app-test');
    if (age(program()) >= sources) return program();
  }
  log(`Building ${program()}`);
  execFileSync('cargo', ['build', '--target-dir', target], {cwd: root, stdio: ['ignore', 2, 2], windowsHide: true});
  // Cargo does not notice a newly added migration by itself.
  if (age(program()) < newest('migrations')) throw new Error('A migration is newer than the server. Touch src/market.rs and retry.');
  return program();
}

const portFree = (port, host) => new Promise((done, fail) => {
  const probe = net.createServer().once('error', () => fail(new Error(`Port ${port} is already in use.`)));
  probe.listen(port, host, () => probe.close(done));
});

const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.map': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.ttf': 'font/ttf',
  '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary'};
const isFile = file => statSync(file, {throwIfNoEntry: false})?.isFile() ?? false;
const proxied = url => /^\/(api|auth|photos)\//.test(url);

function serveFile(req, res) {
  const plain = (code, text) => res.writeHead(code, {'content-type': 'text/plain; charset=utf-8'}).end(text);
  if (!['GET', 'HEAD'].includes(req.method)) return plain(405, 'Method not allowed');
  let name;
  try { name = decodeURIComponent(req.url.split(/[?#]/)[0]); } catch { return plain(400, 'Bad path'); }
  if (name.includes('\0')) return plain(400, 'Bad path');
  let file = path.join(dist, name);
  if (file !== dist && !file.startsWith(dist + path.sep)) return plain(404, 'Not found');
  if (!isFile(file)) {
    // Routes fall back to the app. A missing asset stays a 404.
    if (path.extname(name)) return plain(404, 'Not found');
    file = path.join(dist, 'index.html');
    if (!isFile(file)) return plain(503, 'app/dist is missing. Run: npx expo export --platform web');
  }
  res.writeHead(200, {'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store'});
  if (req.method === 'HEAD') return res.end();
  createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

function handle(req, res) {
  if (!proxied(req.url)) return serveFile(req, res);
  const upstream = http.request({host: '127.0.0.1', port: API_PORT, method: req.method, path: req.url, headers: req.headers}, reply => {
    res.writeHead(reply.statusCode, reply.rawHeaders);
    reply.on('error', () => res.destroy()).pipe(res);
  });
  upstream.on('error', () => {
    if (res.headersSent) return res.destroy();
    res.writeHead(502, {'content-type': 'application/json'}).end('{"error":"The local server is unavailable."}');
  });
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
}

function upgrade(req, socket, head) {
  if (!proxied(req.url)) return socket.destroy();
  const upstream = net.connect(API_PORT, '127.0.0.1', () => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    upstream.write(lines.join('\r\n') + '\r\n\r\n');
    upstream.write(head);
    upstream.pipe(socket).pipe(upstream);
  });
  for (const [from, to] of [[socket, upstream], [upstream, socket]]) from.on('error', () => to.destroy()).on('close', () => to.destroy());
}

async function start() {
  if (existsSync(stateFile)) throw new Error('A run is already recorded in .aegis/app-test.json. Stop it with start.ps1 -Stop.');
  await portFree(API_PORT, '127.0.0.1');
  for (const host of ['127.0.0.1', '::1']) await portFree(WEB_PORT, host);
  const exe = build();

  const database = `aegis_carbon_app_${Date.now()}${lane}`;
  const accounts = path.join(root, '.aegis', `${database}-accounts.txt`);
  const state = {database, accounts, processes: [{pid: process.pid, started: started(process.pid)}]};
  const save = flag => writeFileSync(stateFile, JSON.stringify(state), {flag});
  psql(`CREATE DATABASE ${database}`);
  let stopping = false;
  const stop = async (code, why) => {
    if (stopping) return;
    stopping = true;
    log(why);
    try { await cleanup(state); } catch (err) { log(`Cleanup failed: ${err.message}`); code = 1; }
    process.exit(code);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(signal, () => stop(0, 'Stopping.'));
  try {
    save('wx');
    const url = new URL(dbUrl);
    url.pathname = '/' + database;
    const env = {...cleanEnv, DATABASE_URL: url.href, AEGIS_LOCAL_HTTP: '1', AEGIS_PORT: String(API_PORT),
      AEGIS_GOOGLE: 'fake', AEGIS_PAYMENTS: cashfree ? 'test' : payments, AEGIS_PUSH: 'off', AEGIS_REGISTER_PER_HOUR: '500',
      AEGIS_LOGIN_PER_15_MIN: '500', AEGIS_WRITES_PER_MIN: '2000', AEGIS_REQUESTS_PER_MIN: '100000', AEGIS_GUESTS_PER_HOUR: '5000'};
    if (razorpay) Object.assign(env, {AEGIS_RAZORPAY_KEY_ID: razorpay.id, AEGIS_RAZORPAY_KEY_SECRET: razorpay.secret, AEGIS_RAZORPAY_WEBHOOK_SECRET: 'local-test-webhook'});
    if (cashfree) Object.assign(env, {AEGIS_PAYMENT_PROVIDER: 'cashfree', AEGIS_CASHFREE_APP_ID: cashfree.id, AEGIS_CASHFREE_SECRET: cashfree.secret, AEGIS_PUBLIC_URL: `http://localhost:${API_PORT}`});
    // A pretend mail server. The last message is kept in a file for the tests.
    const mail = stateFile.replace(/\.json$/, '-mail.txt'), address = stateFile.replace(/\.json$/, '-smtp.txt');
    writeFileSync(mail, '');
    const post = net.createServer(socket => {
      let text = '', body = false;
      const say = line => socket.write(line + '\r\n');
      say('220 test');
      socket.on('error', () => {}).on('data', chunk => {
        text += chunk;
        for (let end; (end = text.indexOf(body ? '\r\n.\r\n' : '\r\n')) >= 0;) {
          const line = text.slice(0, end);
          text = text.slice(end + (body ? 5 : 2));
          if (body) { writeFileSync(mail, line); body = false; say('250 ok'); }
          else if (line === 'DATA') { body = true; say('354 go'); }
          else if (line === 'QUIT') { say('221 bye'); socket.end(); }
          else say('250 ok');
        }
      });
    });
    await new Promise((done, fail) => post.once('error', fail).listen(0, '127.0.0.1', done));
    writeFileSync(address, `smtp://127.0.0.1:${post.address().port}`);
    Object.assign(env, {AEGIS_SMTP_FILE: address, AEGIS_MAIL_FROM: 'Aegis <test@example.com>'});
    const run = (file, args, extra) => spawn(file, args, {cwd: root, env: {...env, ...extra}, stdio: ['ignore', 2, 2], windowsHide: true});
    const server = run(exe, []);
    server.on('error', err => stop(1, `The server did not start: ${err.message}`));
    server.on('exit', code => stop(1, `The server exited (${code}).`));
    state.processes.push({pid: server.pid, started: started(server.pid)});
    save('w');
    const base = `http://127.0.0.1:${API_PORT}`;
    for (let i = 0; ; i++) {
      const ready = await fetch(base + '/api/market', {method: 'POST', headers: {'content-type': 'application/json'},
        body: '{"action":"google_options"}'}).then(r => r.ok, () => false);
      if (ready) break;
      if (i >= 60) throw new Error('The server did not become ready.');
      await sleep(500);
    }
    const code = await new Promise((done, fail) => run(process.execPath, [path.join(root, 'scripts', 'seed-explore.mjs')],
      {AEGIS_SEED_BASE: base, AEGIS_PREVIEW_EXE: exe}).on('error', fail).on('exit', done));
    if (code !== 0) throw new Error('Seeding failed.');
    for (const host of ['127.0.0.1', '::1']) {
      await new Promise((done, fail) => http.createServer(handle).on('upgrade', upgrade).once('error', fail).listen(WEB_PORT, host, done));
    }
    console.log(JSON.stringify({origin: `http://localhost:${WEB_PORT}`, database, accounts}));
  } catch (err) {
    await stop(1, err.message);
  }
}

if (process.argv.includes('--stop')) {
  if (existsSync(stateFile)) {
    const state = JSON.parse(readFileSync(stateFile, 'utf8'));
    await cleanup(state);
    console.log(`Stopped and dropped ${state.database}.`);
  } else console.log('Nothing to stop.');
} else await start();
