// Run only through check-market -Test checkout or the disposable role drill.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHmac,randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';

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
  const api=async(action,input={},expected=200)=>{
    const response=await fetch(origin+'/api/market',{method:'POST',
      headers:{'content-type':'application/json',origin,...(cookie && {cookie})},
      body:JSON.stringify({action,...input})});
    const set=response.headers.get('set-cookie');
    if (set) cookie=set.split(';')[0];
    const data=await response.json();
    assert.equal(response.status,expected,action+' '+(data?.error||''));
    return data;
  };
  await api('register',{username,password:randomUUID(),birthDate:'1995-05-05',acceptTerms:true});
  return {username,api};
}
const seller=await account('Seller'),staff=await account('Staff'),a=await account('Alpha'),b=await account('Beta');
sql(`INSERT INTO staff(account_id,added_at) SELECT id,0 FROM account_users WHERE username='${staff.username}'`);
const hour=Math.ceil(Date.now()/3600000)*3600;
const slots=Array.from({length:8},(_,i)=>hour+(i+1)*3600);
await seller.api('apply',{game:'Arena',language:run,specialty:'Aim',bio:'Practice',achievement:'Finalist',slots});
const coachId=(await seller.api('mine')).application.id;
const offer={game:'moba',kind:'session',format:'solo',title:'Checkout practice',units:1,price:300};
const offerId=(await seller.api('offer',offer)).id;
const input={offerId,slot:slots[0]};
const start=(who,i)=>who.api('checkout_start',{checkoutTerms:'2026-12-23',offerId,slot:slots[i]});
const status=(who,{paymentId},code)=>who.api('checkout_status',{paymentId},code);
const signed=(who,{paymentId})=>who.api('checkout_fake',{paymentId});
const confirm=(who,sig,code)=>who.api('checkout_confirm',sig,code);
const ledger=id=>sql(`SELECT status,request_id FROM payments WHERE id='${id}'`);
const expire=id=>sql(`UPDATE coach_requests SET status='expired',expires=1 WHERE id='${id}'`);
assert.equal((await a.api('detail',{coachId})).payable,false);
// The same coach's verification in another environment cannot authorize fake payments.
sql(`INSERT INTO payout_accounts(account_id,provider,provider_account,kyc,updated,checkout_env)
  VALUES('${coachId}','razorpay','acc_${run}ZXCVBN','active',0,'test')`);
assert.equal((await a.api('detail',{coachId})).payable,false);
assert.equal((await seller.api('mine')).kyc,null);
assert.ok(!(await staff.api('staff_payouts')).payouts.some(item=>item.id===coachId));
for (const action of ['request','checkout_start']) {
  assert.equal((await a.api(action,{coachId,...input},409)).error,'Not taking paid bookings yet');
}
assert.equal((await seller.api('payout_request')).kyc,'created');
assert.equal(sql(`SELECT provider_account IS NULL FROM payout_accounts WHERE account_id='${coachId}' AND checkout_env='fake'`),'t');
await a.api('staff_payouts',{},403);
const payout={id:coachId,kyc:'active',providerAccount:'acc_'+run+'ABC123'};
await a.api('staff_payout',payout,403);
await staff.api('staff_payout',{...payout,providerAccount:'acc_bad'},400);
assert.ok((await staff.api('staff_payouts')).payouts.some(p=>p.id===coachId && p.kyc==='created'));
await staff.api('staff_payout',payout);
assert.equal((await seller.api('mine')).kyc,'active');
assert.equal(sql(`SELECT count(*) FROM staff_actions WHERE action='payout' AND target_id='${coachId}'
  AND staff_name='${staff.username}' AND detail LIKE 'active%none%C123'`),'1');
