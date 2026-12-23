// scripts/check-market.ps1 -Test free-bookings. Only the disposable database's clock fixtures change.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from 'playwright';

const db=new URL(process.env.DATABASE_URL);
assert.match(db.pathname,/^\/aegis_check_[a-f0-9]{32}$/);
assert.equal(db.hostname,'127.0.0.1');
assert.equal(process.env.AEGIS_PORT,'4198');
assert.ok(!process.env.AEGIS_PAYMENTS);
const base='http://127.0.0.1:4198/';
const shots=process.env.AEGIS_UI_SHOTS;
if (shots) mkdirSync(shots,{recursive:true});
function sql(query) {
  return execFileSync(join(process.env.ProgramFiles,'PostgreSQL','18','bin','psql.exe'),
    ['-X','-h',db.hostname,'-p',db.port,'-U',process.env.AEGIS_TEST_SQL_USER||db.username,'-d',db.pathname.slice(1),
      '-v','ON_ERROR_STOP=1','-qtAc',query],{encoding:'utf8',windowsHide:true}).trim().replaceAll('\r\n','\n');
}
const browser=await chromium.launch({channel:process.env.AEGIS_UI_CHANNEL||undefined});
const errors=[];
async function api(p,action,body={},expected=200) {
  const res=await p.request.post(base+'api/market',{data:{action,...body}});
  const data=await res.json();
  assert.equal(res.status(),expected,action+' '+(data.error||''));
  return data;
}
async function account(username) {
  const p=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:shots?2:1,
    locale:'en-IN',timezoneId:'Asia/Kolkata',reducedMotion:'reduce'});
  p.setDefaultTimeout(6500);
  p.on('pageerror',e=>errors.push(e.message));
  await api(p,'register',{username,password:randomUUID(),birthDate:'1996-05-05',acceptTerms:true});
  return p;
}
const button=(root,name)=>root.getByRole('button',{name,exact:true});
const card=(p,id)=>p.locator('#coach-request-'+id);
const order=async(p,id)=>(await api(p,'mine')).requests.find(r=>r.id===id);
async function bookings(p) {
  await p.goto(base);
  await button(p.locator('.xp-nav'),'Bookings').click();
  await p.locator('.request').first().waitFor();
}

