// Run only through check-market -Test records or the disposable role drill.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

assert.equal(process.env.AEGIS_PAYMENTS,'fake');
const db=process.env.AEGIS_TEST_CHECKOUT_DB;
assert.match(db,/^aegis_check_[0-9a-f]{32}$/);
const drill=process.env.AEGIS_TEST_SQL_USER==='drill_admin';
const sql=query=>execFileSync(process.env.ProgramFiles+'\\PostgreSQL\\18\\bin\\psql.exe',
  ['-X','-h','127.0.0.1','-p',drill?'55490':'55483','-U',drill?'drill_admin':'aegis_dev',
   '-d',db,'-v','ON_ERROR_STOP=1','-qtAc',query],{encoding:'utf8',windowsHide:true}).trim();

const run=randomUUID().slice(0,8);
const origin='http://127.0.0.1:4198';
async function account(prefix) {
  let cookie='';
  const username=prefix+run;
  const api=async(action,input={},expected=200,at=origin)=>{
    const response=await fetch(at+'/api/market',{method:'POST',
      headers:{'content-type':'application/json',origin:at,...(cookie && {cookie})},
      body:JSON.stringify({action,...input})});
    const set=response.headers.get('set-cookie');
    if (set) cookie=set.split(';')[0];
    const data=await response.json();
    assert.equal(response.status,expected,action+' '+(data?.error||''));
    return data;
  };
  const password=randomUUID();
  await api('register',{username,password,birthDate:'1995-05-05',acceptTerms:true});
  return {username,api,password};
}

const seller=await account('RecCoach'),staff=await account('RecStaff');
const payer=await account('RecPlayer'),other=await account('RecOther');
const uid=user=>sql("SELECT id FROM account_users WHERE username='"+user.username+"'");
const coach=uid(seller),admin=uid(staff);
sql("INSERT INTO staff(account_id,added_at) VALUES('"+admin+"',0)");
const late=Math.ceil(Date.now()/3600000)*3600+3600,early=late+36*3600;
await seller.api('apply',{game:'Arena',language:run,specialty:'Aim',bio:'Practice',achievement:'Finalist',slots:[late,early]});
const title='Records '+run;
const offerId=(await seller.api('offer',{game:'moba',kind:'session',format:'solo',title,units:1,price:300})).id;
await seller.api('payout_request');
await staff.api('staff_payout',{id:coach,kyc:'active',providerAccount:'acc_'+run+'ABC123'});

async function pages(api,action,params,field,cursor='after') {
  const result=[];
  let next;
  do {
    const page=await api(action,{...params,[cursor]:next});
    if (field==='csv') result.push(page.csv);
    else result.push(...page[field]);
    next=page.next;
  } while (next);
  return result;
}
async function buy(slot) {
  const {paymentId}=await payer.api('checkout_start',{checkoutTerms:'2026-12-23',offerId,slot});
  const signed=await payer.api('checkout_fake',{paymentId});
  const {requestId,invoice,state}=await payer.api('checkout_confirm',signed);
  assert.equal(state,'booked');
  return {paymentId,requestId,invoice};
}
async function balances(held,paid,returned) {
  const totals=(await seller.api('earnings')).totals;
  assert.deepEqual(totals.recent,{held,paid,returned});
  assert.deepEqual(totals.all,totals.recent);
}
const first=await buy(late);
assert.equal((await payer.api('me')).payments,'fake');
assert.equal((await payer.api('payment_history')).items[0].id,first.paymentId);
assert.deepEqual((await other.api('payment_history',{player:uid(payer)})).items,[]);
assert.deepEqual((await seller.api('payment_history')).items,[]);
await payer.api('payment_history',{before:{at:1,id:'wrong'}},400);
await balances(25500,0,0);
for (const who of [payer,seller,staff]) {
  const r=await who.api('receipt',{paymentId:first.paymentId});
  assert.equal(r.heading,'Receipt');
  assert.equal(r.business,null);
  assert.equal(r.number,first.invoice);
  assert.equal(r.player,payer.username);
  assert.equal(r.coach,seller.username);
  assert.equal(r.price,30000);
  assert.equal(r.total,31500);
  assert.equal(r.fee,6000);
  assert.equal(r.gst,915);
  assert.equal(r.refunds.length,0);
}
await other.api('receipt',{paymentId:first.paymentId},403);
for (const action of ['staff_export','staff_reconcile','staff_recon']) await payer.api(action,{},403);
await staff.api('staff_export',{month:'2026-13'},400);
await staff.api('staff_reconcile',{day:'2026-02-30'},400);

