// scripts/check-market.ps1 -Test booking-eligibility. Runs only against its disposable database.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';

const db=new URL(process.env.DATABASE_URL);
assert.match(db.pathname,/^\/aegis_check_[a-f0-9]{32}$/);
assert.equal(db.hostname,'127.0.0.1');
assert.equal(process.env.AEGIS_PORT,'4198');
assert.ok(!process.env.AEGIS_PAYMENTS);
assert.ok(process.env.AEGIS_TEST_BIN);
const admin=(...args)=>execFileSync(process.env.AEGIS_TEST_BIN,args,{stdio:'pipe',windowsHide:true});
const psql=join(process.env.ProgramFiles,'PostgreSQL','18','bin','psql.exe');
const args=['-X','-h',db.hostname,'-p',db.port,'-U',process.env.AEGIS_TEST_SQL_USER||db.username,
  '-d',db.pathname.slice(1),'-v','ON_ERROR_STOP=1','-qtA'];
function sql(query) {
  return execFileSync(psql,[...args,'-c',query],
    {encoding:'utf8',windowsHide:true}).trim().replaceAll('\r\n','\n');
}

function held(id) {
  assert.match(id,/^[a-f0-9-]{36}$/);
  return sql("SELECT slot FROM reserved_slots WHERE request_id='"+id+"' ORDER BY slot");
}

const suffix=randomUUID().slice(0,7);
async function account(prefix) {
  const who={name:prefix+suffix,cookie:''};
  await call(who,'register',{username:who.name,password:randomUUID(),birthDate:'1995-05-05',acceptTerms:true});
  return who;
}
async function send(who,action,input) {
  const res=await fetch('http://127.0.0.1:4198/api/market',{method:'POST',signal:AbortSignal.timeout(15000),
    headers:{'content-type':'application/json',...(who.cookie&&{cookie:who.cookie})},
    body:JSON.stringify({action,...input})});
  const set=res.headers.get('set-cookie');
  if (set) who.cookie=set.split(';')[0];
  return {status:res.status,body:await res.json()};
}
// expected is one status or a list of acceptable ones.
async function call(who,action,input={},expected=200) {
  const res=await send(who,action,input);
  assert.ok([expected].flat().includes(res.status),
    `${action}: expected ${expected}, got ${res.status} ${res.body.error||res.body.status||''}`);
  return res.body;
}

const seller=await account('EligS'), buyer=await account('EligB'), player=await account('EligP');
const day=86400, start=Math.ceil(Date.now()/3600000)*3600+2*day;
const slots=[0,1,2].map(i=>start+i*day);
await call(seller,'apply',{game:'VALORANT',language:'English',specialty:'Duelist',bio:'Practice',
  achievement:'Finalist',slots});
const coachId=(await call(seller,'mine')).application.id;
const spec={kind:'session',game:'valorant',format:'solo',title:'Aim practice',price:300,units:1,valid_days:30};
const session=(await call(seller,'offer',spec)).id;
const review=(await call(seller,'offer',{...spec,kind:'gameplay_review',title:'Recording review',turnaround_days:2})).id;

const order=async(who,id)=>(await call(who,'mine')).requests.find(r=>r.id===id);
const accept=(id,expected)=>call(seller,'respond',{id,status:'accepted'},expected);
// Without a slot this requests the untimed gameplay review.
async function request(player,slot,offerId=slot?session:review) {
  const {id}=await call(player,'request',{coachId,offerId,slot});
  const {status,revision}=await order(player,id);
  assert.equal(status,'pending');
  assert.equal(held(id),slot?slot+'\n'+slot:'');
  return {id,revision};
}
const pair=async(player,slot)=>[await request(player,slot),await request(player)];

// A stale seller action cannot reopen a cancelled request or bump it a second time.
async function closed({id,revision},reader,codes=409) {
  const state=async()=>{const r=await order(reader,id);return [r.status,r.revision];};
  assert.equal(held(id),'');
  assert.deepEqual(await state(),['cancelled',revision+1]);
  await accept(id,codes);
  assert.deepEqual(await state(),['cancelled',revision+1]);
}
async function refused(requests,reader=buyer) {
  const errors=[];
  for (const r of requests) {
    const {error}=await accept(r.id,409);
    assert.ok(error);
    assert.doesNotMatch(error,/block|suspend|hidden|staff|moderat/i);
    errors.push(error);
    await closed(r,reader);
  }
  return errors;
}

// Keep this first: a binary without the eligibility check stops here with a 200.
const stale=await request(buyer,slots[0]);
await call(buyer,'block',{requestId:stale.id});
await refused([stale]);
await call(buyer,'unblock',{requestId:stale.id});

