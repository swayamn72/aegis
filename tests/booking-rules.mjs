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
assert.equal((await a.api('browse')).payments,'fake','the directory must not advertise free sessions during checkout');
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
const settings=async input=>{
  if (input.booking_mode) sql(`UPDATE coach_profiles SET booking_mode='instant' WHERE account_id='${coachId}'`);
  return seller.api('booking_settings',input);
};
// No listing can use this now, but requests sent before the change must still be answered. Lift the rule here to make some.
const approveFirst=()=>sql(`ALTER TABLE coach_profiles DROP CONSTRAINT IF EXISTS coach_profiles_booking_mode_check;
  UPDATE coach_profiles SET booking_mode='approve_first' WHERE account_id='${coachId}'`);
const start=(who,i,code)=>who.api('checkout_start',{checkoutTerms:'2026-12-23',offerId,slot:slots[i]},code);
const sign=(who,{paymentId})=>who.api('checkout_fake',{paymentId});
const pay=async(who,i)=>who.api('checkout_confirm',await sign(who,await start(who,i)));
const detail=who=>who.api('detail',{coachId});
const respond=(order,status,code)=>seller.api('respond',{id:order.requestId,status},code);
const state=id=>sql(`SELECT r.status,p.status FROM coach_requests r JOIN payments p ON p.request_id=r.id WHERE r.id='${id}'`);
const holds=id=>sql(`SELECT count(*) FROM reserved_slots WHERE request_id='${id}'`);
const idOf=who=>sql(`SELECT id FROM account_users WHERE username='${who.username}'`);
// Exactly one hold each for the coach and the player, at the booked time.
const assertPair=(order,who,i)=>assert.equal(sql(`SELECT count(*),count(DISTINCT account_id)
  FILTER (WHERE slot=${slots[i]} AND account_id IN ('${coachId}','${idOf(who)}'))
  FROM reserved_slots WHERE request_id='${order.requestId}'`),'2|2');
const uncaptured=({paymentId})=>assert.equal(sql(`SELECT status,request_id IS NULL,capture_review,
  (SELECT count(*) FROM transfers WHERE payment_id=p.id),(SELECT count(*) FROM fee_invoices WHERE payment_id=p.id)
  FROM payments p WHERE id='${paymentId}'`),'voided|t|f|0|0');
const mine=async(who,order)=>(await who.api('mine')).requests.find(r=>r.id===order.requestId);
const cancelled=async(who,order)=>who.api('unit',{id:order.requestId,op:'cancel'});
await seller.api('booking_settings',{booking_mode:'x'},400);
await seller.api('booking_settings',{max_per_day:21},400);
await seller.api('booking_settings',{max_per_week:0},400);
await seller.api('booking_settings',{max_active_orders:51},400);
await seller.api('booking_settings',{booking_mode:'approve_first'},400);
approveFirst();
assert.equal((await detail(a)).bookingMode,'approve_first');
await a.api('waitlist_join',coach,409);
await seller.api('waitlist_join',coach,400);

