// Run only via scripts/check-market.ps1 -Test pro-profile on its disposable server, payments off.
// Fits the default budget: 2 registrations and fewer than 60 writes.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

assert.equal(process.env.AEGIS_PORT,'4198');
assert.match(new URL(process.env.DATABASE_URL).pathname,/^\/aegis_check_[a-f0-9]{32}$/);
assert.ok(!process.env.AEGIS_PAYMENTS);
const base='http://127.0.0.1:4198/';
const binary=process.env.AEGIS_TEST_BIN ?? fileURLToPath(new URL('../target/debug/aegis.exe',import.meta.url));
const admin=(...args)=>execFileSync(binary,args,{stdio:'pipe',windowsHide:true});
const shots=process.env.AEGIS_UI_SHOTS;
const browser=await chromium.launch({channel:process.env.AEGIS_UI_CHANNEL||undefined});
const errors=[];

async function page(width,height) {
  const p=await browser.newPage({viewport:{width,height},deviceScaleFactor:shots?2:1,
    reducedMotion:'reduce',locale:'en-IN',timezoneId:'Asia/Kolkata'});
  p.setDefaultTimeout(6000);
  p.on('pageerror',e=>errors.push(e.message));
  return p;
}
async function api(p,action,body={},status=200) {
  const res=await p.request.post(base+'api/market',{data:{action,...body}});
  const data=await res.json();
  assert.equal(res.status(),status,action+' '+(data.error||''));
  return data;
}
const register=(p,username)=>api(p,'register',{username,password:randomUUID(),birthDate:'1996-05-05',acceptTerms:true});
const press=(p,name)=>p.getByRole('button',{name,exact:true}).click();
const sorted=list=>[...list].sort((a,b)=>a-b);

// 18:30 India time, a number of days from now.
const HOUR=3600, DAY=86400;
const evening=days=>(Math.floor(Date.now()/1000/DAY)+days)*DAY+13*HOUR;
const first=evening(2), second=first+2*HOUR, third=evening(4);
const changed=evening(5)+HOUR, reopened=evening(6), unpublished=evening(3);
const localInput=slot=>new Date((slot+19800)*1000).toISOString().slice(0,16);

const profile={game:'VALORANT',language:'English, Hindi',specialty:'Duelist & entry',
  bio:'I queue with you, call the plays and explain every decision.',
  achievement:'Radiant, regional finalist'};
const match={kind:'match_pack',title:'One match together',game:'valorant',format:'duo',units:1,price:761,
  focus:['game_sense','communication'],description:'One match with live comms on our own accounts.'};
const monthly={kind:'monthly_plan',title:'Monthly climb plan',game:'valorant',format:'solo',units:8,price:3800,
  focus:['aim','game_sense'],description:'8 sessions over 4 weeks with a progress check.'};

const card=(p,offer)=>p.locator('.carbon-pro label.offer-card',{hasText:offer.title});
const radio=(p,offer)=>card(p,offer).locator('input[type=radio][name=pro-offer]');
const slotInputs=p=>p.locator('.dir-request [name=dir-slot]');

async function openPro(p,label) {
  await p.goto(base);
  const book=p.locator('.xp-book');
  await book.waitFor();
  assert.equal(await book.textContent(),label);
  await book.click();
  await p.locator('.carbon-pro').waitFor();
  await card(p,monthly).waitFor();
}
async function chooseTime(p) {
  await press(p,'Choose a time');
  await slotInputs(p).first().waitFor({state:'attached'});
}
// Every time in the booking form, across all of its dates.
async function offered(p) {
  const date=p.locator('.dir-request select');
  const slots=[];
  for (const day of await date.locator('option').evaluateAll(list=>list.map(o=>o.value))) {
    await date.selectOption(day);
    slots.push(...await slotInputs(p).evaluateAll(list=>list.map(input=>Number(input.value))));
  }
  return sorted(slots);
}
async function pickSlot(p,slot) {
  const date=p.locator('.dir-request select');
  const choice=p.locator('.dir-request label',{has:p.locator('[name=dir-slot][value="'+slot+'"]')});
  for (const day of await date.locator('option').evaluateAll(list=>list.map(o=>o.value))) {
    await date.selectOption(day);
    if (await choice.count()) return choice.click();
  }
  assert.fail('The time is not in the booking form.');
}
async function openAvailability(p) {
  await p.goto(base);
  await p.locator('.xp-account',{hasText:'@Rift'}).click();
  await press(p,'Pro dashboard');
  await press(p,'Availability');
  await p.waitForSelector('.availability .av-week');
}
async function saveAvailability(p) {
  const saved=p.waitForResponse(res=>res.url()===base+'api/market' && Array.isArray(res.request().postDataJSON()?.slots));
  await press(p,'Save availability');
  assert.equal((await saved).status(),200);
  // The draft note is also a status, so it must not pass for the confirmation.
  await p.locator('#coach-times-note').filter({hasText:'Availability saved.'}).waitFor();
}

