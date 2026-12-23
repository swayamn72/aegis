// Run through scripts/check-market.ps1 -Test purge on its own disposable database.
// Builds real history through the API, ages it with SQL, then checks aegis purge.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';

const url=new URL(process.env.DATABASE_URL);
assert.match(url.pathname,/^\/aegis_check_[a-f0-9]{32}$/);
const base='http://127.0.0.1:4198';
const cli=(...args)=>{
  // With least-privilege roles, purge runs as aegis_retention and the rest as aegis_operator.
  const env=args[0]==='purge'&&process.env.AEGIS_TEST_PURGE_URL?
    {...process.env,DATABASE_URL:process.env.AEGIS_TEST_PURGE_URL}:process.env;
  const out=execFileSync(process.env.AEGIS_TEST_BIN ?? 'target/debug/aegis.exe',args,{stdio:'pipe',encoding:'utf8',env});
  const start=out.search(/^[[{]/m);
  return start<0?out:JSON.parse(out.slice(start));
};
const psql=sql=>execFileSync(process.env.ProgramFiles+'\\PostgreSQL\\18\\bin\\psql.exe',
  ['-h',url.hostname,'-p',url.port,'-U',process.env.AEGIS_TEST_SQL_USER||decodeURIComponent(url.username),
   '-d',url.pathname.slice(1),'-v','ON_ERROR_STOP=1','-tAc',sql],{stdio:'pipe',encoding:'utf8'}).trim();
const count=sql=>Number(psql('SELECT count(*) '+sql));

function client() {
  let cookie='';
  return async(action,params={})=>{
    const res=await fetch(base+'/api/market',{method:'POST',
      headers:{'content-type':'application/json',...(cookie&&{cookie})},
      body:JSON.stringify({action,...params})});
    const set=res.headers.get('set-cookie');
    if (set) cookie=set.split(';')[0];
    return {status:res.status,body:await res.json()};
  };
}
async function account(name) {
  const api=client();
  assert.equal((await api('register',{username:name,password:randomUUID(),birthDate:'1995-05-05',acceptTerms:true})).status,200);
  return api;
}
const app={game:'Practice',language:'English',specialty:'Aim',bio:'Drills',achievement:'Club finalist',
  evidence:'Proof',solo:300,team:0};

const coach=await account('PurgeCoach');
const plain=await account('PurgePlain');
const reporter=await account('PurgeReport');
const reviewer=await account('PurgeReview');
const rejected=await account('PurgeReject');
const hour=Math.ceil(Date.now()/3600000)*3600;
const slots=[hour+86400,hour+90000,hour+93600];
assert.equal((await coach('apply',{...app,slots})).status,200);
const paused=await coach('offer',{title:'Old plan',game:'other',kind:'weekly_plan',format:'solo',price:200,units:2,active:false});
assert.equal(paused.status,200);
cli('verify','PurgeCoach');
assert.equal((await rejected('apply',{...app,slots:[hour+86400]})).status,200);
cli('reject','PurgeReject');
// Retention removes a hidden profile, but saving a new one keeps it hidden.
psql(`DELETE FROM coach_profiles WHERE username='PurgeReject'`);
assert.equal((await rejected('apply',{...app,slots:[hour+86400]})).body.status,'rejected');
const coachId=(await plain('browse')).body.coaches.find(c=>c.tag==='PurgeCoach').id;

const ids={};
for (const [name,api,slot] of [['plain',plain,slots[0]],['report',reporter,slots[1]],['review',reviewer,slots[2]]]) {
  assert.equal((await api('request',{coachId,kind:'solo',slot})).status,200);
  const {id}=(await coach('mine')).body.requests.find(r=>r.slot===slot);
  assert.equal((await coach('respond',{id,status:'accepted'})).status,200);
  assert.equal((await api('post',{id,text:'hello '+name})).status,200);
  assert.equal((await coach('post',{id,text:'reply '+name})).status,200);
  ids[name]=id;
}
assert.equal((await reporter('report',{requestId:ids.report,reason:'other'})).status,200);
// Review needs a finished session: move it two hours back first.
psql(`UPDATE coach_requests SET slot=${hour-7200} WHERE id='${ids.review}'`);
for (const api of [coach,reviewer]) assert.equal((await api('unit',{id:ids.review,op:'done'})).status,200);
assert.equal((await reviewer('review',{id:ids.review,rating:5,text:'Great'})).status,200);
// A seller-only legacy review also keeps the order through cleanup.
const legacy=randomUUID();
psql(`INSERT INTO coach_requests(id,coach_id,player_id,slot,kind,price,status,created)
  SELECT '${legacy}',coach_id,player_id,slot-3600,kind,price,'accepted',created
  FROM coach_requests WHERE id='${ids.review}'`);
assert.equal((await coach('review',{id:legacy,rating:4})).status,200);

const card={game:'moba',role:'flex',rankBand:'mid',times:5,vibe:'focused',voice:true,mascot:'blue',visible:true};
assert.equal((await plain('team_card_save',card)).status,200);
const post={kind:'need_player',game:card.game,roles:['flex'],rankBand:'mid',times:5};
const expired=await plain('team_post_create',post);
assert.equal(expired.status,200);
assert.equal((await plain('team_post_create',post)).status,200);

// Fresh data: nothing to purge yet.
const fresh=cli('purge','--dry-run');
for (const key of ['coach_requests','session_messages','coach_profiles','verification_log','staff_actions','suspended_refresh','team_posts','expired_orders','offers'])
  assert.equal(fresh[key],0,key+' purged too early');

// Age everything past its retention window.
const old=(Math.floor(Date.now()/3600000)-100*24)*3600;
psql(`UPDATE team_posts SET created=${old}-1209600, expires=${old} WHERE id='${expired.body.id}'`);
psql(`UPDATE offers SET updated=${old} WHERE id='${paused.body.id}'`);
psql(`UPDATE coach_requests SET slot=${old},expires=${old},completed_at=least(completed_at,${old})
  WHERE id IN ('${ids.plain}','${ids.report}','${ids.review}')`);
psql(`UPDATE coach_requests SET slot=${old} WHERE id='${legacy}'`);
psql(`UPDATE coach_profiles SET updated=${old} WHERE status='rejected'`);
psql(`UPDATE verification_log SET changed_at=now()-interval '13 months'`);
psql(`INSERT INTO suspended_refresh(fingerprint,account_id,expires)
      SELECT sha256('expired'::bytea),id,${old} FROM account_users WHERE username='PurgeReject'`);
psql(`UPDATE staff_actions SET at=extract(epoch FROM now()-interval '25 months')::bigint
      WHERE target_name='PurgeReject' AND action='reject'`);
psql(`UPDATE staff_actions SET at=extract(epoch FROM now()-interval '23 months')::bigint
      WHERE target_name='PurgeCoach' AND action='verify'`);
psql(`UPDATE account_sessions SET expires_at=${old} WHERE account_id=(SELECT id FROM account_users WHERE username='PurgePlain')`);

const preview=cli('purge','--dry-run');
assert.equal(preview.review_orders,2);
assert.equal(count(`FROM player_reviews WHERE revealed_at IS NOT NULL AND request_id IN ('${ids.plain}','${ids.report}','${ids.review}','${legacy}')`),0);
const before=count('FROM coach_requests');
const done=cli('purge');
console.log('dry run',JSON.stringify(preview));
console.log('purged ',JSON.stringify(done));
for (const key of Object.keys(done)) assert.equal(done[key],preview[key],'dry run differs for '+key);
assert.equal(done.suspended_refresh,1);
assert.equal(done.staff_actions,1);
assert.equal(count("FROM staff_actions WHERE target_name='PurgeCoach' AND action='verify'"),1);
assert.equal(count("FROM staff_actions WHERE target_name='PurgeReject' AND action='reject'"),0);
assert.equal(done.team_posts,1);
assert.equal(done.offers,1);
assert.equal(done.expired_orders,2);
assert.equal(count(`FROM offers WHERE id='${paused.body.id}'`),0);
assert.equal(count('FROM team_posts'),1);

// Plain request goes with its chat and holds. Reported one stays whole. Reviewed one keeps its row.
assert.equal(count(`FROM coach_requests WHERE id='${ids.plain}'`),0);
assert.equal(count(`FROM session_messages WHERE room='${ids.plain}'`),0);
assert.equal(count(`FROM reserved_slots WHERE request_id='${ids.plain}'`),0);
assert.equal(count(`FROM coach_requests WHERE id='${ids.report}'`),1);
assert.equal(count(`FROM session_messages WHERE room='${ids.report}'`),2);
assert.equal(count(`FROM coach_requests WHERE id='${ids.review}'`),1);
assert.equal(count(`FROM session_messages WHERE room='${ids.review}'`),0);
assert.equal(count('FROM reviews WHERE revealed_at IS NOT NULL'),1);
assert.equal(count(`FROM player_reviews WHERE revealed_at IS NOT NULL AND request_id IN ('${ids.plain}','${ids.report}','${ids.review}','${legacy}')`),1);
assert.equal(count(`FROM coach_requests WHERE id='${legacy}'`),1);
assert.equal(count("FROM account_users WHERE username='PurgeReview' AND player_review_count=1 AND player_rating_sum=4"),1);
assert.equal(before-count('FROM coach_requests'),done.coach_requests);
assert.equal(count(`FROM coach_profiles WHERE username='PurgeReject'`),0);
assert.equal(count(`FROM coach_profiles WHERE username='PurgeCoach'`),1);
assert.equal(count('FROM verification_log'),0);
assert.equal(count(`FROM account_sessions s JOIN account_users u ON u.id=s.account_id WHERE u.username='PurgePlain'`),0);
const listing=(await client()('browse')).body.coaches.find(c=>c.id===coachId);
assert.equal(listing?.rating ?? (await client()('detail',{coachId})).body.rating,'5.0');

// A second run has nothing left.
const again=cli('purge');
assert.ok(Object.values(again).every(n=>n===0),'second purge not empty: '+JSON.stringify(again));

// Resolving the report and ageing it releases the reported request too.
const [rep]=cli('reports');
assert.equal(cli('resolve',String(rep.id)).outcome,'dismissed');
psql(`UPDATE reports SET resolved_at=${old}`);
const last=cli('purge');
assert.equal(last.reports,1);
assert.equal(last.coach_requests,1);
assert.equal(count(`FROM coach_requests WHERE id='${ids.report}'`),0);
// Unreviewed orders eventually disappear. Reapplying must still restore their units.
const archived=randomUUID();
psql(`INSERT INTO coach_requests(id,coach_id,player_id,slot,kind,price,status,created,completed_at,units_done)
  SELECT '${archived}',coach_id,player_id,${old},kind,price,'completed',${old},${old},1
  FROM coach_requests WHERE id='${ids.review}'`);
cli('reject','PurgeCoach');
psql(`UPDATE coach_profiles SET updated=${old} WHERE account_id='${coachId}'`);
assert.equal(cli('purge').coach_requests,1);
assert.equal((await coach('apply',{...app,slots})).body.status,'rejected');
cli('approve','PurgeCoach');
const restored=(await client()('detail',{coachId})).body;
assert.equal(restored.reviewCount,1);
assert.equal(restored.unitsCompleted,2);

// Every upheld no-show outlives the normal 90-day report cutoff, public or not.
const noShows=async()=>(await client()('detail',{coachId})).body.noShows;
const openNoShow=()=>cli('reports').find(r=>r.target===coachId&&r.reason==='no_show').id;
// CLI decisions have no attributable reviewer, so they stay private with or without a booking.
const hidden=[];
for (const [api,on] of [[reporter,{targetId:coachId}],[reviewer,{requestId:ids.review}]]) {
  assert.equal((await api('report',{...on,reason:'no_show'})).status,200);
  const id=openNoShow();
  assert.equal(cli('resolve',String(id),'upheld').outcome,'upheld');
  hidden.push(id);
}
assert.equal(await noShows(),0);
// The buyer's report on the retained order, upheld on the web by staff outside the booking, is public.
assert.equal((await reviewer('report',{requestId:ids.review,reason:'no_show'})).status,200);
const shown=openNoShow();
cli('staff-add','PurgeReject');
assert.equal((await rejected('staff_resolve',{id:shown,outcome:'upheld',note:'Checked the booking'})).status,200);
assert.equal(await noShows(),1);
psql(`UPDATE reports SET resolved_at=${old} WHERE id IN (${[...hidden,shown]})`);
assert.equal(cli('purge','--dry-run').reports,0);
assert.equal(cli('purge').reports,0);
assert.equal(count(`FROM reports WHERE id IN (${[...hidden,shown]})`),3);
assert.equal(await noShows(),1);
// Both kinds go after 180 days. The reviewed order stays.
for (const [group,left] of [[hidden,1],[[shown],0]]) {
  psql(`UPDATE reports SET resolved_at=${old}-90*86400 WHERE id IN (${group})`);
  assert.equal(await noShows(),left);
  assert.equal(cli('purge','--dry-run').reports,group.length);
  assert.equal(cli('purge').reports,group.length);
  assert.equal(count(`FROM reports WHERE id IN (${group})`),0);
}
assert.equal(count(`FROM coach_requests WHERE id='${ids.review}'`),1);
console.log('Passed purge: dry run matches, retention windows, open-report hold, review kept, idempotent, report release.');
