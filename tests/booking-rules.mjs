// Run only through check-market -Test booking-rules or the disposable role drill.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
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
const seller=await account('Book');
const players=[];
for (let i=0;i<7;i++) players.push(await account('Player'+i));
const [a,b,c,d,e,f,g]=players;
const day=86400;
const today=Math.floor((Date.now()/1000+19800)/day);
const monday=(today+9-(today+5)%7)*day-19800; // Monday at least two days ahead.
const slots=[9,11,13,15,17,19,21,33,35,37,39,41].map(h=>monday+h*3600);
const profile={game:'Arena',language:run,specialty:'Aim',bio:'Practice',achievement:'Finalist',slots};
await seller.api('apply',profile);
const coachId=(await seller.api('mine')).application.id;
const coach={coach:coachId};
const offer={game:'moba',kind:'session',format:'solo',title:'Aim practice',units:1,price:300};
const offerId=(await seller.api('offer',offer)).id;
await seller.api('payout_request');
sql(`UPDATE payout_accounts SET kyc='active',provider_account='acc_${run}ABC123' WHERE account_id='${coachId}'`);
const settings=input=>seller.api('booking_settings',input);
const start=(who,i,code)=>who.api('checkout_start',{offerId,slot:slots[i]},code);
const sign=(who,{paymentId})=>who.api('checkout_fake',{paymentId});
const pay=async(who,i)=>who.api('checkout_confirm',await sign(who,await start(who,i)));
const detail=who=>who.api('detail',{coachId});
const respond=(order,status,code)=>seller.api('respond',{id:order.requestId,status},code);
const state=id=>sql(`SELECT r.status,p.status FROM coach_requests r JOIN payments p ON p.request_id=r.id WHERE r.id='${id}'`);
const holds=id=>sql(`SELECT count(*) FROM reserved_slots WHERE request_id='${id}'`);
const mine=async(who,order)=>(await who.api('mine')).requests.find(r=>r.id===order.requestId);
const cancelled=async(who,order)=>who.api('unit',{id:order.requestId,op:'cancel'});
await seller.api('booking_settings',{booking_mode:'x'},400);
await seller.api('booking_settings',{max_per_day:21},400);
await seller.api('booking_settings',{max_per_week:0},400);
await seller.api('booking_settings',{max_active_orders:51},400);
await settings({booking_mode:'approve_first'});
assert.equal((await detail(a)).bookingMode,'approve_first');
await a.api('waitlist_join',coach,409);
await seller.api('waitlist_join',coach,400);