// B opens checkout first, but A pays first. Opening alone holds nothing.
const early=await start(b,0);
const first=await start(a,0);
assert.equal(sql(`SELECT count(*) FROM reserved_slots WHERE account_id='${coachId}'`),'0');
assert.ok((await detail(c)).slots.includes(slots[0]));
assert.equal(first.request,true);
assert.equal(first.mode,'approve_first');
const signature=await sign(a,first);
const pending=await a.api('checkout_confirm',signature);
assert.equal(pending.state,'pending');
assert.equal((await a.api('checkout_confirm',signature)).requestId,pending.requestId);
assert.equal((await mine(a,pending)).reserved,31500);
assert.equal(state(pending.requestId),'pending|authorised');
assertPair(pending,a,0);
assert.equal((await mine(seller,pending)).status,'pending');
assert.ok(!(await detail(c)).slots.includes(slots[0]));
assert.equal((await start(c,0,409)).error,'That time is already booked.');
assert.equal((await b.api('checkout_status',{paymentId:early.paymentId})).taken,true);
const earlySignature=await sign(b,early);
for (let i=0;i<2;i++) assert.equal((await b.api('checkout_confirm',earlySignature)).state,'slot_taken');
uncaptured(early);
assertPair(pending,a,0);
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
await respond(pending,'accepted');
assert.equal(state(pending.requestId),'accepted|captured');
assertPair(pending,a,0);
assert.match(sql(`SELECT t.status,i.number FROM transfers t JOIN fee_invoices i USING(payment_id)
  WHERE t.payment_id='${first.paymentId}'`),/^held\|AEG\//);
await respond(pending,'accepted',409);
await cancelled(a,pending);
assert.equal(state(pending.requestId),'cancelled|partly_refunded');
assert.equal(holds(pending.requestId),'0');
assert.equal((await mine(a,pending)).refundAmount,30000);

// Both checkouts are open and signed before the two payments race for one time.
const rivals=[b,c];
const rivalOrders=await Promise.all(rivals.map(who=>start(who,1)));
const rivalSigned=await Promise.all(rivals.map((who,i)=>sign(who,rivalOrders[i])));
const raced=await Promise.all(rivals.map((who,i)=>who.api('checkout_confirm',rivalSigned[i])));
assert.deepEqual(raced.map(r=>r.state).sort(),['pending','slot_taken']);
const won=raced.findIndex(r=>r.state==='pending');
const decline=raced[won];
assertPair(decline,rivals[won],1);
uncaptured(rivalOrders[1-won]);
assert.equal(sql(`SELECT count(*) FROM reserved_slots WHERE during && int8range(${slots[1]},${slots[1]+3600})`),'2');
assert.equal(sql(`SELECT count(*) FROM coach_requests WHERE coach_id='${coachId}' AND slot=${slots[1]}`),'1');
await respond(decline,'declined');
assert.equal(state(decline.requestId),'declined|voided');
assert.equal(holds(decline.requestId),'0');
assert.ok((await mine(rivals[won],decline)).returnBy>Date.now()/1000+10*day);
// Each payment for a released time below also proves that it can be reused.
const withdrawn=await pay(rivals[1-won],1);
assertPair(withdrawn,rivals[1-won],1);
// Free cancellation must not bypass the payment void path for an authorisation.
await rivals[1-won].api('block',{requestId:withdrawn.requestId});
assert.equal(state(withdrawn.requestId),'pending|authorised');
assertPair(withdrawn,rivals[1-won],1);
await rivals[1-won].api('respond',{id:withdrawn.requestId,status:'cancelled'});
assert.equal(state(withdrawn.requestId),'cancelled|voided');
assert.equal(holds(withdrawn.requestId),'0');
await rivals[1-won].api('unblock',{requestId:withdrawn.requestId});

const removed=await pay(c,2);
await seller.api('apply',{...profile,slots:slots.filter(s=>s!==slots[2])});
assert.equal((await respond(removed,'accepted',409)).error,'This time is no longer free.');
assert.equal(state(removed.requestId),'declined|voided');
assert.equal(holds(removed.requestId),'0');
await seller.api('apply',profile);
const disabled=await pay(c,2);
sql(`UPDATE payout_accounts SET kyc='suspended' WHERE account_id='${coachId}'`);
await respond(disabled,'accepted',409);
assert.equal(state(disabled.requestId),'declined|voided');
assert.equal(holds(disabled.requestId),'0');
sql(`UPDATE payout_accounts SET kyc='active' WHERE account_id='${coachId}'`);

const timeout=await pay(d,1);
sql(`UPDATE coach_requests SET created=created-86401 WHERE id='${timeout.requestId}'`);
// Only query the fixture DB here. The minute worker must expire the request independently of mine.
const deadline=Date.now()+75000;
while (Date.now()<deadline && state(timeout.requestId)==='pending|authorised') await wait(1200);
assert.equal(state(timeout.requestId),'expired|voided');
assert.equal(holds(timeout.requestId),'0');
const lazy=await pay(d,1);
assertPair(lazy,d,1);
sql(`UPDATE coach_requests SET created=created-86401 WHERE id='${lazy.requestId}'`);
assert.equal((await mine(d,lazy)).status,'expired');
assert.equal(state(lazy.requestId),'expired|voided');
assert.equal(holds(lazy.requestId),'0');

// A pending hold blocks an overlapping instant checkout instead of being displaced.
const moved=await pay(e,2);
slots[2]+=1800;
await seller.api('apply',profile);
await settings({booking_mode:'instant'});
assert.ok(!(await detail(f)).slots.includes(slots[2]));
assert.equal((await start(f,2,409)).error,'That time is already booked.');
assert.equal(state(moved.requestId),'pending|authorised');
assert.equal((await respond(moved,'accepted',409)).error,'This time is no longer free.');
assert.equal(state(moved.requestId),'declined|voided');
assert.equal(holds(moved.requestId),'0');
const instant=await pay(f,2);
assert.equal(instant.state,'booked');
assertPair(instant,f,2);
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
// A paid pending request takes the last place for both the day and the week.
approveFirst();
const waiting=await pay(e,5);
await settings({booking_mode:'instant'});
assert.equal((await detail(g)).fullyBooked,true);
for (const [i,period] of [[6,'day'],[8,'week']]) {
  const loss=await pay(g,i);
  assert.equal(loss.state,'slot_taken');
  assert.equal(loss.message,'@'+seller.username+' is fully booked for that '+period+'.');
}
// Declining releases the place and tells the next player on the waitlist.
assert.equal((await f.api('notices')).unseen,0);
await respond(waiting,'declined');
assert.equal(holds(waiting.requestId),'0');
assert.equal((await f.api('notices')).unseen,1);
approveFirst();
const approved=await pay(e,5);
assert.equal((await detail(e)).waitlisted,true);
// Its own place must not block acceptance at a limit of one.
await respond(approved,'accepted');
assert.equal(state(approved.requestId),'accepted|captured');
assertPair(approved,e,5);
assert.equal((await detail(e)).waitlisted,false);
// Rejoin an unnotified player while capacity is still full.
await b.api('waitlist_leave',coach);
await b.api('waitlist_join',coach);
await settings({booking_mode:'instant',max_per_day:null,max_per_week:null});
assert.equal((await b.api('notices')).notices.length,2);
assert.equal((await f.api('notices')).unseen,1);
assert.equal((await pay(g,6)).state,'booked');

const review=(await seller.api('offer',{...offer,kind:'gameplay_review',turnaround_days:2})).id;
// Paid cancellations end the order instead of leaving an unscheduled unit.
assert.equal(sql(`SELECT count(*) FROM coach_requests WHERE coach_id='${coachId}' AND slot IS NULL AND status='accepted'`),'0');
await settings({max_active_orders:1});
approveFirst();
const reviewOrder=async who=>who.api('checkout_confirm',await sign(who,await who.api('checkout_start',{checkoutTerms:'2026-12-23',offerId:review})));
// Orders without a time hold nothing and count only once accepted.
const unslotted=await reviewOrder(f);
assert.equal(unslotted.state,'pending');
assert.equal(holds(unslotted.requestId),'0');
assert.equal((await detail(c)).ordersFull,false);
await respond(unslotted,'accepted');
assert.equal(state(unslotted.requestId),'accepted|captured');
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
console.log('Passed first payment wins, exclusive pending holds, approval, capture, void, timeouts, capacity races, waitlist, notices, export and closure.');
