// Run through check-market -Test reliability on a disposable free-beta database.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';

const db=new URL(process.env.DATABASE_URL);
assert.equal(db.hostname,'127.0.0.1');
assert.match(db.pathname,/^\/aegis_check_[a-f0-9]{32}$/);
assert.equal(process.env.AEGIS_PORT,'4198');
assert.ok(!process.env.AEGIS_PAYMENTS && process.env.AEGIS_TEST_BIN);
// Reads fixture IDs and report state, and ages a resolved report. PGPASSWORD comes from the wrapper.
const psql=sql=>execFileSync(process.env.ProgramFiles+'\\PostgreSQL\\18\\bin\\psql.exe',
  ['-h',db.hostname,'-p',db.port,'-U',process.env.AEGIS_TEST_SQL_USER||decodeURIComponent(db.username),
   '-d',db.pathname.slice(1),'-v','ON_ERROR_STOP=1','-qtAc',sql],{stdio:'pipe',encoding:'utf8'}).trim();

const run=randomUUID().slice(0,8);
function client() {
  let cookie='';
  return async (action,input={},status=200)=>{
    const res=await fetch('http://127.0.0.1:4198/api/market',{method:'POST',
      headers:{'content-type':'application/json',...(cookie&&{cookie})},
      body:JSON.stringify({action,...input})});
    if (res.headers.has('set-cookie')) cookie=res.headers.get('set-cookie').split(';')[0];
    const data=await res.json();
    assert.equal(res.status,status,action+' '+(data.error||''));
    return data;
  };
}
async function account(prefix) {
  const api=client(),username=prefix+'_'+run;
  await api('register',{username,password:randomUUID(),birthDate:'1995-05-05',acceptTerms:true});
  return {api,username};
}
const start=Math.ceil(Date.now()/3600000)*3600+86400;
async function seller(prefix,...slots) {
  const who=await account(prefix);
  await who.api('apply',{game:'VALORANT',language:run,specialty:'Aim',bio:'Practice',
    achievement:'Finalist',slots});
  who.id=(await who.api('mine')).application.id;
  who.slots=slots;
  who.offerId=(await who.api('offer',{game:'valorant',kind:'session',format:'solo',
    title:'Practice',price:300,units:1})).id;
  return who;
}
async function book(coach,player,slot=coach.slots[0]) {
  const {id}=await player.api('request',{coachId:coach.id,offerId:coach.offerId,slot});
  await coach.api('respond',{id,status:'accepted'});
  return id;
}

// Both accounts sell and buy, so each is the seller in one order and the buyer in the other.
const a=await seller('SellerA',start,start+6*3600), b=await seller('SellerB',start+3*3600);
const staff=await account('Reviewer'), guest=client();
execFileSync(process.env.AEGIS_TEST_BIN,['staff-add',staff.username],{windowsHide:true,stdio:'ignore'});
const soldByA=await book(a,b), soldByB=await book(b,a);

// Returns the report ID after checking which participant is on each side.
// Session chat files a general report with only the order ID, so the server picks the target.
async function file(from,to,requestId,reason='no_show',chat=false) {
  const note='Filed for review',problem=!!requestId&&!chat;
  if (problem) await from.api('problem',{requestId,reason,note});
  else assert.equal((await from.api('report',
    {...(chat?{requestId}:{targetId:to.id}),reason,note})).duplicate,false);
  const open=(await staff.api('staff_reports')).reports;
  assert.equal(open.length,1);
  const [r]=open;
  assert.deepEqual([r.reporter,r.target,r.request_id,r.reason,r.problem],
    [from.id,to.id,requestId??null,reason,problem]);
  return r.id;
}
const resolve=(id,outcome)=>staff.api('staff_resolve',{id,outcome,note:'Checked the evidence'});