const first=await start(a,0);
assert.equal(first.request,true);
assert.equal(first.mode,'approve_first');
const signature=await sign(a,first);
const pending=await a.api('checkout_confirm',signature);
assert.equal(pending.state,'pending');
assert.equal((await a.api('checkout_confirm',signature)).requestId,pending.requestId);
assert.equal((await mine(a,pending)).reserved,31500);
assert.equal(state(pending.requestId),'pending|authorised');
assert.equal(holds(pending.requestId),'0');
assert.equal(sql(`SELECT retry_at IS NULL FROM payments WHERE id='${first.paymentId}'`),'t');
assert.equal(sql(`SELECT count(*) FROM transfers WHERE payment_id='${first.paymentId}'`),'0');
// A direct transition without an acceptance must fail, even for the owner.
sql(`DO $$ BEGIN
  BEGIN
    UPDATE payments SET status='captured' WHERE id='${first.paymentId}';
    RAISE EXCEPTION 'Unexpected capture';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Coach approval required' THEN RAISE; END IF;
  END;
END; $$;`);
await start(a,1,409);
const other=await pay(b,0);
await respond(pending,'accepted');
assert.equal(state(other.requestId),'declined|voided');
assert.equal(state(pending.requestId),'accepted|captured');
assert.equal(holds(pending.requestId),'2');
assert.match(sql(`SELECT t.status,i.number FROM transfers t JOIN fee_invoices i USING(payment_id)
  WHERE t.payment_id='${first.paymentId}'`),/^held\|AEG\//);
await respond(pending,'accepted',409);
await cancelled(a,pending);
assert.equal(state(pending.requestId),'cancelled|partly_refunded');
assert.equal(holds(pending.requestId),'0');
assert.equal((await mine(a,pending)).refundAmount,30000);

const decline=await pay(b,1);
await respond(decline,'declined');
assert.equal(state(decline.requestId),'declined|voided');
assert.equal(holds(decline.requestId),'0');
assert.ok((await mine(b,decline)).returnBy>Date.now()/1000+10*day);
const withdrawn=await pay(c,1);
await c.api('respond',{id:withdrawn.requestId,status:'cancelled'});
assert.equal(state(withdrawn.requestId),'cancelled|voided');

const removed=await pay(c,2);
await seller.api('apply',{...profile,slots:slots.filter(s=>s!==slots[2])});
assert.equal((await respond(removed,'accepted',409)).error,'This time is no longer free.');
assert.equal(state(removed.requestId),'declined|voided');
await seller.api('apply',profile);
const disabled=await pay(c,2);
sql(`UPDATE payout_accounts SET kyc='suspended' WHERE account_id='${coachId}'`);
await respond(disabled,'accepted',409);
assert.equal(state(disabled.requestId),'declined|voided');
sql(`UPDATE payout_accounts SET kyc='active' WHERE account_id='${coachId}'`);

const timeout=await pay(d,1);
sql(`UPDATE coach_requests SET created=created-86401 WHERE id='${timeout.requestId}'`);
// Only query the fixture DB here. The minute worker must expire the request independently of mine.
const deadline=Date.now()+75000;
while (Date.now()<deadline && state(timeout.requestId)==='pending|authorised') await wait(1200);
assert.equal(state(timeout.requestId),'expired|voided');
const lazy=await pay(d,1);
sql(`UPDATE coach_requests SET created=created-86401 WHERE id='${lazy.requestId}'`);
assert.equal((await mine(d,lazy)).status,'expired');
assert.equal(state(lazy.requestId),'expired|voided');

const displaced=await pay(e,2);
slots[2]+=1800;
await seller.api('apply',profile);
await settings({booking_mode:'instant'});
const instant=await pay(f,2);
assert.equal(instant.state,'booked');
assert.equal(state(displaced.requestId),'declined|voided');
assert.equal((await respond(displaced,'accepted',409)).error,'This time is no longer free.');
await cancelled(f,instant);

await settings({max_per_day:1,max_per_week:1});
const racers=[b,c];
const checkouts=await Promise.all(racers.map((who,i)=>start(who,i+3)));
const signed=await Promise.all(racers.map((who,i)=>sign(who,checkouts[i])));
const result=await Promise.all(racers.map((who,i)=>who.api('checkout_confirm',signed[i])));
assert.deepEqual(result.map(r=>r.state).sort(),['booked','slot_taken']);
const loser=result.findIndex(r=>r.state==='slot_taken');
assert.equal(result[loser].message,'@'+seller.username+' is fully booked for that day.');
assert.equal(sql(`SELECT status FROM payments WHERE id='${checkouts[loser].paymentId}'`),'voided');
const weekLoss=await pay(g,7);
assert.equal(weekLoss.state,'slot_taken');
assert.equal(weekLoss.message,'@'+seller.username+' is fully booked for that week.');
const full=await detail(d);
assert.equal(full.fullyBooked,true);
assert.deepEqual(full.slots,[]);
assert.ok(full.fullSlots.includes(slots[7]));
assert.equal((await d.api('browse',{language:run})).coaches[0].fullyBooked,true);

const idOf=who=>sql(`SELECT id FROM account_users WHERE username='${who.username}'`);
// Seed only the player's count, without 30 signups or clock changes.
const limitPlayer=idOf(g);
sql(`WITH others AS (INSERT INTO account_users(id,username)
  SELECT gen_random_uuid()::text,'Deleted account' FROM generate_series(1,30) RETURNING id)
  INSERT INTO waitlist(coach,player,joined,expires)
  SELECT id,'${limitPlayer}',0,extract(epoch FROM now())::bigint+3600 FROM others`);
await g.api('waitlist_join',coach,409);
sql(`DELETE FROM account_users WHERE username='Deleted account' AND id IN
  (SELECT coach FROM waitlist WHERE player='${limitPlayer}' AND joined=0)`);
await g.api('waitlist_join',coach);
await g.api('waitlist_leave',coach);
assert.equal((await detail(g)).waitlisted,false);
for (const who of [g,a,b,c,d,e,f]) await who.api('waitlist_join',coach);
assert.equal((await detail(g)).waitlisted,true);
const expired=idOf(g);
assert.equal(sql(`SELECT expires-joined FROM waitlist WHERE player='${expired}'`),'1209600');
sql(`UPDATE waitlist SET expires=1 WHERE player='${expired}'`);
assert.equal((await detail(g)).waitlisted,false);
await cancelled(racers[1-loser],result[1-loser]);
for (const [i,who] of players.entries()) {
  const data=await who.api('notices');
  assert.equal(data.unseen,i<5?1:0);
  if (i<5) {
    assert.equal(data.notices[0].coach,coachId);
    assert.equal(data.notices[0].kind,'slot_open');
    assert.equal(data.notices[0].tag,seller.username);
  }
}
await d.api('notices_seen');
assert.equal((await d.api('notices')).unseen,0);
const exported=await d.api('export');
assert.equal(exported.waitlist[0].coach,coachId);
assert.equal(exported.notices[0].seen,true);
const deleted=idOf(d);
await d.api('delete_account',{username:d.username,password:d.password});
for (const [table,key] of [['waitlist','player'],['notices','account']]) {
  assert.equal(sql(`SELECT count(*) FROM ${table} WHERE ${key}='${deleted}'`),'0');
}
await settings({booking_mode:'approve_first'});
const waiting=await pay(e,5);
await settings({booking_mode:'instant'});
const winner=await pay(g,6);
assert.equal((await respond(waiting,'accepted',409)).error,'This time is no longer free.');
assert.equal(state(waiting.requestId),'declined|voided');
// Rejoin an unnotified player while capacity is still full.
await b.api('waitlist_leave',coach);
await b.api('waitlist_join',coach);
await settings({max_per_day:null,max_per_week:null});
assert.equal((await b.api('notices')).notices.length,2);
assert.equal((await f.api('notices')).unseen,1);
assert.equal((await pay(e,5)).state,'booked');
assert.equal((await detail(e)).waitlisted,false);
assert.equal(winner.state,'booked');

const review=(await seller.api('offer',{...offer,kind:'gameplay_review',turnaround_days:2})).id;
// Paid cancellations end the order instead of leaving an unscheduled unit.
assert.equal(sql(`SELECT count(*) FROM coach_requests WHERE coach_id='${coachId}' AND slot IS NULL AND status='accepted'`),'0');
await settings({max_active_orders:1});
const reviewOrder=async who=>who.api('checkout_confirm',await sign(who,await who.api('checkout_start',{offerId:review})));
assert.equal((await reviewOrder(f)).state,'booked');
assert.equal((await detail(c)).ordersFull,true);
assert.equal((await reviewOrder(c)).state,'slot_taken');
await seller.api('apply',{...profile,slots:[]});
await c.api('waitlist_leave',coach);
await c.api('waitlist_join',coach);
const before=(await c.api('notices')).notices.length;
await seller.api('apply',profile);
assert.equal((await c.api('notices')).notices.length,before+1);
await seller.api('delete_account',{username:seller.username,password:seller.password});
for (const table of ['waitlist','notices']) assert.equal(sql(`SELECT count(*) FROM ${table} WHERE coach='${coachId}'`),'0');
console.log('Passed approval, capture, void, timeouts, overlapping claims, capacity races, waitlist, notices, export and closure.');