// Hold a block open while all three calls queue. With no public times left, a join
// that trusted its pre-lock snapshot of the blocks table would succeed, not see an opening.
const queued=await request(buyer,slots[0]);
await call(seller,'availability_save',{username:seller.name,slots:[]});
assert.deepEqual((await call(buyer,'detail',{coachId})).slots,[]);
const blocker=spawn(psql,args,{windowsHide:true,timeout:15000,stdio:['pipe','pipe','inherit']});
const exited=once(blocker,'exit');
const lost=exited.then(([code])=>assert.fail(`psql exited early with ${code}`));
lost.catch(()=>{}); // It also rejects after the normal exit below.
blocker.stdin.on('error',()=>{}); // A broken pipe is reported by the exit instead.
let results;
try {
  const ready=once(blocker.stdout,'data',{signal:AbortSignal.timeout(5000)});
  blocker.stdin.write(`BEGIN;
    SET LOCAL idle_in_transaction_session_timeout='10s';
    INSERT INTO blocks(blocker,blocked,created)
      SELECT player_id,coach_id,created FROM coach_requests WHERE id='${queued.id}';
    SELECT 'ready';\n`);
  assert.equal(String((await Promise.race([ready,lost]))[0]).trim(),'ready');
  const attempts=[
    send(buyer,'waitlist_join',{coach:coachId}),
    send(seller,'respond',{id:queued.id,status:'accepted'}),
    send(buyer,'request',{coachId,offerId:review}),
  ];
  results=Promise.all(attempts);
  results.catch(()=>{}); // Awaited below, unless the race fails first.
  const early=Promise.race(attempts).then(r=>
    assert.fail(`a call did not wait for the block: ${r.status} ${r.body.error||''}`));
  early.catch(()=>{});
  const deadline=Date.now()+3500;
  while (Number(sql("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'"))<3) {
    assert.ok(Date.now()<deadline,'all three calls should reach the lock');
    await Promise.race([wait(30),lost,early]);
  }
  blocker.stdin.end('COMMIT;\n');
  assert.equal((await exited)[0],0);
} finally {
  blocker.kill(); // Rolls back after a failure. Does nothing once psql has exited.
}
assert.deepEqual((await results).map(r=>r.status),[404,409,409]);
await closed(queued,buyer);
await call(buyer,'unblock',{requestId:queued.id});
assert.equal(sql("SELECT count(*) FROM waitlist WHERE coach='"+coachId+"'"),'0');
assert.equal((await call(buyer,'detail',{coachId})).waitlisted,false);
await call(seller,'availability_save',{username:seller.name,slots});

// Orders accepted before a block must survive it in both directions.
const kept=await pair(buyer,slots[1]);
for (const {id} of kept) await accept(id);
const agreed=async()=>{
  const states=[];
  for (const who of [buyer,seller]) for (const {id} of kept) {
    const {status,revision,slot}=await order(who,id);
    states.push([status,revision,slot,held(id)]);
  }
  return states;
};
const before=await agreed();
assert.ok(before.every(([status])=>status==='accepted'));

const answers=[];
for (const [blocker,other] of [[buyer,seller],[seller,buyer]]) {
  const target={requestId:kept[0].id};
  // Cancellation and release are immediate. Only the other waitlisted player gets an opening.
  const answered=await pair(buyer,slots[0]);
  await call(seller,'availability_save',{username:seller.name,slots:[slots[0]]});
  for (const who of [buyer,player]) await call(who,'waitlist_join',{coach:coachId});
  await call(blocker,'block',target);
  assert.equal(held(answered[0].id),'');
  await call(buyer,'waitlist_join',{coach:coachId},404);
  assert.equal((await call(buyer,'notices')).unseen,0);
  assert.equal((await call(player,'notices')).unseen,1);
  await call(player,'waitlist_leave',{coach:coachId});
  await call(player,'notices_seen');
  answers.push(await refused(answered));
  assert.deepEqual(await agreed(),before);
  await call(blocker,'unblock',target);
  assert.equal((await call(buyer,'detail',{coachId})).waitlisted,false);
  await call(seller,'availability_save',{username:seller.name,slots});
  // Unblocking before either participant opens their bookings must not revive a request.
  const unread=await pair(buyer,slots[0]);
  await call(blocker,'block',target);
  await call(blocker,'unblock',target);
  for (const r of unread) await closed(r,other);
  assert.deepEqual(await agreed(),before);
}
assert.deepEqual(answers[0],answers[1],'the answer must not reveal who blocked whom');

// The same people can book again. A saved quote and free holds survive
// offer edits and the editor omitting reserved times from the open list.
const saved=await request(buyer,slots[0]);
await call(seller,'availability_save',{username:seller.name,slots:[slots[2]]});
await call(seller,'offer',{...spec,id:session,price:400,active:false});
await accept(saved.id);
const agreedOrder=await order(buyer,saved.id);
assert.deepEqual([agreedOrder.status,agreedOrder.price],['accepted',300]);
await call(seller,'offer',{...spec,id:session});

// Simulate an incomplete reservation. Only the acceptance guard can catch it.
const broken=await request(buyer,slots[2]);
sql("DELETE FROM reserved_slots WHERE request_id='"+broken.id+"' AND account_id='"+coachId+"'");
assert.equal(held(broken.id),String(slots[2]));
await refused([broken]);

// Revoking Pro approval cancels a match pack only.
await call(seller,'pro_apply',{proof:'Eligibility fixture'});
admin('pro-approve',seller.name);
const pack=(await call(seller,'offer',{...spec,kind:'match_pack',title:'One match'})).id;
const match=await request(buyer,slots[2],pack), ordinary=await request(buyer);
admin('pro-reject',seller.name);
assert.equal(held(match.id),'');
await refused([match]);
await accept(ordinary.id);
assert.equal((await order(buyer,ordinary.id)).status,'accepted');

const unlisted=await pair(buyer,slots[2]);
admin('reject',seller.name);
assert.equal(held(unlisted[0].id),'');
admin('approve',seller.name);
await refused(unlisted);
assert.deepEqual(await agreed(),before);

// Suspension cancels pending requests in both roles.
const staff=await account('EligM');
admin('staff-add',staff.name);
const suspend=who=>call(staff,'staff_suspend',{username:who.name,reason:'Eligibility check'});
const absent=await pair(player,slots[2]);
await suspend(player);
await refused(absent,seller);

const orphaned=await pair(buyer,slots[2]);
await suspend(seller);
for (const r of orphaned) await closed(r,buyer,[401,403]);
console.log('Passed blocks, waitlists, held quotes, missing holds, Pro revocation, listing changes, suspension and single revisions.');
