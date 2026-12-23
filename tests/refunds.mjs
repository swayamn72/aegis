// Run only through check-market -Test refunds or the disposable role drill.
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
  const password=randomUUID();
  await api('register',{username,password,birthDate:'1995-05-05',acceptTerms:true});
  return {username,api,password};
}
const seller=await account('RfCoach'), staff=await account('RfAdmin'), a=await account('RfPlayer'), b=await account('RfOther');
const uid=who=>sql(`SELECT id FROM account_users WHERE username='${who.username}'`);
const adminId=uid(staff),player=uid(a),coach=uid(seller);
sql(`INSERT INTO staff(account_id,added_at) VALUES('${adminId}',0)`);
const hour=Math.ceil(Date.now()/3600000)*3600;
const late=hour+3600,early=hour+36*3600;
await seller.api('apply',{game:'Arena',language:run,specialty:'Aim',bio:'Practice',achievement:'Finalist',slots:[late,early]});
const offer={game:'moba',kind:'session',format:'solo',title:'Refund practice',units:1,price:300};
const session=(await seller.api('offer',offer)).id;
const pack=(await seller.api('offer',{...offer,kind:'weekly_plan',units:3})).id;
await seller.api('payout_request');
await staff.api('staff_payout',{id:coach,kyc:'active',providerAccount:'acc_'+run+'ABC123'});
async function buy(who,slot=early,offerId=session){
  const {paymentId}=await who.api('checkout_start',{checkoutTerms:'2026-12-23',offerId,slot});
  const signed=await who.api('checkout_fake',{paymentId});
  const {state,requestId}=await who.api('checkout_confirm',signed);
  assert.equal(state,'booked');
  return {paymentId,requestId};
}
const mine=async(who,o)=>(await who.api('mine')).requests.find(r=>r.id===o.requestId);
const cancel=(who,o,code)=>who.api('unit',{id:o.requestId,op:'cancel'},code);
const ledger=o=>sql(`SELECT p.status,p.refunded,t.status,t.reversed FROM payments p
  JOIN transfers t ON t.payment_id=p.id WHERE p.id='${o.paymentId}'`);
const queue=async()=> (await staff.api('staff_payments')).items;
const review=async o=>(await queue()).find(r=>r.paymentId===o.paymentId && r.kind==='review');
const decide=(item,decision,options={},code)=>staff.api('staff_payment',
  {id:item.id,paymentId:item.paymentId,decision,...options},code);
await a.api('staff_payments',{},403);
await a.api('staff_payment',{},403);
await a.api('staff_dispute_chat',{},403);

const first=await buy(a);
assert.equal((await mine(a,first)).cancelQuote.amount,30000);
await a.api('unit',{id:first.requestId,op:'cancel',cancelReason:'player_cancel_late'},409);
await cancel(a,first);
await cancel(a,first,409);
assert.equal(ledger(first),'partly_refunded|30000|reversed|25500');
const second=await buy(a,late);
assert.equal((await mine(a,second)).cancelQuote.amount,15000);
await cancel(a,second);
assert.equal(ledger(second),'partly_refunded|15000|released|12750');
const third=await buy(a,null,pack);
sql(`UPDATE coach_requests SET units_done=1 WHERE id='${third.requestId}'`);
assert.equal((await mine(a,third)).cancelQuote.amount,21000);
await cancel(a,third);
assert.equal(ledger(third),'partly_refunded|21000|released|17000');
const fourth=await buy(a);
await cancel(a,fourth);
assert.equal((await mine(a,fourth)).refundStatus,'review');
assert.equal(ledger(fourth),'captured|30000|held|0');
const approved=await review(fourth);
await decide(approved,'approve');
await decide(approved,'approve',{},409);
assert.equal(ledger(fourth),'partly_refunded|30000|reversed|25500');
for (const payCoach of [true,false]) {
  const o=await buy(a,late);
  await cancel(a,o);
  await decide(await review(o),'deny',{payCoach});
  assert.equal(ledger(o),payCoach?'captured|0|released|12750':'captured|0|reversed|25500');
  assert.equal(sql(`SELECT status,created_by FROM refunds WHERE payment_id='${o.paymentId}'`),'failed|'+adminId);
  assert.equal((await mine(a,o)).status,'cancelled');
}
for (let i=0;i<2;i++){
  const o=await buy(b,late);
  await cancel(seller,o);
  assert.equal(ledger(o),'refunded|31500|reversed|25500');
}
assert.equal((await seller.api('mine')).strikeWarning,false);

