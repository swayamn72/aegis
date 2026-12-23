// Run only through check-market -Test payments or the disposable role drill.
import assert from 'node:assert/strict';
import {execFile, execFileSync, spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

assert.equal(process.env.AEGIS_PAYMENTS, undefined, 'Run this fixture with AEGIS_PAYMENTS unset');
const url = new URL(process.env.DATABASE_URL);
assert.match(url.pathname, /^\/aegis_check_[a-f0-9]{32}$/);
assert.equal(url.hostname, '127.0.0.1');
const run = randomUUID().slice(0, 8);
const execute = promisify(execFile);
const exe = process.env.AEGIS_TEST_BIN ?? 'target/debug/aegis.exe';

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

const offServer = 'http://127.0.0.1:4198', fakeServer = 'http://127.0.0.1:4197';
function client(server=offServer) {
  let cookie = '';
  return async (action, params={}, expected=200) => {
    const res = await fetch(server+'/api/market', {
      method:'POST', headers:{'content-type':'application/json', ...(cookie && {cookie})},
      body:JSON.stringify({action, ...params}),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const data = await res.json();
    assert.equal(res.status, expected, action+' '+(data?.error || ''));
    return data;
  };
}

async function account(prefix, server) {
  const api = client(server), login = {username:prefix+'_'+run, password:randomUUID()};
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

// Staff payment tools. A second local server runs the simulator on the same database.
// Fixtures in the Razorpay test environment stay in SQL, so nothing contacts a provider.
const appUrl = new URL(url);
if (process.env.AEGIS_TEST_SQL_USER==='drill_admin') {
  // The drill gives this process the operator login. Servers use the app login.
  appUrl.username = 'drill_app';
  appUrl.searchParams.delete('options');
}
const simulator = spawn(resolve(exe), [], {cwd:fileURLToPath(new URL('..', import.meta.url)), stdio:'ignore',
  windowsHide:true, env:{...process.env, DATABASE_URL:appUrl.href, AEGIS_PAYMENTS:'fake', AEGIS_LOCAL_HTTP:'1',
    AEGIS_PORT:'4197', AEGIS_REGISTER_PER_HOUR:'10', AEGIS_WRITES_PER_MIN:'150'}});
const day = '2001-01-01';
try {
  for (let i=0; ; i++) {
    assert.equal(simulator.exitCode, null, 'The simulator server must start');
    const ready = await client(fakeServer)('browse').then(data => data.payments==='fake', () => false);
    if (ready) break;
    assert.ok(i<50, 'The simulator server must answer');
    await wait(200);
  }
  const [officer, partner, buyer] = [await account('PayStaff', fakeServer),
    await account('PayParty', fakeServer), await account('PayBuyer', fakeServer)];
  const [officerId, partnerId, buyerId] = await Promise.all([officer, partner, buyer].map(who =>
    psql(`SELECT id FROM account_users WHERE username='${who.login.username}'`)));
  // The partner is staff and also the coach on every payment below.
  await psql(`INSERT INTO staff(account_id,added_at) VALUES('${officerId}',0),('${partnerId}',0)`);

  const pages = async (who, action, field) => {
    const rows = [];
    let after;
    do {
      const data = await who.api(action, {after});
      rows.push(...data[field]);
      after = data.next;
    } while (after);
    return rows;
  };
  // The drill's staff suite leaves more than a page of newer entries behind.
  const log = async who => {
    const rows = [];
    let before;
    do {
      const data = await who.api('staff_log', {before});
      rows.push(...data.actions);
      before = data.next;
    } while (before);
    return rows;
  };
  const queue = (who=officer) => pages(who, 'staff_payments', 'items');
  const act = (paymentId, decision, more={}, code=200, who=officer) =>
    who.api('staff_payment', {id:paymentId, paymentId, decision, ...more}, code);

  // Payments off: no staff payment tool answers, even for staff.
  const off = client();
  await off('login', officer.login);
  for (const op of ['staff_payments','staff_payouts','staff_payment','staff_payout','staff_dispute_chat',
    'staff_recon','staff_reconcile','staff_export']) await off(op, {}, 404);
  assert.equal((await off('staff_overview')).payments, undefined);
  assert.equal((await officer.api('staff_overview')).paymentMode, 'fake');

  // The same account can have one payout row per environment.
  const payoutIds = {fake:'acc_'+run+'FAKE01', test:'acc_'+run+'TEST01'};
  await psql(`INSERT INTO payout_accounts(account_id,provider,provider_account,kyc,updated,checkout_env) VALUES
    ('${buyerId}','razorpay','${payoutIds.fake}','pending',${now},'fake'),
    ('${buyerId}','razorpay','${payoutIds.test}','pending',${now},'test'),
    ('${partnerId}','razorpay',NULL,'created',${now},'fake')`);
  const payoutRow = (id, env) => psql(`SELECT provider_account,kyc,updated FROM payout_accounts
    WHERE account_id='${id}' AND checkout_env='${env}'`);
  const payouts = (who=officer) => pages(who, 'staff_payouts', 'payouts');
  const listed = (await payouts()).filter(p => p.id===buyerId);
  assert.deepEqual(listed.map(p => p.providerAccount), [payoutIds.fake]);
  const testRow = await payoutRow(buyerId, 'test');
  const changed = 'acc_'+run+'FAKE02', payout = {id:buyerId, kyc:'active', providerAccount:changed};
  await officer.api('staff_payout', {...payout, updated:listed[0].updated-1}, 409);
  await officer.api('staff_payout', {...payout, note:'x'.repeat(401)}, 400);
  assert.equal(await payoutRow(buyerId, 'fake'), `${payoutIds.fake}|pending|${now}`);
  await officer.api('staff_payout', {...payout, updated:listed[0].updated, note:'Account checked'});
  assert.match(await payoutRow(buyerId, 'fake'), new RegExp('^'+changed+'\\|active\\|'));
  assert.equal(await payoutRow(buyerId, 'test'), testRow, 'Test payout accounts must not change in the simulator');
  // Read through the API. Windows psql can't print every character in this text.
  assert.deepEqual((await log(officer))
    .filter(a => a.action==='payout' && a.target_id===buyerId).map(a => a.detail),
    ['active · fake · payout account …KE01 → …KE02 · Account checked']);
  // The card is stale after a save, and nobody decides their own payouts.
  await officer.api('staff_payout', {...payout, kyc:'rejected', updated:listed[0].updated}, 409);
  const mine = (await payouts(partner)).find(p => p.id===partnerId);
  assert.deepEqual([mine.conflict, mine.providerAccount], [true, null]);
  const own = await partner.api('staff_payout', {id:partnerId, kyc:'active', providerAccount:'acc_'+run+'OWN001'}, 403);
  assert.equal(own.error, 'Another staff member must make this decision.');
  assert.equal(await payoutRow(partnerId, 'fake'), `|created|${now}`);

  const provider = id => 'pay_'+id;
  async function charge(env, state={}, transfer='held') {
    const id = randomUUID(), later = now+5*86400;
    const fields = {needs_recovery:false, capture_review:false, failures:0, reverse_due:0,
      failed_step:'NULL', reversing:'NULL', ...state};
    await psql(`BEGIN; INSERT INTO payments(id,player,coach,title,game,units_total,provider,provider_order,provider_payment,
        mode,total,price,player_fee,seller_fee,coach_share,aegis_fee,gst_in_fee,status,created,updated,checkout_env,
        ${Object.keys(fields).join(',')})
      VALUES('${id}','${buyerId}','${partnerId}','Staff ${run}','moba',1,'razorpay','order_${id}','${provider(id)}',
        'instant',10500,10000,500,1500,8500,2000,305,'captured',${now},${now},'${env}',${Object.values(fields).join(',')});
      INSERT INTO transfers(payment_id,coach,amount,status,provider_transfer,release_after,created,updated)
      VALUES('${id}','${partnerId}',8500,'${transfer}',${transfer==='pending'?'NULL':`'trf_${id}'`},${later},${now},${now});
      COMMIT`);
    return id;
  }
  const money = id => psql(`SELECT p.status,p.refunded,t.status,t.reversed,t.provider_transfer
    FROM payments p JOIN transfers t ON t.payment_id=p.id WHERE p.id='${id}'`);
  const flags = id => psql(`SELECT needs_recovery,capture_review,failed_step FROM payments WHERE id='${id}'`);
  const audits = id => psql(`SELECT string_agg(action,',' ORDER BY id) FROM staff_actions WHERE left(detail,36)='${id}'`);
  const dispute = id => psql(`INSERT INTO disputes(payment_id,provider_dispute,amount,reason,status,respond_by,created,updated)
    VALUES('${id}','disp_${id}',10500,'not_received','open',${now+86400},${now},${now})`);
  const held = id => psql(`INSERT INTO refunds(payment_id,amount,reason,status,created,updated)
    VALUES('${id}',500,'player_cancel_early','review',${now},${now}) RETURNING id`);

  // Queues, evidence and actions stay in the running environment.
  const other = await charge('test', {needs_recovery:true}), otherRefund = await held(other);
  await dispute(other);
  const bank = await charge('fake');
  await dispute(bank);
  const open = await queue();
  assert.ok(!open.some(item => item.paymentId===other));
  const evidence = open.find(item => item.paymentId===bank);
  assert.deepEqual([evidence.kind, evidence.disputeStatus, evidence.providerPayment, evidence.transfer],
    ['dispute', 'open', provider(bank), 'held']);
  const before = [await money(other), await flags(other)];
  await act(other, 'handled', {note:'Wrong environment'}, 403);
  await act(other, 'approve', {id:otherRefund}, 403);
  await officer.api('staff_dispute_chat', {paymentId:other}, 403);
  assert.deepEqual([await money(other), await flags(other)], before);
  assert.equal(await audits(other), '');

  // The operator's CLI resolves a paid report only in that payment's environment.
  for (const env of ['fake','test']) {
    const booking = randomUUID();
    await psql(`INSERT INTO coach_requests(id,coach_id,player_id,slot,kind,price,status,created)
      VALUES('${booking}','${partnerId}','${buyerId}',${Math.floor(now/3600)*3600-7200},'solo',100,'completed',${now})`);
    await charge(env, {request_id:`'${booking}'`});
    const report = await psql(`INSERT INTO reports(reporter,target,request_id,reason,problem,created)
      VALUES('${buyerId}','${partnerId}','${booking}','late',true,${now}) RETURNING id`);
    const decide = value => {
      const {AEGIS_PAYMENTS, ...rest} = process.env;
      return execFileSync(exe, ['resolve', report, 'upheld'],
        {encoding:'utf8', stdio:'pipe', windowsHide:true, env:{...rest, ...(value && {AEGIS_PAYMENTS:value})}});
    };
    const outcome = () => psql(`SELECT r.status,r.outcome,p.report_decision FROM reports r
      JOIN payments p ON p.request_id=r.request_id WHERE r.id=${report}`);
    for (const wrong of [undefined, 'off', env==='fake' ? 'test' : 'fake']) {
      assert.throws(() => decide(wrong), error => /set AEGIS_PAYMENTS to its environment/.test(error.stderr));
    }
    for (const bad of ['live','Fake']) {
      assert.throws(() => decide(bad), error => /must be off, fake or test/.test(error.stderr));
    }
    assert.equal(await outcome(), 'open||');
    assert.match(decide(env), /"outcome": "upheld"/);
    assert.equal(await outcome(), 'resolved|upheld|full');
    assert.throws(() => decide(env), error => /Open report not found/.test(error.stderr));
  }

  // A party sees neither the case nor its audit trail, and cannot act on it.
  assert.deepEqual((await officer.api('staff_dispute_chat', {paymentId:bank})).messages, []);
  const review = await charge('fake'), refundId = await held(review);
  assert.ok((await queue()).some(item => item.paymentId===review && item.kind==='review'));
  assert.ok(!(await queue(partner)).some(item => [bank, review].includes(item.paymentId)));
  await partner.api('staff_dispute_chat', {paymentId:bank}, 403);
  for (const decision of ['approve','deny']) await act(review, decision, {id:refundId}, 403, partner);
  assert.equal(await psql(`SELECT status FROM refunds WHERE id='${refundId}'`), 'review');
  await act(review, 'deny', {id:refundId, note:'Reviewed '+run});
  const logged = async who => (await log(who)).filter(a => a.detail?.startsWith(review)).length;
  assert.deepEqual([await logged(officer), await logged(partner)], [1, 0]);

  // An acknowledgement never looks like, or acts as, a ledger correction.
  const paid = await charge('fake', {needs_recovery:true}, 'released'), paidBefore = await money(paid);
  await act(paid, 'handled', {}, 400);
  await act(paid, 'handled', {note:'Own case'}, 403, partner);
  assert.equal((await act(paid, 'handled', {note:'Settled in Razorpay'})).ledger, 'unchanged');
  assert.equal(await money(paid), paidBefore);
  assert.equal(await flags(paid), 'f|f|');
  assert.equal(await psql(`SELECT action,detail FROM staff_actions WHERE left(detail,36)='${paid}'`),
    `payment-handled|${paid} Ledger unchanged. Settled in Razorpay`);

  // An unconfirmed transfer can't be retried or cleared. Only matching provider evidence records it.
  const unsure = await charge('fake', {needs_recovery:true, failed_step:"'refund'"}, 'pending');
  const pending = await money(unsure), found = 'trf_found_'+run, wrong = 'trf_wrong_'+run;
  const later = await charge('fake', {failed_step:"'release'"}, 'pending');
  await act(later, 'retry', {}, 409);
  for (const decision of ['retry','recheck','handled']) {
    assert.match((await act(unsure, decision, {note:'Blind'}, 409)).error, /unconfirmed/);
  }
  const record = (providerTransfer, code, id=unsure, note='Matched in Razorpay') =>
    act(id, 'record', {providerTransfer, note}, code);
  await record('pay_'+run, 400);
  await record(found, 400, unsure, ' ');
  await record(found, 409);
  await psql(`WITH r AS (INSERT INTO recon_runs(env,day,status,checked_at,counts,scheduled,attempt)
      VALUES('fake','${day}','mismatch',${now},'{"mismatches":2}',false,'${run}'),
        ('test','${day}','mismatch',${now},'{"mismatches":1}',false,'${run}') RETURNING id,env)
    INSERT INTO recon_items(run,pos,kind,provider_id,theirs,note)
      SELECT id,1,'transfer',CASE env WHEN 'fake' THEN '${found}' ELSE 'trf_test_${run}' END,8500,'Missing in Aegis' FROM r
      UNION ALL SELECT id,2,'transfer','${wrong}',8400,'Missing in Aegis' FROM r WHERE env='fake'`);
  await record(wrong, 409);
  await record('trf_test_'+run, 409);
  assert.equal(await money(unsure), pending);
  assert.equal(await flags(unsure), 't|f|refund');
  assert.equal(await audits(unsure), '');
  assert.equal((await record(found, 200)).ledger, 'corrected');
  assert.equal(await money(unsure), `captured|0|held|0|${found}`);
  assert.equal(await psql(`SELECT needs_recovery FROM payments WHERE id='${unsure}'`), 'f');
  assert.equal(await psql(`SELECT action,detail FROM staff_actions WHERE left(detail,36)='${unsure}'`),
    `reconcile|${unsure} Ledger corrected: ${found} is held. Matched in Razorpay`);
  await record(found, 409);
  // The same provider transfer can't settle a second payment.
  await psql(`UPDATE payments SET needs_recovery=true WHERE id='${later}'`);
  assert.match((await record(found, 409, later)).error, /already recorded/);

  // An uncertain reversal is checked, not resent through the ordinary retry.
  const reversal = await charge('fake', {needs_recovery:true, failures:3, reverse_due:8500, reversing:8500,
    failed_step:"'reverse'"});
  await act(reversal, 'retry', {}, 409);
  await act(reversal, 'recheck', {}, 403, partner);
  await act(reversal, 'recheck');
  assert.equal(await money(reversal), `captured|0|reversed|8500|trf_${reversal}`);
  await act(reversal, 'recheck', {}, 409);
  assert.equal(await audits(reversal), 'payment-retry');

  // Later checks in a shared database must not inherit these cases.
  await psql(`UPDATE disputes SET status='closed' WHERE payment_id IN ('${bank}','${other}');
    UPDATE payments SET needs_recovery=false,failed_step=NULL,settle_at=NULL WHERE title='Staff ${run}'`);
} finally {
  if (simulator.exitCode===null && simulator.pid) {
    const closed = once(simulator, 'exit');
    simulator.kill();
    await closed;
  }
  await psql(`DELETE FROM recon_runs WHERE day='${day}' AND attempt='${run}'`);
}
console.log('Passed payments-off booking, ledger guards, refund and invoice races, export, closure, retention and staff payment isolation.');