// Collect the change after every step, so one run shows each wrongly counted case.
const actual={}, expected={};
let last=[0,0];
async function check(step,...change) {
  const listed=await guest('browse',{language:run}), {coaches}=listed;
  const hidden=(data,name)=>assert.ok(!JSON.stringify(data).includes('independently_reviewed'),
    step+': '+name+' exposes the review flag');
  hidden(listed,'browse');
  const counts=[];
  for (const who of [a,b]) {
    const profile=await guest('detail',{coachId:who.id}), {noShows}=profile;
    hidden(profile,'detail');
    assert.equal(coaches.find(c=>c.id===who.id).noShows,noShows,step+': browse and detail differ');
    counts.push(noShows);
  }
  actual[step]=counts.map((n,i)=>n-last[i]);
  expected[step]=change;
  last=counts;
}

await check('no reports',0,0);
// A report cannot join an order to someone outside its pair.
await staff.api('problem',{requestId:soldByA,reason:'no_show'},403);
await staff.api('report',{requestId:soldByA,targetId:a.id,reason:'no_show'},403);
const staffId=psql(`SELECT id FROM account_users WHERE username='${staff.username}'`);
await b.api('report',{requestId:soldByA,targetId:staffId,reason:'no_show'},403);

await resolve(await file(b,a),'upheld');
await check('general report without an order',0,0);
const pending=await file(b,a,soldByA);
await check('open',0,0);
await resolve(pending,'dismissed');
await check('dismissed',0,0);
await resolve(await file(b,a,soldByA,'other'),'upheld');
await check('other reason',0,0);
await resolve(await file(b,a,soldByB),'upheld');
await check('A missed as buyer',0,0);
await resolve(await file(a,b,soldByA),'upheld');
await check('B missed as buyer',0,0);
const counted=await file(b,a,soldByA);
await resolve(counted,'upheld');
await check('A missed as seller',1,0);
await resolve(await file(a,b,soldByB),'upheld');
await check('B missed as seller',0,1);
// A second upheld report on the same order must not add another public no-show.
const chat=await file(b,a,soldByA,'no_show',true);
await resolve(chat,'upheld');
await check('same order, also reported from session chat',0,0);
const second=await book(a,b,a.slots[1]);
await resolve(await file(b,a,second,'no_show',true),'upheld');
await check('second order, reported only from session chat',1,0);

// An operator command closes the report but names no reviewer, so it stays out of public counts.
const operator=await file(b,a,soldByA);
assert.ok(Number.isSafeInteger(operator));
execFileSync(process.env.AEGIS_TEST_BIN,['resolve',String(operator),'upheld'],{windowsHide:true,stdio:'ignore'});
assert.equal(psql(`SELECT status,outcome FROM reports WHERE id=${operator}`),'resolved|upheld');
const [audit]=(await staff.api('staff_log')).actions;
assert.deepEqual([audit.staff_id,audit.staff_name,audit.detail],[null,'cli',`Report #${operator} upheld`]);
await check('A missed as seller, upheld by an operator',0,0);

// The window starts at the decision, even when the report was filed much earlier.
assert.ok(Number.isSafeInteger(counted) && Number.isSafeInteger(chat));
const age=(id,seconds)=>assert.equal(psql(`WITH t AS (SELECT floor(extract(epoch FROM now()))::bigint-${seconds} AS at)
  UPDATE reports SET created=t.at-30*86400,resolved_at=t.at FROM t WHERE id=${id} RETURNING id`),String(id));
const inside=180*86400-60, past=180*86400+60;
age(counted,inside);
age(chat,inside);
await check('both reports just inside 180 days',0,0);
age(counted,past);
await check('problem just past 180 days, chat report still inside',0,0);
age(chat,past);
await check('both reports just past 180 days',-1,0);

assert.deepEqual(actual,expected);
// Staff still see every upheld report against A: one general, one as buyer,
// three on the first sale and one on the second.
assert.equal((await staff.api('staff_account',{username:a.username})).upheldNoShows,6);
console.log('Passed seller-only no-shows for browse and detail, one per order, order roles, outcomes, reasons, chat reports, operator decisions, expiry and staff history.');