// Use copied, already ended bookings to move the clock. release_after is
// immutable, so set it at insertion. No trigger or constraint is disabled.
// expires and completed are offsets from now. next is the current unit's time.
function ended({free=false,delay=0,units=1,done=1,release=delay,kind=units===1?'session':'weekly_plan',
    timed=kind==='session',status=free?'accepted':'completed',expires=86400,completed=-3*86400+120,
    next,feedback=false}={}){
  const requestId=randomUUID(),paymentId=randomUUID();
  const at=Math.floor(Date.now()/1000),slot=Math.floor((at-3*86400-3600)/60)*60;
  const recorded=kind==='gameplay_review';
  const request=`INSERT INTO coach_requests(id,coach_id,player_id,slot,kind,price,status,created,offer_id,
    offer_kind,title,units_total,units_done,game,expires,completed_at,recording,due,feedback)
    VALUES('${requestId}','${coach}','${player}',${next===undefined?(free?early:slot):next},'solo',300,'${status}',
      ${slot-100},'${units===1?session:pack}','${kind}','Ended practice',
      ${units},${free?0:done},'moba',${at+expires},${status==='completed'?at+completed:'NULL'},
      ${recorded?"'https://www.youtube.com/watch?v=example'":'NULL'},${recorded?at+3600:'NULL'},
      ${feedback?"'Hold wider angles.'":'NULL'})`;
  if(free) sql(request);
  else sql(`BEGIN; ${request};
    INSERT INTO payments(id,request_id,player,coach,title,game,slot,units_total,provider,provider_order,
        provider_payment,mode,total,price,player_fee,seller_fee,coach_share,aegis_fee,gst_in_fee,status,
        created,updated,checkout_env,offer_id,settle_at)
      -- A weekly plan schedules units later. Only sessions were timed at checkout.
      SELECT '${paymentId}','${requestId}',player,coach,title,game,${timed?slot:'NULL'},${units},provider,
        'order_${paymentId}','pay_${paymentId}',mode,total,price,player_fee,seller_fee,coach_share,
        aegis_fee,gst_in_fee,'captured',${slot-100},${slot-100},checkout_env,offer_id,${at+delay}
      FROM payments WHERE id='${first.paymentId}';
    INSERT INTO transfers(payment_id,coach,amount,status,provider_transfer,created,updated,release_after)
      VALUES('${paymentId}','${coach}',25500,'held','trf_${paymentId}',${slot},${slot},${at+release});
    COMMIT`);
  return {requestId,paymentId};
}
const free=ended({free:true});
await cancel(a,free);
assert.equal((await mine(a,free)).status,'accepted');
assert.equal((await mine(a,free)).slot,null);
assert.equal(sql(`SELECT count(*) FROM payments WHERE request_id='${free.requestId}'`),'0');
async function problem(o,who=a,reason='no_show'){
  await who.api('problem',{requestId:o.requestId,reason});
  return Number(sql(`SELECT id FROM reports WHERE request_id='${o.requestId}' AND status='open'`));
}
const resolve=(id,outcome='upheld',refund)=>staff.api('staff_resolve',{id,outcome,refund,note:'Reviewed order history'});
const frozen=ended({delay:8});
const open=await problem(frozen,a,'late');
const normal=ended({delay:8});
const expiredPack=ended({delay:8,units:3,done:1});
sql(`UPDATE coach_requests SET status='expired',expires=1,completed_at=NULL WHERE id='${expiredPack.requestId}'`);
const full=ended({delay:30});
const againstCoach=await problem(full);
// The drill shares one database across checks, so look past the first page of open reports.
let listed,before;
do { const page=await staff.api('staff_reports',{before}); listed=page.reports.find(r=>r.id===againstCoach); before=page.next; } while (!listed && before);
assert.ok(listed?.paidCoachReport);
await resolve(againstCoach);
assert.equal(ledger(full),'refunded|31500|reversed|25500');
assert.ok((await staff.api('staff_overview')).coachReview.includes(seller.username));
assert.equal((await seller.api('mine')).strikeWarning,true);
assert.equal(sql(`SELECT count(*) FROM coach_strikes WHERE coach='${coach}'`),'3');
const partial=ended({delay:30,units:3,done:1});
await resolve(await problem(partial,a,'late'),'upheld','partial');
assert.equal(ledger(partial),'partly_refunded|21000|released|17000');
const none=ended({delay:15});
await resolve(await problem(none,a,'behaviour'),'upheld','none');
const noShow=ended({delay:15});
await resolve(await problem(noShow,seller));
assert.equal(sql(`SELECT decision FROM payments WHERE id='${noShow.paymentId}'`),'player_no_show');

