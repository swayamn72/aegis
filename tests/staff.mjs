// Only run through check-market on a disposable fixture.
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
  return async (action,params={},expected=200,headers={})=>{
    const res=await fetch(base+'/api/market',{method:'POST',
      headers:{'content-type':'application/json',...(cookie&&{cookie}),...headers},
      body:JSON.stringify({action,...params})});
    const set=res.headers.get('set-cookie');
    if (set) cookie=set.split(';')[0];
    const data=await res.json();
    assert.equal(res.status,expected,action+' '+(data?.error||''));
    return data;
  };
}

const run=randomUUID().slice(0,8);
async function account(prefix) {
  const api=client(),username=prefix+'_'+run,password=randomUUID();
  const {recoveryCodes}=await api('register',{username,password,birthDate:'1995-05-05',acceptTerms:true});
  return {api,username,login:{username,password},code:recoveryCodes[0]};
}

const owner=await account('Mod'), helper=await account('Peer');
const seller=await account('Seller'), player=await account('Player');
const {username}=seller;
const staff=owner.api;
const native={'x-aegis-client':'native'};
const phone=await client()('login',owner.login,200,native);
const mobile=await client()('login',seller.login,200,native);
const hour=Math.ceil(Date.now()/3600000)*3600;
const slots=[hour+3600,hour+7200,hour+10800];
const profile={game:'Arena',language:run,specialty:'Aim',bio:'Practice',achievement:'Finalist',slots};
const offer={game:'moba',kind:'session',format:'solo',title:'Solo practice',units:1,price:300};
await seller.api('apply',profile);
const coachId=(await seller.api('mine')).application.id;
const offerId=(await seller.api('offer',offer)).id;
const proof='private <proof> '+run;
await seller.api('pro_apply',{proof});
const visible=async()=> (await player.api('browse',{language:run})).coaches.find(c=>c.id===coachId);
assert.ok(await visible());
const book=slot=>player.api('request',{coachId,offerId,slot});
const accepted=(await book(slots[0])).id, pending=(await book(slots[1])).id;
await seller.api('respond',{id:accepted,status:'accepted'});
await player.api('report',{requestId:accepted,reason:'other',note:run});
const report={id:Number(psql("SELECT id FROM reports WHERE request_id='"+accepted+"' AND status='open' LIMIT 1"))};
assert.ok(report.id);

const approve={username,decision:'approve',note:run};
const suspend={username,reason:'Abuse '+run};
assert.ok(!(await player.api('me')).staff);
for (const [op,args] of Object.entries({
  overview:{},pros:{},pro_review:approve,accounts:{query:username},account:{username},
  verify:{username,verified:true},listing:{username,hidden:true},reports:{},
  resolve:{id:report.id,outcome:'dismissed'},suspend,unsuspend:{username},log:{},
  payments:{},payment:{},dispute_chat:{},
})) await player.api('staff_'+op,args,403);
await client()('staff_overview',{},403);
assert.equal(psql("SELECT count(*) FROM staff_actions WHERE target_name='"+username+"'"),'0');

admin('staff-add',owner.username);
admin('staff-add',helper.username);
assert.equal((await staff('me')).staff,true);
assert.ok(admin('staff').some(x=>x.username===owner.username));
await client()('staff_overview',{},403,{...native,authorization:'Bearer '+phone.token});
await staff('staff_verify',{username,verified:true},403,{origin:'https://foreign.invalid'});
const totals=await staff('staff_overview',{},200,{origin:base});
assert.ok(totals.pendingPros>=1 && totals.openReports>=1 && totals.sellers>=1 && totals.newPlayers>=4);
for (const who of [owner,helper]) await staff('staff_suspend',{...suspend,username:who.username},403);
admin('staff-remove',helper.username);
await helper.api('staff_log',{},403);
admin('staff-add',helper.username);

