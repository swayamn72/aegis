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
  await api('register',{username,password,birthDate:'1995-05-05',acceptTerms:true});
  return {api,username,login:{username,password}};
}

const mod=await account('TrustMod'), seller=await account('TrustCoach'), player=await account('TrustUser');
admin('staff-add',mod.username);
const hour=Math.ceil(Date.now()/3600000)*3600;
const slots=Array.from({length:6},(_,i)=>hour+(i+1)*3600);
await seller.api('apply',{game:'Arena',language:run,specialty:'Aim',bio:'Practice',achievement:'Finalist',slots});
const coachId=(await seller.api('mine')).application.id;
const offerId=(await seller.api('offer',{game:'moba',kind:'session',format:'solo',
  title:'Trust practice',units:1,price:300})).id;
const order=async(who,id)=>(await who.api('mine')).requests.find(r=>r.id===id);
const guest=client();
const profile=()=>guest('detail',{coachId});
const listing=async()=>(await guest('browse',{language:run})).coaches.find(c=>c.id===coachId);
const counters=()=>psql(`SELECT review_count,rating_sum,units_completed,player_review_count,player_rating_sum
  FROM coach_profiles CROSS JOIN account_users u
  WHERE account_id='${coachId}' AND u.username='${player.username}'`);
const review=(who,id,rating,text,status)=>who.api('review',{id,rating,text},status);
const problem=(who,requestId,reason,note,status)=>who.api('problem',{requestId,reason,note},status);
const reply=(who,id,response,status)=>who.api('problem_response',{id,response},status);
const age=id=>psql(`UPDATE coach_requests SET completed_at=floor(extract(epoch FROM now()))-15*86400 WHERE id='${id}'`);
async function book(slot) {
  const {id}=await player.api('request',{coachId,offerId,slot});
  await seller.api('respond',{id,status:'accepted'});
  return id;
}
async function complete(id) {
  psql(`UPDATE coach_requests SET slot=${hour-7200} WHERE id='${id}'`);
  assert.equal((await player.api('unit',{id,op:'done'})).units_done,0);
  assert.equal((await seller.api('unit',{id,op:'done'})).status,'completed');
  await player.api('unit',{id,op:'done'},409);
}

const id=await book(slots[0]);
await review(player,id,5,'early',403);
assert.equal(counters(),'0|0|0|0|0');
await complete(id);
assert.equal(counters(),'0|0|1|0|0');
for (const who of [player,seller]) {
  const r=await order(who,id);
  assert.ok(r.canReview);
  assert.equal(r.reviewDeadline,r.completed_at+14*86400);
}
await review(mod,id,5,'outsider',403);
await review(player,id,4,'Good practice');
await review(player,id,1,'again',409);
assert.equal((await order(player,id)).myReview.text,'Good practice');
const blind=await order(seller,id);
assert.equal(blind.theirReview,null);
assert.equal(blind.review_pending,undefined);
assert.ok(blind.canReview);
assert.equal((await seller.api('export')).reviews.length,0);
assert.equal((await player.api('export')).reviews[0].text,'Good practice');
assert.deepEqual((await profile()).reviews,[]);
assert.equal((await listing()).reviewCount,0);
assert.equal(counters(),'0|0|1|0|0');
await review(seller,id,5,'On time');
assert.equal(counters(),'1|4|1|1|5');
await review(seller,id,2,'again',409);
const revealed=await order(player,id);
assert.ok(revealed.myReview.revealedAt);
assert.equal(revealed.theirReview.revealedAt,revealed.myReview.revealedAt);
assert.equal(revealed.theirReview.text,'On time');
assert.equal((await order(seller,id)).theirReview.text,'Good practice');
assert.deepEqual((await profile()).reviews,[{tag:player.username,text:'Good practice',rating:4}]);
assert.equal((await listing()).rating,'4.0');

const solo=await book(slots[1]);
const incoming=await order(seller,solo);
assert.equal(incoming.playerRating,'5.0');
assert.equal(incoming.playerReviewCount,1);
assert.ok(!JSON.stringify(incoming).includes('On time'));
await complete(solo);
await review(player,solo,2,'Delayed reveal');
assert.equal((await profile()).reviewCount,1);
assert.equal(counters(),'1|4|2|1|5');
age(solo);
await Promise.all([profile(),order(seller,solo)]);
assert.equal(counters(),'2|6|2|1|5');
assert.equal((await profile()).rating,'3.0');
assert.equal((await order(seller,solo)).theirReview.text,'Delayed reveal');
assert.equal((await order(seller,solo)).canReview,false);
await review(seller,solo,5,'too late',403);
assert.equal((await problem(player,solo,'late',null,403)).error,
  'Problems can be reported up to 3 days after the order ends.');