async function webhook(event,type,entity,key=randomUUID()){
  const body=JSON.stringify({event,payload:{[type]:{entity}}});
  // Public, deterministic simulator fixture. No provider credentials.
  const signature=createHmac('sha256','aegis-local-simulator').update(body).digest('hex');
  const response=await fetch(origin+'/webhooks/razorpay',{method:'POST',body,
    headers:{'x-razorpay-event-id':key,'x-razorpay-signature':signature}});
  assert.equal(response.status,200,event);
}
const bank=ended({delay:10});
const dispute={id:'disp_'+run,payment_id:'pay_'+bank.paymentId,amount:31500,
  reason_code:'not_received',respond_by:hour+86400};
const eventKey=randomUUID();
for (let i=0;i<2;i++) await webhook('payment.dispute.created','dispute',dispute,eventKey);
assert.equal(sql(`SELECT count(*) FROM payment_events WHERE event_id='fake:${eventKey}'`),'1');
assert.equal(ledger(bank),'disputed|0|held|0');
assert.ok((await queue()).some(x=>x.paymentId===bank.paymentId && x.respondBy===dispute.respond_by));
assert.deepEqual((await staff.api('staff_dispute_chat',{paymentId:bank.paymentId})).messages,[]);
const deadline=Date.now()+90000;
while(Date.now()<deadline && [normal,none,noShow,expiredPack].some(o=>!ledger(o).includes('released'))) await wait(1200);
for (const o of [normal,none,noShow]) assert.equal(ledger(o),'captured|0|released|0');
assert.equal(ledger(expiredPack),'partly_refunded|21000|released|17000');
assert.equal(ledger(frozen),'captured|0|held|0');
assert.equal(ledger(bank),'disputed|0|held|0');
await resolve(open,'dismissed');
assert.equal(ledger(frozen),'captured|0|released|0');
await webhook('payment.dispute.lost','dispute',dispute);
await webhook('payment.dispute.created','dispute',dispute);
assert.equal(ledger(bank),'disputed|0|reversed|25500');
const recovered={...dispute,id:'disp_closed_'+run,payment_id:'pay_'+normal.paymentId};
await webhook('payment.dispute.created','dispute',recovered);
await webhook('payment.dispute.won','dispute',recovered);
assert.equal(ledger(normal),'captured|0|released|0');
await webhook('payment.dispute.lost','dispute',{...recovered,id:'disp_lost_'+run});
const alert=(await queue()).find(x=>x.paymentId===normal.paymentId && x.needsRecovery);
await decide(alert,'handled',{},400);
await decide(alert,'handled',{note:'Reconciled fixture'});
assert.ok(!(await queue()).some(x=>x.paymentId===normal.paymentId));
assert.equal(sql(`SELECT count(*) FROM staff_actions WHERE staff_id='${adminId}'
  AND action IN ('refund-approve','refund-deny','payment-handled','dispute-chat')`),'5');

