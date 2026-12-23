// Only scripts/check-market.ps1 should run this against its own disposable database.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {chromium} from 'playwright';

assert.match(new URL(process.env.DATABASE_URL).pathname,/^\/aegis_check_[a-f0-9]{32}$/);
const base='http://127.0.0.1:4198';
const admin=(op,username)=>execFileSync(process.env.AEGIS_TEST_BIN ?? 'target/debug/aegis.exe',[op,username],{stdio:'pipe'});
const browser=await chromium.launch({channel:process.env.AEGIS_UI_CHANNEL});
try {
  async function client(name) {
    const p=await browser.newPage({viewport:{width:393,height:800}});
    p.setDefaultTimeout(8000);
    const api=async(action,params={})=>{
      const res=await p.request.post(base+'/api/market',{data:{action,...params}});
      return {status:res.status(),body:await res.json()};
    };
    const password=randomUUID();
    const login=await api('register',{username:name,password,birthDate:'1995-05-05',acceptTerms:true});
    assert.equal(login.status,200,JSON.stringify(login.body));
    assert.equal(login.body.token,undefined);
    assert.equal((await api('me')).body.username,name);
    return {p,api,name,password};
  }
  const coach=await client('NovaQA');
  // Sign-up needs an explicit boolean agreement, and the accepted version is recorded.
  for (const acceptTerms of [undefined,'on']) {
    const refused=await coach.api('register',{username:'NoTerms'+coach.name.slice(-6),password:randomUUID(),birthDate:'1995-05-05',acceptTerms});
    assert.equal(refused.status,400,'register without agreeing to the terms');
  }
  const consent=(await coach.api('export')).body.account;
  assert.equal(consent.terms_version,'2026-12-23');
  for (const page of ['privacy','terms']) {
    const policy=await coach.p.request.get(base+'/'+page+'.html');
    assert.ok(policy.ok());
    assert.ok((await policy.text()).includes('Version '+consent.terms_version+' ·'));
  }
  assert.ok(consent.terms_accepted_at>0);
  const a=await client('SkyQA');
  const b=await client('MiraQA');
  const slot=Math.ceil(Date.now()/60000)*60+86400;
  const details={game:'Practice',language:'English',specialty:'Teamwork',bio:'Review sessions',
    achievement:'Club finalist',evidence:'Private notes',solo:400,team:800,slots:[slot,slot+7200]};
  assert.equal((await coach.api('apply',details)).status,200);
  const find=async()=> (await a.api('browse')).body.coaches.find(c=>c.tag===coach.name);
  const listing=await find();
  assert.ok(listing);
  const offer=(await a.api('detail',{coachId:listing.id})).body.offers.find(f=>f.format==='solo');
  assert.equal(listing.unitsCompleted,0);
  assert.equal(listing.noShows,0);
  assert.equal(listing.verified,false);
  assert.equal(listing.evidence,undefined);
  admin('verify',coach.name);
  assert.equal((await find()).verified,true);
  const players=[a,b];
  const results=await Promise.all(players.map(c=>c.api('request',{coachId:listing.id,offerId:offer.id,slot})));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409],JSON.stringify(results));
  const winner=players[results.findIndex(r=>r.status===200)];
  const outsider=players.find(c=>c!==winner);
  const {id}= (await coach.api('mine')).body.requests[0];
  assert.equal((await winner.api('post',{id,text:'early'})).status,403);
  assert.equal((await winner.api('problem',{requestId:id,reason:'late'})).status,403);
  assert.equal((await winner.api('review',{id,rating:5})).status,403);
  assert.equal((await outsider.api('respond',{id,status:'accepted'})).status,403);
  assert.equal((await coach.api('respond',{id,status:'accepted'})).status,200);
  assert.equal((await outsider.api('messages',{id})).status,403);
  assert.equal((await outsider.api('ticket',{id})).status,403);
  const ticket=(await winner.api('ticket',{id})).body.ticket;
  const socket=new WebSocket(base.replace('http','ws')+'/api/live');
  const signal=AbortSignal.timeout(7000);
  await once(socket,'open',{signal});
  socket.send(ticket);
  assert.equal((await once(socket,'message',{signal}))[0].data,'ready');
  const update=once(socket,'message',{signal});
  assert.equal((await coach.api('post',{id,text:'Practice at 8'})).status,200);
  assert.equal((await update)[0].data,'refresh');
  socket.close();
  assert.equal((await winner.api('messages',{id})).body.messages[0].text,'Practice at 8');
  console.log('Passed immediate publication, badge, slot collision, chat access, WebSocket and message persistence.');
  const p=winner.p;
  await p.goto(base+'/?training');
  for(const value of ['coach','focused','evening']) {
    await p.click('input[value='+value+']');
    await p.click('#submit');
  }
  await p.fill('#handle',winner.name);
  await p.click('#submit');
  await p.click('nav [data-view=coaches]');
  await p.waitForSelector('.dir-card .verified');
  await p.getByRole('button',{name:'My bookings',exact:true}).click();
  const booking=p.locator('#home.bookings-open .carbon-my-bookings .mb-list > #coach-request-'+id);
  await booking.locator('.mb-toggle[aria-expanded=true]').waitFor();
  assert.equal(await booking.getAttribute('data-status'),'accepted');
  assert.equal(await p.locator('.mb-tab[aria-pressed=true]').getAttribute('data-tab'),'upcoming');
  assert.equal(await booking.locator('time.mb-time').getAttribute('datetime'),new Date(slot*1000).toISOString());
  await booking.getByText('Open session chat',{exact:true}).click();
  await p.getByText('Practice at 8',{exact:true}).waitFor();
  assert.equal(await p.locator('#home.bookings-open').count(),0);
  await p.getByRole('button',{name:'Back to bookings',exact:true}).click();
  await p.locator('.mb-back').click();
  await p.click('nav [data-view=home]');
  admin('unverify',coach.name);
  assert.equal((await find()).verified,false);
  await winner.api('logout');
  assert.equal((await winner.api('mine')).status,401);
  assert.equal((await winner.api('login',{username:winner.name,password:winner.password})).status,200);
  // No slot conflict can mask a race for the player's last pending request.
  const vod=await coach.api('offer',{kind:'gameplay_review',game:'other',format:'solo',
    title:'Replay check',price:100,turnaround_days:2,units:1});
  assert.equal(vod.status,200);
  const pending=await Promise.all(Array.from({length:6},()=>winner.api('request',{coachId:listing.id,offerId:vod.body.id})));
  assert.deepEqual(pending.map(r=>r.status).sort(),[200,200,200,200,200,409]);
  for (const {status,body} of pending) if (status===200)
    assert.equal((await winner.api('respond',{id:body.id,status:'cancelled'})).status,200);
  assert.ok((await winner.api('mine')).body.requests.filter(r=>r.status==='cancelled')
    .every(r=>!r.canReport && !r.canReview));
  const times=[];
  const start=performance.now();
  await Promise.all(Array.from({length:10},async()=>{
    for(let i=0;i<20;i++){
      const begin=performance.now();
      const res=await fetch(base+'/api/market',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"action":"browse"}'});
      assert.ok((await res.json()).coaches.some(c=>c.tag===coach.name));
      times.push(performance.now()-begin);
    }
  }));
  times.sort((x,y)=>x-y);
  console.log('200 local directory reads, concurrency 10, debug binary.',Math.round(200000/(performance.now()-start)),'requests/s, p95',times[189].toFixed(1),'ms');
} finally {await browser.close();}