const hour=3600, day=24*hour, now=Math.floor(Date.now()/1000);
const first=Math.ceil(now/hour)*hour+2*day;
const slots=Array.from({length:9},(_,i)=>first+i*day);
const held=id=>sql("SELECT slot FROM reserved_slots WHERE request_id='"+id+"' ORDER BY slot");
const past=Math.floor(now/hour)*hour-2*hour;
async function checkLayout(p,id,width,height,name) {
  await p.setViewportSize({width,height});
  await p.mouse.move(0,0);
  const bad=await card(p,id).evaluate(async root=>{
    await document.fonts.ready;
    document.activeElement?.blur();
    window.scrollTo(0,0);
    return [document.documentElement,root,...root.querySelectorAll('button,label,input')].filter(el=>
      el.scrollWidth>el.clientWidth+1 || el.getBoundingClientRect().right>innerWidth+1).map(el=>el.className);
  });
  assert.deepEqual(bad,[],'layout at '+width+'px');
  if (shots && name) await p.screenshot({path:join(shots,'07-Missed-session-'+name+'.png'),fullPage:true,animations:'disabled'});
}
function moveTime(id,slot) {
  assert.match(id,/^[a-f0-9-]+$/);
  sql("BEGIN; UPDATE coach_requests SET slot="+slot+" WHERE id='"+id+"'; "+
      "UPDATE reserved_slots SET slot="+slot+" WHERE request_id='"+id+"'; COMMIT");
}
try {
  const buyer=await account('Aman'), seller=await account('Rift');
  await api(seller,'apply',{game:'VALORANT',language:'English',specialty:'Duelist',bio:'Duo queue',
    achievement:'Regional finalist',slots});
  const coachId=(await api(seller,'mine')).application.id;
  const spec={kind:'session',game:'valorant',format:'solo',title:'Aim practice',price:300,units:1,valid_days:30};
  const offerId=(await api(seller,'offer',spec)).id;
  const request=async slot=>(await api(buyer,'request',{coachId,offerId,slot})).id;
  const accept=(id,status=200)=>api(seller,'respond',{id,status:'accepted'},status);
  const id=await request(first);
  await accept(id);
  const unit=(p,op,body={},status=200)=>api(p,'unit',{id,op,...body},status);
  await unit(buyer,'propose',{slot:slots[2]},409);
  moveTime(id,past);
  await bookings(buyer);
  const replacement=card(buyer,id).getByLabel('Replacement time (local)');
  await replacement.waitFor();
  const local=slot=>new Date((slot+19800)*1000).toISOString().slice(0,16);
  await replacement.fill(local(slots[2]));
  for (const size of [[320,720],[390,844,'mobile'],[740,360],[1440,900,'desktop']]) {
    await checkLayout(buyer,id,...size);
  }
  await button(card(buyer,id),'Propose new time').click();
  await button(card(buyer,id),'Withdraw proposal').waitFor();
  assert.equal((await order(seller,id)).slot,past);
  await unit(buyer,'accept',{},409);
  await bookings(seller);
  await button(card(seller,id),'View booking').click();
  await button(card(seller,id),'Decline time').click();
  await button(card(seller,id),'Propose new time').waitFor();
  assert.equal(held(id),past+'\n'+past);
  await unit(seller,'done');
  const revision=(await order(seller,id)).revision;
  await button(seller,'Refresh').click();
  await card(seller,id).getByText('Waiting for the other person to confirm.').waitFor();
  await card(seller,id).getByLabel('Replacement time (local)').fill(local(slots[1]));
  await button(card(seller,id),'Propose new time').click();
  await button(card(seller,id),'Withdraw proposal').waitFor();
  await unit(buyer,'accept',{revision},409);
  await button(buyer,'Refresh').click();
  await button(card(buyer,id),'Accept time').click();
  await card(buyer,id).getByText('Confirmed.',{exact:true}).waitFor();
  await unit(buyer,'accept',{},409);
  const updated=await order(buyer,id);
  assert.deepEqual([updated.slot,updated.units_done,updated.seller_done,updated.player_done,updated.canReview],
    [slots[1],0,false,false,false]);
  assert.equal(held(id),slots[1]+'\n'+slots[1]);
  await unit(buyer,'done',{},409);

  // A second order already holds the proposed time. Failed acceptance must
  // leave both original reservations and the pending proposal untouched.
  const clash=await request(slots[7]);
  await accept(clash);
  moveTime(clash,past);
  await api(buyer,'unit',{id:clash,op:'propose',slot:slots[1]});
  await api(seller,'unit',{id:clash,op:'accept'},409);
  assert.equal(held(clash),past+'\n'+past);
  assert.equal((await order(buyer,clash)).proposal,slots[1]);
  assert.equal(held(id),slots[1]+'\n'+slots[1]);
  moveTime(clash,past-day);

  // Stale pending requests must never consume a player's five places indefinitely.
  const pending=await request(slots[2]);
  moveTime(pending,past);
  await accept(pending,409);
  assert.equal((await order(buyer,pending)).status,'expired');
  assert.equal(held(pending),'');
  const stale=await request(slots[2]);
  const review=(await api(seller,'offer',{...spec,kind:'gameplay_review',turnaround_days:2})).id;
  const untimed=(await api(buyer,'request',{coachId,offerId:review})).id;
  for (const slot of slots.slice(3,6)) await request(slot);
  await api(buyer,'request',{coachId,offerId,slot:slots[6]},409);
  sql("UPDATE coach_requests SET created=created-86401 WHERE id IN ('"+stale+"','"+untimed+"')");
  await request(slots[2]);
  assert.equal(held(stale),'');
  for (const key of [stale,untimed]) assert.equal((await order(seller,key)).status,'expired');
  assert.deepEqual(errors,[]);
  console.log('Passed free replacement, mutual acceptance, stale actions, pending cap, expiry and reservation release.');
} finally {await browser.close();}