// A report after release records the award but cannot spend the coach's payout.
await resolve(await problem(none,a,'late'));
assert.equal(ledger(none),'captured|31500|released|0');
assert.ok((await queue()).some(x=>x.paymentId===none.paymentId && x.needsRecovery));
assert.equal(sql(`SELECT status FROM refunds WHERE payment_id='${none.paymentId}'`),'pending');

const retry=ended({delay:300,release:-1});
sql(`UPDATE payments SET failed_step='release' WHERE id='${retry.paymentId}'`);
await decide((await queue()).find(x=>x.paymentId===retry.paymentId),'retry');
assert.equal(ledger(retry),'captured|0|released|0');
const transferFailure=ended({delay:300});
await webhook('transfer.failed','transfer',{id:'trf_'+transferFailure.paymentId});
assert.ok((await queue()).some(x=>x.paymentId===transferFailure.paymentId && x.needsRecovery));
const capture=ended({delay:300});
sql(`UPDATE payments SET capture_review=true WHERE id='${capture.paymentId}'`);
assert.ok((await queue()).some(x=>x.paymentId===capture.paymentId && x.captureReview));
await decide(capture,'handled',{note:'Verified in fixture'});
await webhook('transfer.unknown','transfer',{});

// A coach who closes their account while a capture is in flight is never paid for it.
const leaver=await account('RfLeaver');
await leaver.api('apply',{game:'Arena',language:run,specialty:'Aim',bio:'Practice',achievement:'Finalist',slots:[early]});
const leaving=(await leaver.api('offer',offer)).id;
await leaver.api('payout_request');
await staff.api('staff_payout',{id:uid(leaver),kyc:'active',providerAccount:'acc_'+run+'DEF456'});
const settled=await buy(b,early,leaving);
const inflight=['instant','approve_first'].map((mode,i)=>{
  const requestId=randomUUID(),paymentId=randomUUID(),slot=early+(i+1)*7200;
  const copy=(table,id,changes)=>{
    const columns=sql(`SELECT string_agg(quote_ident(column_name),',') FROM information_schema.columns
      WHERE table_schema='public' AND table_name='${table}' AND is_generated='NEVER'`);
    return `INSERT INTO ${table}(${columns}) SELECT ${columns} FROM (SELECT (jsonb_populate_record(NULL::${table},
      to_jsonb(x)||'${JSON.stringify(changes)}'::jsonb)).* FROM ${table} x WHERE id='${id}') y;`;
  };
  sql(`BEGIN; ${copy('coach_requests',settled.requestId,{id:requestId,slot,paid_request:mode==='approve_first'})}
    ${copy('payments',settled.paymentId,{id:paymentId,request_id:requestId,slot,mode,status:'authorised',settle_at:null,
      lease_until:null,provider_order:'order_'+paymentId,provider_payment:'pay_'+paymentId,
      retry_at:Math.floor(Date.now()/1000)+3600})} COMMIT`);
  return {requestId,paymentId};
});
await leaver.api('delete_account',{username:leaver.username,password:leaver.password});
for (const o of inflight) {
  await webhook('payment.captured','payment',{id:'pay_'+o.paymentId,order_id:'order_'+o.paymentId,amount:31500,currency:'INR'});
}
const refundBy=Date.now()+90000;
const returned='refunded|31500|reversed|25500';
while(Date.now()<refundBy && inflight.some(o=>ledger(o)!==returned)) await wait(1200);
for (const o of inflight) assert.equal(ledger(o),returned);

// Model a pending normal-speed refund, followed by failure and late success.
const asyncRefund=ended({delay:300});
const rid=randomUUID();
sql(`INSERT INTO refunds(id,payment_id,amount,reason,provider_refund,status,created,updated)
  VALUES('${rid}','${asyncRefund.paymentId}',500,'staff','rfnd_${rid}','pending',1,1)`);