async function pages(op,field,size,api=staff) {
  const rows=[];
  let cursor;
  do {
    const data=await api(op,{[op==='staff_pros'?'after':'before']:cursor});
    assert.ok(data[field].length<=size);
    if (data.next) assert.equal(data[field].length,size);
    rows.push(...data[field]);
    cursor=data.next;
    assert.ok(rows.length<10000,'cursor did not finish');
  } while (cursor);
  assert.equal(new Set(rows.map(r=>r.id)).size,rows.length);
  return rows;
}
const log=async(api=staff)=>(await pages('staff_log','actions',50,api))
  .filter(x=>x.target_name?.endsWith('_'+run));
const app=(await pages('staff_pros','pros',25)).find(x=>x.username===username);
assert.equal(app.proof,proof);
await staff('staff_pro_review',approve);
await staff('staff_pro_review',approve,404);
assert.equal((await log()).filter(x=>x.action==='pro-approve').length,1);
assert.equal((await visible()).pro,true);
const pack=await seller.api('offer',{...offer,kind:'match_pack'});
await staff('staff_pro_review',{username,decision:'reject',note:'Review '+run});
assert.equal((await seller.api('mine')).offers.find(x=>x.id===pack.id).active,false);
for (const verified of [true,false]) {
  await staff('staff_verify',{username,verified,note:'Badge review '+run});
  assert.equal((await visible()).verified,verified);
}
assert.equal(psql("SELECT count(*) FROM verification_log WHERE account_id='"+coachId+"'"),'2');
for (const hidden of [true,false]) {
  await staff('staff_listing',{username,hidden,note:'Listing review '+run});
  assert.equal(Boolean(await visible()),!hidden);
}

// Seed tied timestamps without consuming the shared HTTP write budget.
psql(`WITH extra AS (
  INSERT INTO coach_requests(id,coach_id,player_id,kind,price,status,created)
    SELECT gen_random_uuid()::text,'${coachId}',u.id,'solo',300,'declined',${hour}
    FROM account_users u CROSS JOIN generate_series(1,26) WHERE u.username='${player.username}'
    RETURNING id,player_id,coach_id)
  INSERT INTO reports(reporter,target,request_id,reason,note,created)
    SELECT player_id,coach_id,id,'other','${run}',${hour} FROM extra`);
const reports=async()=>(await pages('staff_reports','reports',25)).filter(r=>r.targetName===username);
const rows=await reports();
assert.equal(rows.length,27);
const context=rows.find(r=>r.id===report.id);
assert.equal(context.reporterName,player.username);
assert.deepEqual(context.order,{title:offer.title,price:300,slot:slots[0],status:'accepted',kind:'session',format:'solo'});
await staff('staff_resolve',{id:report.id},400);
await staff('staff_resolve',{id:report.id,outcome:'dismissed',note:'Closed '+run});
assert.ok(!(await reports()).some(r=>r.id===report.id));
const detail=await staff('staff_account',{username});
assert.equal(detail.reports.length,20);
assert.equal(detail.openReports,26);
assert.ok(detail.history.some(r=>r.detail==='Report #'+report.id+' dismissed · Closed '+run));
assert.equal(detail.upheldNoShows,0);
assert.equal(detail.upheldReports,0);
assert.equal((await staff('staff_accounts',{query:username.toUpperCase()})).accounts[0].username,username);

const card={game:'moba',role:'flex',rankBand:'mid',times:5,vibe:'focused',voice:true,mascot:'blue',visible:true};
for (const who of [seller,player,helper]) await who.api('team_card_save',card);
const post={kind:'need_player',game:card.game,roles:['flex'],rankBand:'mid',times:5};
await seller.api('team_post_create',post);
const invite=await helper.api('team_invite',{recipient:username});
await seller.api('team_respond',{id:invite.id,status:'accepted'});
async function discoverable(expected) {
  const tagged=x=>x.tag===username;
  assert.equal((await player.api('team_matches')).matches.some(tagged),expected);
  assert.equal((await player.api('team_posts',post)).posts.some(tagged),expected);
  await player.api('team_profile',{tag:username},expected?200:404);
  await player.api('detail',{coachId},expected?200:404);
  assert.equal(Boolean(await visible()),expected);
}
await discoverable(true);
await player.api('apply',profile);
const reverse=await seller.api('request',{coachId:(await player.api('mine')).application.id,
  offerId:(await player.api('offer',offer)).id,slot:slots[2]});
