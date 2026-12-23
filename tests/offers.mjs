// Only run through check-market on a disposable fixture.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';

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
    return {status:res.status,body:await res.json(),retry:Number(res.headers.get('retry-after'))};
  };
  return api;
}
async function account(name) {
  const api=client(), password=randomUUID();
  const r=await api('register',{username:name,password,birthDate:'1995-05-05',acceptTerms:true});
  assert.equal(r.status,200,JSON.stringify(r.body));
  return {api,name,password};
}


const suffix=randomUUID().slice(0,7);
const seller=await account('OfferX'+suffix);
const players=[await account('OfferA'+suffix),await account('OfferB'+suffix)];
async function call(who,action,input={},status=200) {
  let res=await who.api(action,input);
  // The free capacity checks can cross the shared 60 writes/minute limit.
  if (res.status===429 && res.retry>0 && res.retry<=60) {
    await wait(res.retry*1000+100);
    res=await who.api(action,input);
  }
  assert.equal(res.status,status,action+' '+(res.body?.error||''));
  return res.body;
}
const hour=Math.ceil(Date.now()/3600000)*3600;
const slots=[hour+3600,hour+86400*2,hour+86400*3,hour+86400*4];
const profile={game:'Arena',language:suffix,specialty:'Aim',bio:'Practice',achievement:'Finalist',slots};
assert.equal((await call(seller,'apply',profile)).status,'approved');
const coachId=(await call(seller,'mine')).application.id;
const offer={title:'Aim drills',kind:'weekly_plan',game:'moba',format:'solo',units:2,price:110,focus:['aim']};
const pack={...offer,title:'Play together',kind:'match_pack'};
const visible=async(kind)=> (await call(players[0],'browse',{language:suffix,game:'moba',kind,
  format:'solo',focus:'aim',min:110,budget:120,sort:'price'})).coaches.find(c=>c.id===coachId);
const weekly=await call(seller,'offer',offer);
assert.equal((await visible(offer.kind)).price,110);
for (const change of [{units:0},{units:21},{price:49},{price:50001},{focus:['fake']}])
  await call(seller,'offer',{...offer,...change},400);