const refund={id:'rfnd_'+rid,payment_id:'pay_'+asyncRefund.paymentId,amount:500};
await webhook('refund.failed','refund',refund);
assert.ok((await queue()).some(x=>x.paymentId===asyncRefund.paymentId && x.failure==='refund'));
await webhook('refund.processed','refund',refund);
await webhook('refund.failed','refund',refund);
assert.equal(ledger(asyncRefund),'partly_refunded|500|held|0');
assert.equal(sql(`SELECT status FROM refunds WHERE id='${rid}'`),'processed');
const file=await a.api('export');
assert.ok(file.refunds.some(r=>r.payment_id===first.paymentId && r.amount===30000));
assert.ok(file.disputes.some(d=>d.payment_id===bank.paymentId && d.status==='lost' && !d.provider_dispute));

// Settle one payment now instead of waiting for the minute worker.
const day=86400;
async function settle(o){
  sql(`UPDATE payments SET failed_step='release' WHERE id='${o.paymentId}'`);
  await staff.api('staff_payment',{paymentId:o.paymentId,decision:'retry'});
  sql(`UPDATE payments SET failed_step=NULL WHERE id='${o.paymentId}'`);
}
const held='captured|0|held|0',paidOut='captured|0|released|0',oneOfThree='partly_refunded|21000|released|17000';
const decision=o=>sql(`SELECT decision FROM payments WHERE id='${o.paymentId}'`);
// Still held, and next checked exactly when the report window closes.
function waiting(o,state=held){
  assert.equal(ledger(o),state);
  assert.equal(sql(`SELECT p.settle_at-r.problem_deadline FROM payments p
    JOIN coach_requests r ON r.id=p.request_id WHERE p.id='${o.paymentId}'`),'0');
}
const lapse=(o,column='expires')=>sql(`UPDATE coach_requests SET ${column}=${column}-${3*day} WHERE id='${o.requestId}'`);

// Older timed packs saved the first hour's release time, which has already passed here.
const timedPack=options=>ended({kind:'session',units:3,next:'NULL',delay:300,release:-1,status:'expired',expires:-day,...options});
const midway=timedPack({status:'accepted',expires:day}),missed=timedPack();
for (const o of [midway,missed]) { await settle(o); waiting(o); }
lapse(missed);
await settle(missed);
assert.equal(ledger(missed),oneOfThree);
const unplayed=timedPack({done:0,expires:-4*day});
await settle(unplayed);
assert.equal(ledger(unplayed),returned);

const finished=timedPack({done:3,status:'completed',expires:day,completed:-day});
await settle(finished);
waiting(finished);
lapse(finished,'completed_at');
await settle(finished);
assert.equal(ledger(finished),paidOut);
// Newer ones save expiry plus three days. Full delivery doesn't wait that long.
const prompt=timedPack({done:3,status:'completed',expires:20*day,completed:-4*day,release:23*day});
await settle(prompt);
assert.equal(ledger(prompt),paidOut);

const contested=timedPack();
const contest=await problem(contested,a,'late');
lapse(contested);
await settle(contested);
assert.equal(ledger(contested),held);
assert.equal(decision(contested),'');
await resolve(contest,'dismissed');
assert.equal(ledger(contested),oneOfThree);
// Staff can still decide that nothing is refunded.
const ruling=timedPack();
await resolve(await problem(ruling,a,'behaviour'),'upheld','none');
assert.equal(ledger(ruling),held);
lapse(ruling);
await settle(ruling);
assert.equal(ledger(ruling),paidOut);

const frozenPack=timedPack({expires:-4*day});
const packDispute={...dispute,id:'disp_pack_'+run,payment_id:'pay_'+frozenPack.paymentId};
await webhook('payment.dispute.created','dispute',packDispute);
await settle(frozenPack);
assert.equal(ledger(frozenPack),'disputed|0|held|0');
await webhook('payment.dispute.won','dispute',packDispute);
assert.equal(ledger(frozenPack),oneOfThree);
// The old rule chose full payment, but its release never went through.
const stuck=timedPack({expires:-4*day});
sql(`UPDATE payments SET decision='completed' WHERE id='${stuck.paymentId}'`);
await settle(stuck);
assert.equal(ledger(stuck),oneOfThree);
assert.equal(decision(stuck),'partly_delivered');