assert.equal((await a.api('detail',{coachId})).payable,true);
await a.api('request',{coachId,...input},409);
const first=await start(a,0),late=await start(b,0);
assert.equal(sql(`SELECT checkout_terms FROM payments WHERE id='${first.paymentId}'`),'2026-12-23');
for (const checkoutTerms of [undefined,'2025-01-01']) {
  assert.match((await staff.api('checkout_start',{...input,checkoutTerms},409)).error,/terms/);
}
assert.equal(sql(`SELECT provider_account FROM payout_accounts WHERE account_id='${coachId}' AND checkout_env='test'`),'acc_'+run+'ZXCVBN');
assert.equal(first.amount,31500);
assert.equal(first.mode,'instant');
assert.equal(first.request,false);
assert.equal(first.keyId,undefined);
assert.equal(late.others,1);
assert.equal((await status(a,first)).others,1);
assert.equal(sql(`SELECT count(*) FROM reserved_slots WHERE account_id='${coachId}'`),'0');
const sig=await signed(a,first);
await confirm(a,{...sig,signature:'0'.repeat(64)},401);
await confirm(b,sig,404);
await status(b,first,404);
assert.equal(ledger(first.paymentId),'created|');
const paid=await confirm(a,sig);
assert.equal(paid.state,'booked');
assert.match(paid.invoice,/^AEG\//);
assert.equal(ledger(first.paymentId),'captured|'+paid.requestId);
assert.equal(sql(`SELECT status,price,player_fee,seller_fee FROM coach_requests WHERE id='${paid.requestId}'`),'accepted|300|15|45');
assert.equal(sql(`SELECT count(*) FROM reserved_slots WHERE request_id='${paid.requestId}'`),'2');
assert.equal((await status(b,late)).taken,true);
const loss=await confirm(b,await signed(b,late));
assert.equal(loss.state,'slot_taken');
assert.ok(loss.returnBy>Date.now()/1000+10*86400);
assert.equal(ledger(late.paymentId),'voided|');
assert.equal((await status(b,late)).returnBy,loss.returnBy);
assert.equal((await confirm(a,sig)).requestId,paid.requestId);
assert.equal(sql(`SELECT status,amount,release_after FROM transfers WHERE payment_id='${first.paymentId}'`),
  'held|25500|'+(slots[0]+3600+3*86400));
assert.equal(sql(`SELECT number FROM fee_invoices WHERE payment_id='${first.paymentId}'`),paid.invoice);
assert.equal((await a.api('mine')).requests.find(r=>r.id===paid.requestId).invoice,paid.invoice);
const receiptRow=(await a.api('mine')).requests.find(r=>r.id===paid.requestId);
assert.deepEqual(receiptRow.cancelQuote,{amount:15000,reason:'player_cancel_late'});
assert.equal(receiptRow.payoutStatus,'held');
assert.ok((await a.api('export')).payments.some(p=>p.id===first.paymentId && p.request_id===paid.requestId));
await a.api('checkout_start',{checkoutTerms:'2026-12-23',offerId,slot:slots[1]},409);
expire(paid.requestId);

async function race(players,indices) {
  const orders=await Promise.all(players.map((who,i)=>start(who,indices[i])));
  const signatures=await Promise.all(players.map((who,i)=>signed(who,orders[i])));
  const outcomes=await Promise.all(players.map((who,i)=>confirm(who,signatures[i])));
  assert.deepEqual(outcomes.map(r=>r.state).sort(),['booked','slot_taken']);
  assert.equal(sql(`SELECT count(*) FROM coach_requests WHERE coach_id='${coachId}' AND status='accepted'`),'1');
  expire(outcomes.find(r=>r.state==='booked').requestId);
}
await race([a,b],[1,1]);
await race([b,b],[2,3]);

sql(`UPDATE coach_profiles SET pro_status='approved' WHERE account_id='${coachId}'`);
// A single pro match is timed like a session. The first verified payment gets the hour.
const single=(await seller.api('offer',{...offer,kind:'match_pack',title:'Single pro match'})).id;
assert.equal((await a.api('checkout_start',{checkoutTerms:'2026-12-23',offerId:single},409)).error,'Choose an open time within the offer validity.');
assert.equal(sql(`SELECT count(*) FROM payments WHERE offer_id='${single}'`),'0');
const matchSlot=slots[7];
assert.ok((await a.api('detail',{coachId})).slots.includes(matchSlot));
const [winner,loser]=await Promise.all([a,b].map(who=>who.api('checkout_start',{checkoutTerms:'2026-12-23',offerId:single,slot:matchSlot})));
for (const [who,order] of [[a,winner],[b,loser]]) {
  assert.deepEqual(order.breakdown,{price:30000,playerFee:1500,total:31500});
  assert.equal(order.mode,'instant');
  const open=await status(who,order);
  assert.deepEqual([open.state,open.others,open.taken],['open',1,false]);
}
const match=await confirm(a,await signed(a,winner));
assert.equal(match.state,'booked');
assert.equal(ledger(winner.paymentId),'captured|'+match.requestId);
assert.equal(sql(`SELECT status,offer_kind,units_total,slot FROM coach_requests WHERE id='${match.requestId}'`),
  'accepted|match_pack|1|'+matchSlot);
assert.equal(sql(`SELECT count(*) FROM reserved_slots WHERE request_id='${match.requestId}' AND slot=${matchSlot}`),'2');
assert.equal(sql(`SELECT status,amount,release_after FROM transfers WHERE payment_id='${winner.paymentId}'`),
  'held|25500|'+(matchSlot+3600+3*86400));
assert.equal((await b.api('detail',{coachId})).slots.includes(matchSlot),false);
assert.equal((await status(b,loser)).taken,true);
const beaten=await confirm(b,await signed(b,loser));
assert.equal(beaten.state,'slot_taken');
assert.ok(beaten.returnBy>Date.now()/1000+10*86400);
assert.equal(ledger(loser.paymentId),'voided|');
assert.equal(sql(`SELECT (SELECT count(*) FROM transfers WHERE payment_id='${loser.paymentId}'),
  (SELECT count(*) FROM fee_invoices WHERE payment_id='${loser.paymentId}')`),'0|0');
const matchRow=(await a.api('mine')).requests.find(r=>r.id===match.requestId);
assert.deepEqual([matchRow.slot,matchRow.paid,matchRow.invoice],[matchSlot,31500,match.invoice]);
assert.deepEqual(matchRow.cancelQuote,{amount:15000,reason:'player_cancel_late'});
assert.deepEqual((await seller.api('mine')).requests.find(r=>r.id===match.requestId).cancelQuote,
  {amount:31500,reason:'coach_cancel'});
expire(match.requestId);

const pack=(await seller.api('offer',{...offer,kind:'match_pack',units:4})).id;
const purchase=await a.api('checkout_start',{checkoutTerms:'2026-12-23',offerId:pack});
const receipt=await confirm(a,await signed(a,purchase));
assert.equal(receipt.state,'booked');
assert.equal(sql(`SELECT r.slot IS NULL,r.units_total,release_after-expires FROM coach_requests r
  JOIN payments p ON p.request_id=r.id JOIN transfers t ON t.payment_id=p.id
  WHERE r.id='${receipt.requestId}'`),'t|4|259200');

const failed=await start(b,4);
assert.equal((await b.api('checkout_fake',{paymentId:failed.paymentId,fail:true})).state,'failed');
// A declined card on a Razorpay order isn't the end of it: the next attempt still books.
const retried=await start(b,4), order=sql(`SELECT provider_order FROM payments WHERE id='${retried.paymentId}'`);
const event=JSON.stringify({event:'payment.failed',payload:{payment:{entity:
  {id:'pay_declined',order_id:order,amount:31500,currency:'INR'}}}});
assert.equal((await fetch('http://127.0.0.1:4198/webhooks/razorpay',{method:'POST',body:event,headers:{
  'x-razorpay-event-id':randomUUID(),
  'x-razorpay-signature':createHmac('sha256','aegis-local-simulator').update(event).digest('hex')}})).status,200);
assert.equal((await b.api('checkout_status',{paymentId:retried.paymentId})).state,'open');
const secondTry=await confirm(b,await signed(b,retried));
assert.equal(secondTry.state,'booked');
expire(secondTry.requestId);
const abandoned=await start(b,5);
// Backdate a copy at insertion. The immutable creation timestamp and all
// production triggers stay enabled throughout the fixture.
const stale=randomUUID();
sql(`INSERT INTO payments SELECT (jsonb_populate_record(NULL::payments,to_jsonb(p) ||
  jsonb_build_object('id','${stale}','provider_order','order_fake_${stale}','created',p.created-1900))).*
  FROM payments p WHERE p.id='${abandoned.paymentId}'`);
await staff.api('staff_suspend',{username:seller.username,reason:'Checkout fixture'});
await b.api('checkout_start',{checkoutTerms:'2026-12-23',offerId,slot:slots[6]},409);
const deadline=Date.now()+75000;
while (Date.now()<deadline && ledger(stale)==='created|') await wait(1500);
assert.equal(ledger(stale),'failed|');
assert.equal(ledger(abandoned.paymentId),'created|');
console.log('Passed payout onboarding, checkout races, single pro matches, signatures, held transfers, receipts, export and abandonment.');