try {
  const seller=await page(390,844), player=await page(390,844), guest=await page(1440,900);
  await register(seller,'Rift');
  await register(player,'Aman');
  await api(seller,'apply',{...profile,slots:[first,second,third]});
  admin('verify','Rift');
  await api(seller,'pro_apply',{proof:'Regional final bracket and ranked profile.'});
  admin('pro-approve','Rift');
  for (const offer of [match,monthly]) await api(seller,'offer',offer);

  const [listed]=(await api(guest,'browse',{kind:'match_pack'})).coaches;
  assert.deepEqual([listed.tag,listed.verified,listed.pro],['Rift',true,true]);
  const detail=(p=guest)=>api(p,'detail',{coachId:listed.id});
  const {offers}=await detail();
  const idOf=offer=>offers.find(f=>f.title===offer.title).id;
  const bookings=async()=>(await api(player,'mine')).requests;

  // Phone and desktop show the saved profile. Choosing an offer only selects it.
  for (const [p,label] of [[player,'mobile'],[guest,'desktop']]) {
    await openPro(p,'Book ₹799');
    const text=await p.locator('.carbon-pro').textContent();
    for (const value of ['Rift','Verified',profile.specialty,profile.bio,profile.achievement]) {
      assert.ok(text.includes(value),label+' is missing '+value);
    }
    assert.equal(await p.locator('.carbon-pro input[name=pro-offer]').count(),2);
    assert.match(await card(p,match).textContent(),/₹799(?!\d)/);
    assert.match(await card(p,monthly).textContent(),/₹3,990(?!\d)/);
    assert.ok(await radio(p,match).isChecked());
    const {width}=p.viewportSize();
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
    if (shots) {
      await p.evaluate(()=>{document.activeElement?.blur();window.scrollTo(0,0);return document.fonts.ready.then(()=>{});});
      await p.screenshot({path:join(shots,'04-Pro-profile-'+label+'.png'),fullPage:true,animations:'disabled'});
    }

    await card(p,monthly).click();
    assert.ok(await radio(p,monthly).isChecked());
    assert.ok(!await radio(p,match).isChecked());
    assert.equal(await p.locator('.dir-request').count(),0);
    await chooseTime(p);
    assert.ok((await p.locator('.dir-request').textContent()).includes(monthly.title));
    assert.deepEqual(await offered(p),[first,second,third]);
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
    await press(p,'Back to profile');
    await card(p,monthly).waitFor();
    assert.ok(await radio(p,monthly).isChecked());
    // The radios also work from the keyboard.
    await radio(p,match).focus();
    await p.keyboard.press('Space');
    assert.ok(await radio(p,match).isChecked());
  }
  assert.deepEqual(await bookings(),[]);

  // The profile and booking form also fit a 320px phone.
  const fits320=async()=>assert.equal(await player.evaluate(()=>document.documentElement.scrollWidth),320);
  await player.setViewportSize({width:320,height:700});
  await fits320();
  await chooseTime(player);
  await fits320();
  await press(player,'Back to profile');
  await card(player,match).waitFor();
  await player.setViewportSize({width:390,height:844});

  // Only the pro can change these times, and sessions can't overlap.
  await api(player,'availability_save',{username:'Rift',coachId:listed.id,slots:[unpublished]},401);
  await api(player,'availability_save',{username:'Aman',coachId:listed.id,slots:[unpublished]},403);
  await api(seller,'availability_save',{username:'Rift',slots:[unpublished,unpublished+HOUR/2]},400);
  assert.deepEqual(sorted((await detail()).slots),[first,second,third]);

  // The pro moves a time from their own profile while the player already has it open.
  await openPro(seller,'Book ₹799');
  await press(seller,'Edit availability');
  await seller.locator('.av-edit').first().click();
  assert.equal(await seller.inputValue('#av-start'),localInput(first));
  await seller.fill('#av-start',localInput(changed));
  await seller.click('#av-apply');
  await saveAvailability(seller);
  assert.deepEqual(sorted((await detail()).slots),[second,third,changed]);
  await chooseTime(player);
  assert.deepEqual(await offered(player),[second,third,changed]);

  // The server accepts only times the pro publishes now.
  for (const slot of [first,unpublished,second+HOUR/2]) {
    await api(player,'request',{coachId:listed.id,offerId:idOf(match),slot},409);
  }
  assert.deepEqual(await bookings(),[]);
  await pickSlot(player,second);
  assert.deepEqual(await bookings(),[]);
  await player.click('.dir-request [type=submit]');
  await player.getByRole('heading',{name:'Request sent',exact:true}).waitFor();
  const sent=player.locator('#home.sent-open .carbon-sent');
  assert.equal(await sent.locator('time.rs-slot').getAttribute('datetime'),new Date(second*1000).toISOString());
  assert.equal((await sent.locator('.rs-slot > span').last().textContent()).replace(/\s+/g,' ').trim(),'8:30 PM IST');
  assert.equal(await sent.locator('.rs-total strong').textContent(),'₹799');
  const [booking,...others]=await bookings();
  assert.equal(others.length,0);
  assert.deepEqual([booking.coach,booking.title,booking.slot,booking.price,booking.player_fee,booking.status],
    ['Rift',match.title,second,761,38,'pending']);
  await press(player,'Explore more pros');
  await player.getByRole('heading',{name:'Play with a pro',exact:true}).waitFor();
  await player.locator('.dir-card',{hasText:'Rift'}).waitFor();
  assert.equal(await player.locator('#home.sent-open').count(),0);

  // With every time cleared there is nothing to book, only the waitlist.
  await openAvailability(seller);
  await seller.locator('.av-manage summary').click();
  await press(seller,'Clear all times');
  await press(seller,'Confirm clear');
  await seller.locator('.av-empty').waitFor();
  await saveAvailability(seller);
  assert.deepEqual((await detail()).slots,[]);
  assert.deepEqual(await bookings(),[booking]);
  for (const p of [guest,player]) {
    await openPro(p,'View profile');
    await p.getByRole('button',{name:/^Join (the )?waitlist$/i}).waitFor();
    assert.equal(await p.getByRole('button',{name:'Choose a time',exact:true,disabled:false}).count(),0);
    assert.equal(await p.locator('[name=dir-slot]').count(),0);
    assert.doesNotMatch(await p.locator('.carbon-pro').textContent(),/\d{1,2}:\d{2}\s*[ap]\.?m/i);
  }
  await api(player,'request',{coachId:listed.id,offerId:idOf(match),slot:third},409);
  await player.getByRole('button',{name:/^Join (the )?waitlist$/i}).click();
  await player.getByText(/On the waitlist/i).first().waitFor();
  assert.equal((await detail(player)).waitlisted,true);
  assert.deepEqual((await api(player,'notices')).notices,[]);

  // New times reopen booking and alert the waitlist.
  await openAvailability(seller);
  await seller.click('#coach-add-slot');
  await seller.fill('#av-start',localInput(reopened));
  await seller.click('#av-apply');
  await saveAvailability(seller);
  const {unseen,notices}=await api(player,'notices');
  assert.equal(unseen,1);
  assert.deepEqual(notices.map(n=>[n.kind,n.coach,n.tag]),[['slot_open',listed.id,'Rift']]);
  await player.goto(base);
  await press(player,'Bookings');
  await player.locator('section[aria-label=Notices]').getByRole('button',{name:'View',exact:true}).click();
  await card(player,match).waitFor();
  await press(player,'Back');
  await player.locator('.dir-top').waitFor();
  assert.equal(await player.locator('#home.pro-open').count(),0);
  await openPro(guest,'Book ₹799');
  await chooseTime(guest);
  assert.deepEqual(await offered(guest),[reopened]);
  assert.equal((await bookings()).length,1);
  assert.deepEqual(errors,[]);
  console.log('Passed the pro profile, offer choice, prices, provider times, booking, availability changes and permissions, cleared times, waitlist and notices.');
} finally {
  await browser.close();
}