await call(seller,'offer',pack,403);
await call(seller,'pro_apply',{proof:'Rank and private proof '+suffix});
await call(seller,'offer',pack,403);
admin('pro-approve',seller.name);
const matches=await call(seller,'offer',pack);
const pro=await visible('match_pack');
assert.ok(pro.pro&&!pro.verified&&!pro.proof);
const vod=await call(seller,'offer',{...offer,kind:'gameplay_review',title:'Recording review',units:1,turnaround_days:2});
let spare;
for (let i=0;i<9;i++) spare=await call(seller,'offer',{...offer,title:'Other '+i});
await call(seller,'offer',offer,409);
await call(seller,'offer_pause',{id:spare.id});
await call(seller,'offer_delete',{id:spare.id});
const book=(f,slot)=>({coachId,offerId:f.id,slot});
const results=await Promise.all(players.map(p=>p.api('request',book(weekly,slots[1]))));
assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
const winner=results.findIndex(x=>x.status===200);
const player=players[winner];
const id=results[winner].body.id;
const mine=async key=>(await call(player,'mine')).requests.find(r=>r.id===key);
const accept=id=>call(seller,'respond',{id,status:'accepted'});
const unit=(who,id,op,extra={},status)=>call(who,'unit',{id,op,...extra},status);
await call(seller,'offer',{...offer,id:weekly.id,price:120,title:'New name'});
const order=await mine(id);
assert.deepEqual([order.price,order.player_fee,order.seller_fee,order.title],[110,6,17,offer.title]);
await accept(id);
await call(player,'post',{id,text:'Ready'});
assert.equal((await call(seller,'messages',{id})).messages[0].text,'Ready');
await unit(player,id,'done',{},409);
function startUnit(id) {
  psql("UPDATE coach_requests SET slot="+(hour-7200)+" WHERE id='"+id+"'");
}
startUnit(id);
assert.equal((await unit(player,id,'done')).units_done,0);
assert.equal((await visible(offer.kind)).unitsCompleted,0);
assert.equal((await unit(seller,id,'done')).units_done,1);
assert.equal((await visible(offer.kind)).unitsCompleted,1);
await unit(player,id,'propose',{slot:slots[2]});
await unit(player,id,'accept',{},409);
await unit(seller,id,'accept');
assert.equal((await mine(id)).slot,slots[2]);
await unit(seller,id,'cancel');
assert.equal((await mine(id)).slot,null);
await unit(seller,id,'propose',{slot:slots[0]});
await unit(player,id,'accept');
await unit(player,id,'cancel',{},409);
startUnit(id);
await unit(seller,id,'done');
assert.equal((await unit(player,id,'done')).status,'completed');
assert.ok((await mine(id)).canReview);
await call(player,'review',{id,rating:5,text:'Well played'});
assert.equal((await visible(offer.kind)).reviewCount,0);
assert.equal((await visible(offer.kind)).unitsCompleted,2);
const first=(await call(seller,'mine')).requests.find(r=>r.id===id);
assert.equal(first.theirReview,null);
assert.ok(first.canReview);
assert.equal(first.reviewDeadline,first.completed_at+14*86400);
await call(seller,'review',{id,rating:4});
assert.equal((await mine(id)).theirReview.rating,4);
assert.equal((await visible(offer.kind)).reviewCount,1);
const feedback=await call(player,'request',book(vod));
await accept(feedback.id);
await unit(player,feedback.id,'submit',{recording:'https://youtube.com.evil/watch?v=abc'},400);
await unit(player,feedback.id,'submit',{recording:'https://youtu.be/dQw4w9WgXcQ?si=discard'});
assert.equal((await mine(feedback.id)).recording,'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
await unit(seller,feedback.id,'deliver',{feedback:'Watch the corner.'});
assert.equal((await unit(player,feedback.id,'confirm')).status,'completed');
const late=await call(player,'request',book(vod));
await accept(late.id);
await unit(player,late.id,'submit',{recording:'https://clips.twitch.tv/TestClip'});
psql("UPDATE coach_requests SET due=1 WHERE id='"+late.id+"'");
assert.equal((await unit(player,late.id,'cancel')).status,'cancelled');
assert.equal((await mine(late.id)).canReport,true);
assert.equal((await visible(offer.kind)).unitsCompleted,3);
const expiring=await call(player,'request',book(matches,slots[2]));
await accept(expiring.id);
psql("UPDATE coach_requests SET expires=extract(epoch from now())::bigint-1 WHERE id='"+expiring.id+"'");
assert.equal((await mine(expiring.id)).status,'expired');
assert.equal((await mine(expiring.id)).canReport,true);
admin('pro-reject',seller.name);
assert.equal(await visible('match_pack'),undefined);
assert.ok(await visible(offer.kind));
const data=await call(seller,'export');
assert.equal(data.coach.pro_status,'rejected');
assert.ok(data.offers.some(f=>f.id===weekly.id));
assert.equal(data.requests.find(r=>r.id===id).units_done,2);
// Fake mode deliberately rejects free requests even for sellers without
// payouts. Exercise the real payments-off request and acceptance paths here.
const dayStart=(Math.floor((Date.now()/1000+19800)/86400)+8)*86400-19800;
const times=[9,11,13].map(h=>dayStart+h*3600);
await call(seller,'apply',{...profile,slots:times});
await call(seller,'booking_settings',{max_per_day:1});
const nextOpen=async()=> (await call(seller,'mine',{dashboard:true})).nextOpen;
assert.equal(await nextOpen(),times[0]);
const [left,right]=await Promise.all(players.map((who,i)=>call(who,'request',book(weekly,times[i]))));
await accept(left.id);
const full='@'+seller.name+' is fully booked for that day.';
assert.equal((await call(seller,'respond',{id:right.id,status:'accepted'},409)).error,full);
assert.equal((await call(players[1],'request',book(weekly,times[2]),409)).error,full);
assert.ok((await call(players[1],'detail',{coachId})).fullSlots.includes(times[2]));
assert.equal(await nextOpen(),null,'a day at capacity has no bookable start');
await call(seller,'booking_settings',{max_per_day:null});
assert.equal(await nextOpen(),times[2],'the first two starts are still reserved');
await accept(right.id);
admin('reject',seller.name);
assert.equal(await visible(offer.kind),undefined);
await call(seller,'delete_account',{password:seller.password});
assert.equal((await mine(id)).coach,'Deleted account');
assert.equal((await mine(id)).offer_id,null);
console.log('Passed offers, pro gating, fees, booking race, chat, scheduling, confirmations, reviews, expiry, export and closure.');
