// Run through scripts/check-market.ps1 -Test account-delete on its own disposable database.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';

const url=new URL(process.env.DATABASE_URL);
assert.match(url.pathname,/^\/aegis_check_[a-f0-9]{32}$/);
const base='http://127.0.0.1:4198';
const admin=(...args)=>{
  const out=execFileSync(process.env.AEGIS_TEST_BIN ?? 'target/debug/aegis.exe',args,{stdio:'pipe',encoding:'utf8'});
  const start=out.search(/^[[{]/m);
  return start<0?out:JSON.parse(out.slice(start));
};
// PGPASSWORD comes from the wrapper. Keep the credential out of argv.
// With least-privilege roles DATABASE_URL is the operator; AEGIS_TEST_SQL_USER can edit rows.
const psql=sql=>execFileSync(process.env.ProgramFiles+'\\PostgreSQL\\18\\bin\\psql.exe',
  ['-h',url.hostname,'-p',url.port,'-U',process.env.AEGIS_TEST_SQL_USER||decodeURIComponent(url.username),'-d',url.pathname.slice(1),
   '-v','ON_ERROR_STOP=1','-tAc',sql],{stdio:'pipe',encoding:'utf8'}).trim();

function client() {
  let cookie='';
  const api=async(action,params={})=>{
    const res=await fetch(base+'/api/market',{method:'POST',
      headers:{'content-type':'application/json',...(cookie&&{cookie})},
      body:JSON.stringify({action,...params})});
    const set=res.headers.get('set-cookie');
    if (set) cookie=set.split(';')[0];
    return {status:res.status,body:await res.json()};
  };
  return api;
}
async function account(name) {
  const api=client(), password=randomUUID();
  const r=await api('register',{username:name,password,birthDate:'1995-05-05',acceptTerms:true});
  assert.equal(r.status,200,JSON.stringify(r.body));
  return {api,name,password};
}

const coach=await account('DelCoach');
const player=await account('DelPlayer');
const hour=Math.ceil(Date.now()/3600000)*3600;
const [future,later]=[hour+86400,hour+90000];
assert.equal((await coach.api('apply',{game:'Practice',language:'English',specialty:'Aim',bio:'Drills',
  achievement:'Club finalist',evidence:'Private proof',solo:500,team:0,slots:[future,later]})).status,200);

const coachId=(await player.api('browse')).body.coaches.find(c=>c.tag===coach.name).id;

// One future session, and one moved into the past so it can be reviewed.
const ids=[];
for (const slot of [future,later]) {
  assert.equal((await player.api('request',{coachId,kind:'solo',slot})).status,200);
  const {id}=(await coach.api('mine')).body.requests.find(r=>r.slot===slot);
  assert.equal((await coach.api('respond',{id,status:'accepted'})).status,200);
  ids.push(id);
}
const [open,past]=ids;
assert.equal((await player.api('post',{id:open,text:'player secret'})).status,200);
assert.equal((await coach.api('post',{id:open,text:'coach reply'})).status,200);
psql(`UPDATE coach_requests SET slot=${hour-7200*3} WHERE id='${past}'`);
for (const api of [coach.api,player.api]) assert.equal((await api('unit',{id:past,op:'done'})).status,200);
assert.equal((await player.api('mine')).body.requests.find(r=>r.id===past).canReview,true);
assert.equal((await player.api('review',{id:past,rating:4,text:'Helpful drills'})).status,200);
assert.equal((await player.api('review',{id:past,rating:5})).status,409);
assert.equal((await coach.api('review',{id:past,rating:5,text:'Prepared'})).status,200);
assert.equal((await player.api('report',{requestId:open,reason:'other',note:'private note'})).status,200);

// Export holds the user's own records only.
const mine=(await player.api('export')).body;
assert.equal(mine.account.username,player.name);
assert.equal(mine.coach,null);
assert.equal(mine.requests.length,2);
assert.deepEqual(mine.messages.map(m=>m.body),['player secret']);
assert.equal(mine.reviews.find(r=>r.written).text,'Helpful drills');
assert.equal(mine.reviews.find(r=>!r.written).text,'Prepared');
assert.equal(mine.reports[0].note,'private note');
assert.ok(!JSON.stringify(mine).includes('Private proof'),'export leaked coach evidence');
assert.equal((await coach.api('export')).body.coach.evidence,'Private proof');
assert.equal((await client()('export')).status,401);

// Deletion needs the right password and runs once.
assert.equal((await player.api('delete_account',{password:'wrong-password-1'})).status,403);
const gone=await player.api('delete_account',{password:player.password});
assert.equal(gone.status,200,JSON.stringify(gone.body));
assert.equal((await player.api('me')).body,null);
assert.notEqual((await client()('login',{username:player.name,password:player.password})).status,200);
assert.equal((await client()('register',{username:'delplayer',password:randomUUID(),birthDate:'1995-05-05',acceptTerms:true})).status,409);

// The coach keeps readable, neutral history. The open slot is bookable again.
const reqs=(await coach.api('mine')).body.requests;
assert.equal(reqs.find(r=>r.id===open).status,'cancelled');
assert.equal(reqs.find(r=>r.id===past).status,'completed');
assert.equal(reqs.find(r=>r.id===past).myReview.text,'');
assert.equal(reqs.find(r=>r.id===past).myReview.rating,5);
assert.ok(reqs.every(r=>r.player==='Deleted account'));
const chat=(await coach.api('messages',{id:open}));
assert.equal(chat.status,200,JSON.stringify(chat.body));
const texts=chat.body.messages.map(m=>m.text).sort();
assert.deepEqual(texts,['[Message removed]','coach reply']);
assert.equal((await coach.api('post',{id:open,text:'still there?'})).status,403);
const listing=(await client()('browse')).body.coaches.find(c=>c.id===coachId);
assert.ok(listing.slots.includes(future),'cancelled slot not released');
assert.equal(listing.rating,'4.0');
const detail=(await client()('detail',{coachId})).body;
assert.deepEqual(detail.reviews,[{tag:'Deleted account',rating:4,text:''}]);
const reports=admin('reports').filter(r=>r.request_id===open);
assert.equal(reports.length,1);
assert.equal(reports[0].note,null);
assert.equal(reports[0].reporterName,'Deleted account');
assert.equal(psql(`SELECT count(*) FROM account_users WHERE username_key='delplayer'`),'0');
assert.equal(psql(`SELECT count(*) FROM account_sessions s JOIN account_users u ON u.id=s.account_id WHERE u.username='Deleted account'`),'0');

assert.equal((await coach.api('export')).body.offers.length,1);
// A coach with reviews can close too. The listing and its reviews go.
assert.equal((await coach.api('delete_account',{password:coach.password})).status,200);
assert.ok(!(await client()('browse')).body.coaches.some(c=>c.id===coachId));
assert.equal(psql(`SELECT count(*) FROM offers WHERE seller='${coachId}'`),'0');
assert.equal(psql(`SELECT count(*) FROM reviews WHERE request_id='${past}'`),'0');
assert.equal(psql(`SELECT count(*) FROM coach_profiles WHERE account_id='${coachId}'`),'0');
assert.equal(psql(`SELECT count(*) FROM account_users WHERE username_key IN ('delcoach','delplayer')`),'0');
assert.equal(psql(`SELECT count(*) FROM coach_requests r JOIN account_users c ON c.id=r.coach_id JOIN account_users p ON p.id=r.player_id WHERE r.id IN ('${open}','${past}') AND c.username='Deleted account' AND p.username='Deleted account' AND c.id<>p.id`),'2');
console.log('Passed export isolation, password check, cancellation, slot release, anonymised chat, reviews and reports, tag hold, coach closure.');