await staff('staff_suspend',suspend);
await seller.api('mine',{},401);
await client()('mine',{},401,{...native,authorization:'Bearer '+mobile.token});
const message='This account is suspended. Contact support.';
assert.equal((await seller.api('login',seller.login,403)).error,message);
assert.equal((await seller.api('recover',{username,code:seller.code,newPassword:randomUUID()},403)).error,message);
assert.equal((await client()('refresh',{refreshToken:mobile.refreshToken},403,native)).error,message);
assert.ok((await staff('staff_account',{username})).suspended);
assert.equal(psql("SELECT count(*) FROM account_refresh_tokens WHERE account_id='"+coachId+"'"),'0');
assert.equal(psql("SELECT count(*) FROM account_sessions WHERE account_id='"+coachId+"'"),'0');
await discoverable(false);
await player.api('request',{coachId,offerId,slot:slots[1]},404);
await player.api('post',{id:accepted,text:'Hello'},403);
await helper.api('team_post',{id:invite.id,text:'Hello'},403);
await player.api('team_invite',{recipient:username},403);
const orders=(await player.api('mine')).requests;
for (const id of [pending,reverse.id]) assert.equal(orders.find(r=>r.id===id).status,'cancelled');
assert.equal(orders.find(r=>r.id===accepted).status,'accepted');
assert.equal(psql("SELECT count(*) FROM reserved_slots WHERE request_id IN ('"+pending+"','"+reverse.id+"')"),'0');
assert.equal(psql("SELECT count(*) FROM offers WHERE seller='"+coachId+"' AND active"),'0');
await staff('staff_unsuspend',{username},400);
await staff('staff_unsuspend',{username,note:'Appeal reviewed '+run});
await seller.api('login',seller.login);
await client()('refresh',{refreshToken:mobile.refreshToken},401,native);
assert.equal((await staff('staff_account',{username})).reason,null);
assert.ok((await seller.api('mine')).offers.every(f=>!f.active));
await seller.api('offer_pause',{id:offerId,active:true});
await discoverable(true);

// Exercise the log cursor across an entire page of equal timestamps.
psql(`INSERT INTO staff_actions(staff_name,action,detail,at)
  SELECT 'cli','game-show','${run}',${hour} FROM generate_series(1,51)`);
assert.equal((await pages('staff_log','actions',50)).filter(x=>x.detail===run && x.action==='game-show').length,51);
const history=await log();
assert.equal(history.find(x=>x.action==='unsuspend').detail,'Appeal reviewed '+run);
assert.equal(history.find(x=>x.action==='suspend').detail,suspend.reason);
assert.equal(history.find(x=>x.action==='unverify').detail,'Badge review '+run);
assert.equal(history.find(x=>x.action==='approve').detail,'Listing review '+run);
for (const action of ['staff-add','staff-remove']) assert.ok(history.some(x=>x.action===action && x.staff_name==='cli'));
for (const action of ['pro-approve','pro-reject','verify','unverify','reject','approve','resolve','suspend','unsuspend']) {
  assert.ok(history.some(x=>x.action===action && x.staff_name===owner.username && x.target_name===username),action);
}
await staff('staff_suspend',suspend);
// Suspension destroys all sessions. Supply a fixture-only session inside the
// closing transaction to exercise the function without weakening HTTP auth.
assert.equal(psql(`BEGIN;
  INSERT INTO account_sessions(token_hash,account_id,expires_at)
    VALUES(sha256('${run}'::bytea),'${coachId}',${hour}+3600);
  SELECT close_market_account(id,sha256('${run}'::bytea),password_hash)
    FROM account_users WHERE id='${coachId}';
  COMMIT;`).split(/\s+/).includes('t'),true);
await staff('delete_account',owner.login);
const retained=await log(helper.api);
const actions=retained.filter(x=>x.staff_name===owner.username && x.target_name===username);
assert.equal(actions.length,10);
assert.ok(actions.every(x=>x.staff_id===null && x.target_id===null));
assert.ok(!admin('staff').some(x=>x.username===owner.username));
admin('staff-remove',helper.username);
console.log('Passed staff permissions, moderation, reports, suspension, audit and closure.');
