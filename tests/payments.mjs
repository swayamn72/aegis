// Run only through check-market -Test payments or the disposable role drill.
import assert from 'node:assert/strict';
import {execFile, execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {promisify} from 'node:util';

assert.equal(process.env.AEGIS_PAYMENTS, undefined, 'Run this fixture with AEGIS_PAYMENTS unset');
const url = new URL(process.env.DATABASE_URL);
assert.match(url.pathname, /^\/aegis_check_[a-f0-9]{32}$/);
assert.equal(url.hostname, '127.0.0.1');
const run = randomUUID().slice(0, 8);
const execute = promisify(execFile);
const exe = 'target/debug/aegis.exe';

// The wrapper supplies PGPASSWORD. Never pass a connection string on argv.
async function psql(sql) {
  const {stdout} = await execute(process.env.ProgramFiles+'\\PostgreSQL\\18\\bin\\psql.exe',
    ['-X', '-h', url.hostname, '-p', url.port, '-U', process.env.AEGIS_TEST_SQL_USER || decodeURIComponent(url.username),
      '-d', url.pathname.slice(1), '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-qtAc', sql],
    {encoding:'utf8', windowsHide:true});
  return stdout.trim();
}

function purge(...args) {
  const env = process.env.AEGIS_TEST_PURGE_URL ?
    {...process.env, DATABASE_URL:process.env.AEGIS_TEST_PURGE_URL} : process.env;
  return JSON.parse(execFileSync(exe, ['purge', ...args], {env, encoding:'utf8'}));
}

function client() {
  let cookie = '';
  return async (action, params={}) => {
    const res = await fetch('http://127.0.0.1:4198/api/market', {
      method:'POST', headers:{'content-type':'application/json', ...(cookie && {cookie})},
      body:JSON.stringify({action, ...params}),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const data = await res.json();
    assert.equal(res.status, 200, action+' '+(data?.error || ''));
    return data;
  };
}

async function account(prefix) {
  const api = client(), login = {username:prefix+'_'+run, password:randomUUID()};
  await api('register', {...login, birthDate:'1995-05-05', acceptTerms:true});
  return {api, login};
}

assert.equal(execFileSync(exe, ['payments-status'], {encoding:'utf8'}).trim(), 'Payments off');
await client()('browse');
const seller = await account('PayCoach'), player = await account('PayUser');
const slot = Math.ceil(Date.now()/3600000)*3600+3600;
const title = 'Practice '+run;
await seller.api('apply', {game:'Arena', language:run, specialty:'Aim', bio:'Practice',
  achievement:'Finalist', slots:[slot]});
const coachId = (await seller.api('mine')).application.id;
const offerId = (await seller.api('offer', {game:'moba', kind:'session', format:'solo',
  title, units:1, price:100})).id;
const {id:request} = await player.api('request', {coachId, offerId, slot});
await seller.api('respond', {id:request, status:'accepted'});
const playerId = await psql(`SELECT player_id FROM coach_requests WHERE id='${request}'`);
assert.equal(await psql(`SELECT status,price,player_fee,seller_fee FROM coach_requests WHERE id='${request}'`),
  'accepted|100|5|15');
assert.equal(await psql(`SELECT count(*) FROM payments WHERE request_id='${request}'`), '0');

const now = Math.floor(Date.now()/1000);
function payment(share=8500) {
  return psql(`INSERT INTO payments(request_id,player,coach,title,game,slot,units_total,provider,
      provider_order,mode,total,price,player_fee,seller_fee,coach_share,aegis_fee,gst_in_fee,status,created,updated)
    SELECT id,player_id,coach_id,title,game,slot,units_total,'razorpay','${randomUUID()}','instant',
      10500,10000,500,1500,${share},2000,305,'created',${now},${now}
    FROM coach_requests WHERE id='${request}' RETURNING id`);
}
const first = await payment(), second = await payment();
assert.ok(first && second && first!==second);
await assert.rejects(payment(8501), /23514/);
const change = set => psql(`UPDATE payments SET ${set} WHERE id='${first}'`);
await assert.rejects(change('total=1'), /Immutable payment fields/);
await assert.rejects(change("player='unknown'"), /Immutable payment fields/);
await assert.rejects(change('request_id=NULL'), /Immutable payment fields/);
await assert.rejects(change("status='captured'"), /Illegal payment transition/);
await assert.rejects(change('refunded=10'), /maintained by refunds/);
const pair = `('${first}','${second}')`;
for (const status of ['authorised','captured']) {
  await psql(`UPDATE payments SET status='${status}' WHERE id IN ${pair}`);
}
await psql(`INSERT INTO payout_accounts(account_id,provider,provider_account,kyc,updated)
  VALUES ('${coachId}','razorpay','acct_${run}','active',${now})`);
const transfer = await psql(`INSERT INTO transfers(payment_id,coach,amount,status,release_after,created,updated)
  VALUES ('${first}','${coachId}',8500,'pending',${slot+3*86400},${now},${now}) RETURNING id`);
const move = set => psql(`UPDATE transfers SET ${set} WHERE id='${transfer}'`);
await assert.rejects(move('amount=1'), /Immutable transfer fields/);
await assert.rejects(move("status='released'"), /Illegal transfer transition/);
await move("status='held'");

const refund = (id, amount) => `INSERT INTO refunds(payment_id,amount,reason,status,created,updated)
  VALUES ('${id}',${amount},'staff','pending',${now},${now}) RETURNING id`;
const balance = id => psql(`SELECT refunded FROM payments WHERE id='${id}'`);
const a = await psql(refund(first, 4000)), b = await psql(refund(first, 6500));
assert.equal(await balance(first), '10500');
await assert.rejects(psql(refund(first, 1)), /Refund exceeds payment total/);
await assert.rejects(psql(`UPDATE refunds SET amount=1 WHERE id='${a}'`), /Immutable refund fields/);
await psql(`UPDATE refunds SET status='processed' WHERE id='${a}'`);
await assert.rejects(psql(`UPDATE refunds SET status='failed' WHERE id='${a}'`), /Illegal refund transition/);
await psql(`UPDATE refunds SET status='failed' WHERE id='${b}'`);
assert.equal(await balance(first), '4000');

// Keep the winning transaction open while the other connection tries to reserve.
const results = await Promise.all([6000,6000].map(amount =>
  psql(`BEGIN; ${refund(second, amount)}; SELECT pg_sleep(0.2); COMMIT`)
    .then(() => true, error => {
      assert.match(error.stderr, /Refund exceeds payment total/);
      return false;
    })));
assert.equal(results.filter(Boolean).length, 1);
assert.equal(await balance(second), '6000');
assert.equal(await psql(`SELECT count(*) FROM refunds WHERE payment_id='${second}'`), '1');

// First second of 1 April IST. A rolled-back allocation must leave no gap.
const april = Date.parse('2026-03-31T18:30:00Z')/1000;
const issue = (id, at=april) => `SELECT fy,seq,number,fee,gst FROM issue_fee_invoice('${id}',${at})`;
assert.match(await psql(`BEGIN; ${issue(first, april-1)}; ROLLBACK`), /^2025-26\|/);
const rolledBack = await psql(`BEGIN; ${issue(first)}; ROLLBACK`);
const invoices = await Promise.all([first,second].map(id => psql(`BEGIN; ${issue(id)}; SELECT pg_sleep(0.2); COMMIT`)));
const start = Number(rolledBack.split('|')[1]);
assert.deepEqual(invoices.slice().sort(), [start,start+1].map(n =>
  `2026-27|${n}|AEG/2026-27/${String(n).padStart(6,'0')}|2000|305`).sort());
assert.equal(await psql(issue(first)), invoices[0]);
await assert.rejects(psql(`UPDATE fee_invoices SET number='x' WHERE payment_id='${first}'`),
  /Immutable fee invoice/);

for (const who of [player,seller]) {
  const file = await who.api('export');
  const record = file.payments.find(p => p.id===first);
  assert.equal(record.role, who===player ? 'player' : 'coach');
  assert.equal(record.title, title);
  assert.equal(record.total, 10500);
  assert.equal(record.refunded, 4000);
  assert.equal(record.status, 'captured');
  assert.equal(record.created, now);
  assert.equal(record.provider_order, undefined);
  const returned = file.refunds.find(r => r.id===a);
  assert.deepEqual(returned, {id:a, payment_id:first, title, amount:4000, reason:'staff',
    status:'processed', created:now, updated:now});
}

// Multiple pages within one payment exercise both halves of the refund cursor.
await psql(`INSERT INTO refunds(payment_id,amount,reason,status,created,updated)
  SELECT '${first}',1,'staff','failed',${now},${now} FROM generate_series(1,130)`);
assert.equal(await balance(first), '4000');
const page = await player.api('export');
assert.equal(page.refunds.length, 128);
const rest = await player.api('export', {after:page.next});
assert.equal(rest.next, null);
const all = [...page.refunds, ...rest.refunds];
assert.equal(all.length, 133);
assert.equal(new Set(all.map(r => r.id)).size, 133);

await player.api('delete_account', player.login);
await seller.api('delete_account', seller.login);
assert.equal(await psql(`SELECT count(*) FROM payments p JOIN coach_requests r ON r.id=p.request_id
  WHERE p.id IN ${pair} AND p.player=r.player_id AND p.coach=r.coach_id
    AND p.player<>'${playerId}' AND p.coach<>'${coachId}'`), '2');
assert.equal(await psql(`SELECT count(*) FROM transfers t JOIN payments p ON p.id=t.payment_id
  WHERE t.id='${transfer}' AND t.coach=p.coach`), '1');
assert.equal(await psql(`SELECT count(*) FROM payout_accounts WHERE account_id='${coachId}'`), '0');

const old = slot-100*86400;
await psql(`UPDATE coach_requests SET slot=${old},expires=${old} WHERE id='${request}';
  INSERT INTO payment_events(provider,event_id,kind,received_at)
    SELECT 'razorpay','${run}_'||i,'payment.captured',${now-181*86400} FROM generate_series(1,1001) i;
  INSERT INTO payment_events(provider,event_id,kind,received_at)
    VALUES ('razorpay','${run}_recent','payment.captured',${now})`);
const events = () => psql(`SELECT count(*) FROM payment_events WHERE left(event_id,9)='${run}_'`);
assert.ok(purge('--dry-run').payment_events>=1001);
assert.equal(await events(), '1002');
assert.ok(purge().payment_events>=1001);
assert.equal(await events(), '1');
assert.equal(await psql(`SELECT event_id FROM payment_events WHERE event_id='${run}_recent'`), run+'_recent');
assert.equal(await psql(`SELECT count(*) FROM coach_requests WHERE id='${request}'`), '0');
assert.equal(await psql(`SELECT count(*) FROM payments WHERE id IN ${pair} AND request_id IS NULL
  AND title='${title}' AND game='moba' AND slot=${slot} AND units_total=1`), '2');
assert.equal(await psql(`SELECT count(*) FROM transfers WHERE id='${transfer}'`), '1');
assert.equal(await psql(`SELECT count(*) FROM refunds WHERE payment_id IN ${pair}`), '133');
assert.equal(await psql(`SELECT count(*) FROM fee_invoices WHERE payment_id IN ${pair}`), '2');
console.log('Passed payments-off booking, ledger guards, refund and invoice races, export, closure and retention.');