await problem(mod,id,'late',null,403);
await problem(player,id,'conditions_not_met',' ',400);
await problem(player,id,'no_show','Missed the hour');
await problem(player,id,'behaviour',null,409);
const issue=(await order(seller,id)).problem;
assert.equal(issue.note,'Missed the hour');
assert.equal(issue.reason,'no_show');
assert.equal((await order(player,id)).problem,null);
assert.equal((await profile()).noShows,0);
await reply(mod,issue.id,'unrelated',403);
await reply(player,issue.id,'wrong party',403);
await reply(seller,issue.id,'I was there');
await reply(seller,issue.id,'second reply',403);
assert.equal((await order(seller,id)).problem.response,'I was there');
const staffRows=async(field,op)=>{
  const result=[];
  let before;
  do {
    const page=await mod.api(op,{before});
    result.push(...page[field].filter(row=>row.targetName===seller.username||row.target_name===seller.username));
    before=page.next;
  } while (before);
  return result;
};
const open=(await staffRows('reports','staff_reports')).find(r=>r.id===issue.id);
assert.equal(open.response,'I was there');
assert.equal(open.order.title,'Trust practice');
assert.equal(open.paidCoachReport,false);
await mod.api('staff_resolve',{id:issue.id},400);
await mod.api('staff_resolve',{id:issue.id,outcome:'dismissed',note:'Reviewed the reply'});
assert.equal((await profile()).noShows,0);
await problem(player,id,'no_show','New evidence');
const upheld=(await order(seller,id)).problem.id;
await mod.api('staff_resolve',{id:upheld,outcome:'upheld',note:'Checked'});
assert.equal((await profile()).noShows,1);
assert.equal((await listing()).noShows,1);
const detail=await mod.api('staff_account',{username:seller.username});
assert.equal(detail.upheldNoShows,1);
assert.equal(detail.upheldReports,1);
const audits=(await staffRows('actions','staff_log')).filter(r=>r.action==='resolve');
assert.equal(audits.length,2);
for (const [key,decision] of [[issue.id,'dismissed'],[upheld,'upheld']]) {
  assert.ok(audits.some(a=>a.detail.includes('#'+key+' '+decision)&&a.staff_name===mod.username));
}
psql(`UPDATE reports SET resolved_at=resolved_at-181*86400 WHERE id=${upheld}`);
assert.equal((await profile()).noShows,0);

const opposite=await book(slots[2]);
await problem(seller,opposite,'late');
const reverse=(await order(player,opposite)).problem;
await reply(player,reverse.id,'Traffic');
await complete(opposite);
await review(seller,opposite,3,'Player only');
assert.equal((await order(player,opposite)).theirReview,null);
assert.ok(!JSON.stringify(await player.api('export')).includes('Player only'));
assert.equal(counters(),'2|6|3|1|5');
age(opposite);
await mod.api('staff_overview');
assert.equal(counters(),'2|6|3|2|8');
assert.equal((await order(player,opposite)).theirReview.text,'Player only');
const raced=await book(slots[3]);
await complete(raced);
await Promise.all([review(seller,raced,4,'Coach first?'),review(player,raced,5,'Player first?')]);
assert.equal(counters(),'3|11|4|3|12');
for (const who of [seller,player]) {
  const file=await who.api('export');
  const pair=file.reviews.filter(r=>r.request_id===id);
  assert.equal(pair.length,2);
  assert.equal(pair.find(r=>r.written).text,who===player?'Good practice':'On time');
  assert.equal(pair.find(r=>!r.written).text,who===seller?'Good practice':'On time');
  assert.equal(file.reports.find(r=>Number(r.id)===issue.id).response,'I was there');
}
await player.api('delete_account',player.login);
assert.equal(psql(`SELECT count(*) FROM player_reviews r JOIN account_users u ON r.player=u.id
  WHERE r.seller='${coachId}' AND r.text='' AND u.username_key IS NULL
  AND u.player_review_count=3 AND u.player_rating_sum=12`),'3');
assert.equal(psql(`SELECT count(*) FROM reports WHERE id=${reverse.id} AND response IS NULL`),'1');
assert.equal((await profile()).reviewCount,3);
assert.equal((await profile()).rating,'3.7');
// Tied timestamps exercise public keysets. The export cursor also handles two directions per order.
psql(`WITH fixture AS (
  INSERT INTO coach_requests(id,coach_id,player_id,slot,kind,price,status,created)
    SELECT gen_random_uuid()::text,'${coachId}',u.id,${hour-7200},'solo',300,'accepted',${hour-7200}
    FROM account_users u CROSS JOIN generate_series(1,130) WHERE u.username='${mod.username}'
    RETURNING id,coach_id,player_id
), written AS (
  INSERT INTO reviews(request_id,coach,player,rating,text,created,revealed_at)
    SELECT id,coach_id,player_id,5,id,${hour-3600},${hour-3600} FROM fixture RETURNING rating
)
UPDATE coach_profiles SET review_count=review_count+(SELECT count(*) FROM written),
  rating_sum=rating_sum+(SELECT sum(rating) FROM written) WHERE account_id='${coachId}'`);
const pages=[];
let reviewCursor;
do {
  const page=await guest('detail',{coachId,reviewCursor});
  assert.ok(page.reviews.length<=10);
  pages.push(...page.reviews);
  reviewCursor=page.nextReview;
  assert.ok(pages.length<=133);
} while (reviewCursor);
assert.equal(pages.length,133);
assert.equal(new Set(pages.filter(r=>r.tag===mod.username).map(r=>r.text)).size,130);
const firstPage=await seller.api('export');
assert.ok(firstPage.next.reviews);
const secondPage=await seller.api('export',{after:firstPage.next});
assert.equal(secondPage.next,null);
const keys=[...firstPage.reviews,...secondPage.reviews].map(r=>r.request_id+':'+r.subject);
assert.equal(keys.length,136);
assert.equal(new Set(keys).size,136);

await seller.api('delete_account',seller.login);
assert.equal(psql(`SELECT count(*) FROM player_reviews r JOIN account_users u ON r.seller=u.id
  WHERE r.request_id='${id}' AND u.username_key IS NULL AND r.text='' AND r.rating=5`),'1');
assert.equal(psql(`SELECT count(*) FROM reports WHERE id=${issue.id} AND response IS NULL`),'1');
console.log('Passed blind reviews, concurrent reveal, windows, order problems, responses, outcomes, reliability, export and closure.');