// A player who never confirms feedback received it all the same.
const lapsedReview=options=>ended({kind:'gameplay_review',next:'NULL',done:0,delay:300,release:-1,
  status:'expired',expires:-4*day,...options});
for (const [options,expected] of [[{feedback:true},paidOut],[{feedback:true,units:3},oneOfThree],[{},returned]]) {
  const o=lapsedReview(options);
  await settle(o);
  assert.equal(ledger(o),expected);
}

const unit=(who,o,op,input={},code)=>who.api('unit',{id:o.requestId,op,...input},code);
const reviewOffer={...offer,kind:'gameplay_review',title:'Refund review',turnaround_days:3};
const reviewOffers=[];
for (const units of [1,3]) reviewOffers.push((await seller.api('offer',{...reviewOffer,units})).id);
async function reviewed(offerId){
  const o=await buy(b,null,offerId);
  await unit(b,o,'submit',{recording:'https://youtu.be/example1'});
  assert.deepEqual((await mine(b,o)).cancelQuote,{amount:30000,reason:'player_cancel_early'});
  await unit(seller,o,'deliver',{feedback:'Hold wider angles.'});
  return o;
}
const single=await reviewed(reviewOffers[0]);
for (const who of [b,seller]) {
  const row=await mine(who,single);
  assert.equal(row.cancelQuote,null);
  assert.equal(row.canReport,true);
  await cancel(who,single,409);
}
assert.equal(ledger(single),held);
await unit(b,single,'confirm');
await settle(single);
assert.equal(ledger(single),paidOut);
const several=await reviewed(reviewOffers[1]);
assert.deepEqual((await mine(b,several)).cancelQuote,{amount:21000,reason:'partly_delivered'});
await cancel(b,several);
waiting(several,'partly_refunded|21000|partly_reversed|17000');
await resolve(await problem(several,b,'late'));
assert.equal(ledger(several),returned);

const sessions=(await seller.api('offer',{...offer,title:'Three sessions',units:3})).id;
const course=await buy(b,late,sessions);
assert.equal(sql(`SELECT t.release_after-r.expires FROM transfers t JOIN payments p ON p.id=t.payment_id
  JOIN coach_requests r ON r.id=p.request_id WHERE p.id='${course.paymentId}'`),String(3*day));
async function play(done){
  const past=Math.floor((Date.now()/1000-7200)/60)*60;
  sql(`UPDATE coach_requests SET slot=${past},units_done=${done} WHERE id='${course.requestId}'`);
  await unit(b,course,'done');
  return unit(seller,course,'done');
}
assert.deepEqual(await play(0),{status:'accepted',units_done:1});
await settle(course);
waiting(course);
assert.deepEqual(await play(2),{status:'completed',units_done:3});
waiting(course);
lapse(course,'completed_at');
await settle(course);
assert.equal(ledger(course),paidOut);

// Closing an account cancels its orders and erases feedback, but not the delivery.
const closing=lapsedReview({status:'accepted',expires:day,release:30*day});
await unit(seller,closing,'deliver',{feedback:'Hold wider angles.'});
await a.api('delete_account',{username:a.username,password:a.password});
await settle(closing);
waiting(closing);
assert.equal(decision(closing),'completed');
await settle(midway);
assert.equal(ledger(midway),oneOfThree);
assert.equal(sql(`SELECT count(*) FROM refunds WHERE cancel_player='${player}'`),'0');
assert.equal(sql(`SELECT count(*) FROM payments p JOIN disputes d ON d.payment_id=p.id
  WHERE p.id='${bank.paymentId}' AND player<>'${player}'`),'1');
assert.equal(ledger(first),'partly_refunded|30000|reversed|25500');
console.log('Passed cancellations, reviews, abuse limits, release, timed packs, delivered feedback, disputes, replay, export and closure.');