await payer.api('unit',{id:first.requestId,op:'cancel'});
await balances(0,12750,12750);
const receipt=await seller.api('receipt',{paymentId:first.paymentId});
assert.equal(receipt.status,'partly_refunded');
assert.equal(receipt.refunds[0].amount,15000);
assert.equal(receipt.refunds[0].status,'processed');
const [cancelled]=(await payer.api('payment_history')).items;
assert.equal(cancelled.status,'partly_refunded');
assert.equal(cancelled.refunded,15000);
assert.equal(cancelled.pending,0);
assert.equal(cancelled.number,first.invoice);
assert.equal(receipt.mode,'fake');
assert.equal(receipt.checkoutTerms,'2026-12-23');
const second=await buy(early);
await balances(25500,12750,12750);
const history=await pages(seller.api,'earnings',{},'items','before');
assert.equal(history.find(r=>r.number===first.invoice).share,12750);
assert.equal(history.find(r=>r.number===second.invoice).status,'held');
assert.deepEqual((await other.api('earnings')).items,[]);
await payer.api('unit',{id:second.requestId,op:'cancel'});
await balances(0,12750,38250);

const {days}=await staff.api('staff_recon');
assert.equal(days.length,14);
const today=days[0].day;
let checks=0;
const check=async day=>{
  const result=await staff.api('staff_reconcile',{day});
  checks++;
  return result;
};
const live=await check(today);
// Drill restarts the in-memory provider between suites. Earlier fake rows
// may be missing at the provider, but none from this suite may be missing.
if (!drill) assert.equal(live.status,'ok');
assert.notEqual(live.status,'failed');
const differences=day=>pages(staff.api,'staff_recon',{day},'items');
assert.ok(!(await differences(today)).some(r=>[first.paymentId,second.paymentId].includes(r.payment_id)));
assert.ok((await staff.api('staff_recon')).days.some(r=>r.day===today && r.status===live.status));

// The simulator reports on the current day. Move the ledger instead to cover
// provider rows posted on another date, then restore it before the exports.
const providerIds=sql(`SELECT provider_payment FROM payments WHERE id='${first.paymentId}'
  UNION ALL SELECT provider_refund FROM refunds WHERE payment_id='${first.paymentId}' AND status='processed'
  UNION ALL SELECT provider_transfer FROM transfers WHERE payment_id='${first.paymentId}'`).split(/\r?\n/);
assert.equal(providerIds.length,3);
const shift=n=>sql(`UPDATE money_events SET at=at+(${n})*86400
  WHERE payment_id='${first.paymentId}' AND kind IN ('payment','refund','transfer')`);
const notes=async day=>(await differences(day)).filter(r=>providerIds.includes(r.provider_id)).map(r=>r.note);
shift(-2);
for (const day of [today,days[2].day]) {
  const result=await check(day);
  assert.notEqual(result.status,'failed');
  if (!drill) assert.equal(result.status,'ok');
  assert.deepEqual(await notes(day),[]);
}
// Outside the bounded window both sides stay visible.
shift(-7);
for (const [day,note] of [[today,'Missing in Aegis'],[days[9].day,'Missing at provider']]) {
  assert.equal((await check(day)).status,'mismatch');
  assert.deepEqual(await notes(day),[note,note,note]);
}
shift(9);
// A second ledger event must not reuse the provider row matched today.
const copied=sql(`INSERT INTO money_events(env,at,kind,payment_id,source,amount,status)
  SELECT env,at-3*86400,kind,payment_id,source,amount,status FROM money_events
  WHERE payment_id='${first.paymentId}' AND kind='payment' RETURNING id`);
assert.equal((await check(days[3].day)).status,'mismatch');
assert.deepEqual(await notes(days[3].day),['Duplicate in Aegis']);
sql(`DELETE FROM money_events WHERE id=${copied}`);
assert.equal((await check(today)).status,live.status);
assert.deepEqual(await notes(today),[]);

const current=await pages(staff.api,'staff_export',{month:today.slice(0,7)},'csv');
const rows=current.join('').split('\r\n').filter(s=>s.includes(first.paymentId));
assert.equal(rows.length,4);
for (const kind of ['payment','refund','reversal','payout']) {
  assert.equal(rows.filter(s=>s.includes('"'+kind+'","'+first.invoice+'"')).length,1);
}
assert.ok(rows.some(s=>s.includes('"315.00","300.00","15.00","45.00","60.00","9.15"')));
assert.ok(rows.some(s=>s.includes('"127.50","0.00","0.00","0.00","released"')));
// Export columns summed over a booking must agree with its receipt.
for (const {paymentId} of [first,second]) {
  const r=await staff.api('receipt',{paymentId});
  const lines=current.join('').split('\r\n').filter(s=>s.includes(paymentId)).map(s=>s.slice(1,-1).split('","'));
  const sum=column=>lines.reduce((n,cells)=>n+Math.round(Number(cells[column])*100),0);
  assert.deepEqual([7,8,9,10,11,12].map(sum),[r.total,r.price,r.serviceFee,r.sellerFee,r.fee,r.gst]);
  assert.equal(sum(13),r.refunds.filter(f=>f.status==='processed').reduce((n,f)=>n+f.amount,0));
  assert.equal(sum(14),r.price-r.sellerFee);
  assert.equal(sum(14),sum(15)+sum(16));
}

// A clean historical day is independent of earlier drill fixtures. Add
// unmatched ledger entries on both sides of midnight, including tied times.
const day='2024-04-01';
assert.equal((await check(day)).status,'ok');
const edge=Date.parse('2024-03-31T18:30:00Z')/1000;
const batch='batch_'+run+'_';
sql(`INSERT INTO payments(id,player,coach,title,game,units_total,provider,provider_order,provider_payment,
  mode,total,price,player_fee,seller_fee,coach_share,aegis_fee,gst_in_fee,status,created,updated,checkout_env)
  SELECT gen_random_uuid()::text,player,coach,title,game,units_total,provider,'${batch}'||n,'pay_${batch}'||n,
    mode,total,price,player_fee,seller_fee,coach_share,aegis_fee,gst_in_fee,'captured',
    ${edge}-(n=0)::int,${edge}-(n=0)::int,checkout_env
  FROM payments CROSS JOIN generate_series(0,101) n WHERE id='${first.paymentId}'`);
sql(`SELECT (issue_fee_invoice(id,created)).number FROM payments WHERE left(provider_order,${batch.length})='${batch}'`);
for (let n=0;n<2;n++) {
  const result=await check(day);
  assert.equal(result.status,'mismatch');
  assert.equal(result.counts.mismatches,101);
  const mismatches=await differences(day);
  assert.equal(mismatches.length,101);
  assert.equal(new Set(mismatches.map(r=>r.provider_id)).size,101);
  assert.ok(mismatches.every(r=>r.ours===31500 && r.theirs===null && r.note==='Missing at provider'));
}
const april=await pages(staff.api,'staff_export',{month:'2024-04'},'csv');
assert.ok(april.length>=2);
assert.match(april[0],/^# TCS\/TDS rates: set by the operator after CA advice\r\n"date","type"/);
const tied=april.join('').split('\r\n').filter(s=>s.includes(title));
assert.equal(tied.length,101);
assert.equal(new Set(tied).size,101);
assert.ok(tied.every(s=>s.startsWith('"2024-04-01 00:00:00","payment"')));
const march=await pages(staff.api,'staff_export',{month:'2024-03'},'csv');
const before=march.join('').split('\r\n').filter(s=>s.includes(title));
assert.equal(before.length,1);
assert.match(before[0],/^"2024-03-31 23:59:59"/);
// Old transfers with identical times must appear once across the earnings pages.
sql(`INSERT INTO transfers(payment_id,coach,amount,status,provider_transfer,created,updated,release_after)
  SELECT id,coach,coach_share,'released','trf_'||id,created,created,created
  FROM payments WHERE left(provider_order,${batch.length})='${batch}'`);
const all=await pages(seller.api,'earnings',{},'items','before');
const purchases=await pages(payer.api,'payment_history',{},'items','before');
assert.equal(purchases.length,104);
assert.equal(new Set(purchases.map(row=>row.id)).size,104);
assert.ok(purchases.every((row,i)=>!i || purchases[i-1].at>=row.at));
assert.ok(purchases.every(row=>row.number && !row.provider_payment && !row.destination));
assert.equal(all.length,104);
assert.equal(new Set(all.map(row=>row.paymentId)).size,104);
assert.ok(all.every((r,i)=>!i || all[i-1].at>=r.at));
const totals=(await seller.api('earnings')).totals;
assert.equal(totals.recent.paid,12750);
assert.equal(totals.all.paid,12750+102*25500);
assert.equal(sql(`SELECT count(*) FROM staff_actions WHERE staff_id='${admin}' AND action='reconcile'`),String(checks));
assert.equal(Number(sql(`SELECT count(*) FROM staff_actions WHERE staff_id='${admin}' AND action='payments-export'`)),
  current.length+april.length+march.length);

// The operator's file must match the staff download byte for byte, and never replace a file.
const exe=resolve(process.env.AEGIS_TEST_BIN ?? 'target/debug/aegis.exe');
const folder=mkdtempSync(join(tmpdir(),'aegis-export-'));
const cli=(args,env={})=>execFileSync(exe,args,{encoding:'utf8',stdio:'pipe',windowsHide:true,env:{...process.env,...env}});
const fails=(args,env,pattern)=>assert.throws(()=>cli(args,env),error=>pattern.test(error.stderr));
try {
  for (const period of ['2024-04','2024-03']) {
    const parts=await pages(staff.api,'staff_export',{month:period},'csv');
    const file=join(folder,period+'.csv');
    cli(['payments-export',period,file]);
    assert.equal(readFileSync(file,'utf8'),parts.join(''));
  }
  const kept=join(folder,'kept.csv');
  writeFileSync(kept,'keep me');
  fails(['payments-export','2024-04',kept],{},/exists/i);
  assert.equal(readFileSync(kept,'utf8'),'keep me');
  // Another environment's ledger never mixes in. Payments off or a bad month writes nothing.
  const test=join(folder,'test.csv');
  cli(['payments-export','2024-04',test],{AEGIS_PAYMENTS:'test'});
  assert.equal(readFileSync(test,'utf8'),april[0].split('\r\n').slice(0,2).join('\r\n')+'\r\n');
  const none=join(folder,'none.csv');
  fails(['payments-export','2024-04',none],{AEGIS_PAYMENTS:'off'},/fake or test/);
  fails(['payments-export','2024-13',none],{},/Usage/);
  assert.ok(!existsSync(none));
} finally {
  rmSync(folder,{recursive:true,force:true});
}

// A server with all three business fields issues tax invoices. The issuer is saved with
// the order, so other servers show it too and earlier orders keep their plain receipt.
const issuer={name:'Aegis Test Issuer',address:'1 Example Road, Pune',gstin:'00XXXXX0000X1ZX'};
const business={AEGIS_BUSINESS_NAME:issuer.name,AEGIS_BUSINESS_ADDRESS:issuer.address,AEGIS_GSTIN:issuer.gstin};
fails(['payments-status'],{...business,AEGIS_GSTIN:'00XXXXX0000X1YX'},/valid 15-character GSTIN/);
const appUrl=new URL(process.env.DATABASE_URL);
if (drill) {
  // The drill gives this process the operator login. Servers use the app login.
  appUrl.username='drill_app';
  appUrl.searchParams.delete('options');
}
const invoicing='http://127.0.0.1:4197';
for (const [env,heading,shown] of [[business,'Tax invoice',issuer],
  [{...business,AEGIS_BUSINESS_ADDRESS:' '},'Receipt',null]]) {
  const server=spawn(exe,[],{cwd:fileURLToPath(new URL('..',import.meta.url)),stdio:'ignore',windowsHide:true,
    env:{...process.env,...env,DATABASE_URL:appUrl.href,AEGIS_LOCAL_HTTP:'1',AEGIS_PORT:'4197'}});
  try {
    for (let i=0;;i++) {
      assert.equal(server.exitCode,null,'The invoice server must start');
      if (await fetch(invoicing).then(()=>true,()=>false)) break;
      assert.ok(i<50,'The invoice server must answer');
      await wait(200);
    }
    const {paymentId}=await payer.api('checkout_start',{checkoutTerms:'2026-12-23',offerId,slot:early},200,invoicing);
    const signed=await payer.api('checkout_fake',{paymentId},200,invoicing);
    const {requestId,state}=await payer.api('checkout_confirm',signed,200,invoicing);
    assert.equal(state,'booked');
    for (const at of [invoicing,origin]) for (const who of [payer,seller,staff]) {
      const invoice=await who.api('receipt',{paymentId},200,at);
      assert.equal(invoice.heading,heading);
      assert.deepEqual(invoice.business,shown);
    }
    assert.equal((await payer.api('receipt',{paymentId:first.paymentId},200,invoicing)).heading,'Receipt');
    await payer.api('unit',{id:requestId,op:'cancel'},200,invoicing);
  } finally {
    if (server.exitCode===null && server.pid) {
      const stopped=once(server,'exit');
      server.kill();
      await stopped;
    }
  }
}

await payer.api('delete_account',{username:payer.username,password:payer.password});
assert.equal((await seller.api('receipt',{paymentId:first.paymentId})).player,'deleted user');
const closed=(await pages(staff.api,'staff_export',{month:'2024-04'},'csv')).join('');
assert.ok(closed.includes('"deleted user","'+seller.username+'"'));
assert.ok(!closed.includes(payer.username));
await seller.api('delete_account',{username:seller.username,password:seller.password});
assert.equal(sql(`SELECT count(*) FROM earnings_totals WHERE coach='${coach}'`),'0');
assert.equal((await staff.api('receipt',{paymentId:second.paymentId})).coach,'deleted user');
console.log('Passed earnings, receipts, tax invoices, access, reconciliation, audit, monthly and operator CSV, and anonymisation.');
