// Run only via scripts/check-market.ps1 -Test booking-ui on its disposable server, payments off.
// Fits the default budget: 2 registrations and fewer than 60 writes.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdirSync} from 'node:fs';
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
if (shots) mkdirSync(shots,{recursive:true});
const browser=await chromium.launch({channel:process.env.AEGIS_UI_CHANNEL||undefined});
const errors=[];

async function page(width,height) {
  const p=await browser.newPage({viewport:{width,height},deviceScaleFactor:shots?2:1,hasTouch:width<600,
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

// 12 days in India time that always cross into a new month.
const HOUR=3600, DAY=86400, IST=19800;
const today=Math.floor((Date.now()/1000+IST)/DAY);
const month=day=>new Date(day*DAY*1000).getUTCMonth();
let start=today+2;
while (month(start)===month(start+11)) start++;
const calendar=hours=>Array.from({length:12},(_,i)=>hours.map(hour=>(start+i)*DAY-IST+hour*HOUR));
const sparse=calendar([9,22]);
const busy=calendar([11,12,13,14,15,16,17,18,19,20]);
const lastDay=busy.at(-1), lastSlot=lastDay.at(-1);

const match={kind:'match_pack',title:'One match together',game:'valorant',format:'duo',units:1,price:761,valid_days:90,
  focus:['game_sense'],description:'One match with live comms on our own accounts.'};
const form=p=>p.locator('#home.booking-open #market form.dir-request.carbon-booking');
const submit=p=>form(p).locator('[type=submit]');
const jump=(p,index)=>form(p).locator('.dir-times select').selectOption({index});
const input=(p,slot)=>form(p).locator('[name=dir-slot][value="'+slot+'"]');

async function openBooking(p) {
  await p.goto(base);
  await p.locator('.xp-book').click();
  await p.locator('.carbon-pro').waitFor();
  await p.getByRole('button',{name:'Choose a time',exact:true}).click();
  await form(p).waitFor();
}
const state=p=>form(p).evaluate(el=>{
  const slots=[...el.querySelectorAll('[name=dir-slot]')];
  return {
    day:el.querySelector('.dir-times select').selectedIndex,
    pressed:el.querySelectorAll('.bk-day[aria-pressed=true]').length,
    slots:slots.map(slot=>Number(slot.value)),
    picked:slots.filter(slot=>slot.checked).map(slot=>Number(slot.value)),
    ready:!el.querySelector('[type=submit]').disabled,
  };
});
// Only the chosen day's times are in the form, in order, with nothing picked.
async function unpicked(p,days,day) {
  assert.deepEqual(await state(p),{day,pressed:1,slots:days[day],picked:[],ready:false});
  assert.equal(await form(p).locator('.bk-selected').textContent(),'');
}
async function fits(p) {
  const {width}=p.viewportSize();
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  // A clipped container can hide overflow from the document width.
  const outside=await form(p).locator('.bk-time,[type=submit],.dir-total').evaluateAll(list=>list.filter(el=>{
    const box=el.getBoundingClientRect();
    return !box.width || box.left<0 || box.right>innerWidth;
  }).length);
  assert.equal(outside,0,'controls outside a '+width+'px screen');
}
// The calendar jump must also bring the matching day button into view.
const dayInView=p=>p.waitForFunction(()=>{
  const box=document.querySelector('.carbon-booking .bk-day[aria-pressed=true]')?.getBoundingClientRect();
  return box && box.width>0 && box.left>=0 && box.right<=innerWidth;
});
async function everyDay(p,days) {
  assert.equal(await form(p).locator('.dir-times select option').count(),days.length);
  for (let i=0;i<days.length;i++) {
    await jump(p,i);
    await unpicked(p,days,i);
  }
  await dayInView(p);
}
async function changeDay(p,days) {
  const {day}=await state(p);
  await form(p).locator('.bk-day[aria-pressed=false]').first().click();
  const next=(await state(p)).day;
  assert.notEqual(next,day);
  await unpicked(p,days,next);
  await jump(p,day);
  await unpicked(p,days,day);
}
async function shot(p,name) {
  if (!shots) return;
  await p.evaluate(()=>{document.activeElement?.blur();window.scrollTo(0,0);return document.fonts.ready.then(()=>{});});
  await p.screenshot({path:join(shots,name+'.png'),fullPage:true,animations:'disabled'});
}
const sent=p=>p.locator('#home.sent-open #market section.carbon-booking.carbon-sent');
const plain=text=>text.replace(/\s+/g,' ').trim();
const read=async locator=>plain(await locator.textContent());

// What every unpaid request shows. The pro has not agreed to anything yet.
async function pendingReceipt(p,{kicker,total,more}) {
  const screen=sent(p);
  await screen.getByRole('heading',{name:'Request sent',exact:true}).waitFor();
  assert.ok(await screen.locator('h2').evaluate(el=>el===document.activeElement),'the heading takes focus');
  assert.equal(await p.locator('form.dir-request, #home.booking-open').count(),0);
  assert.equal((await read(screen.locator('.bk-kicker'))).toLowerCase(),kicker.toLowerCase());
  assert.equal(await read(screen.locator('.rs-wait')),'Waiting for Rift to accept.');
  assert.deepEqual((await screen.locator('.rs-steps .rs-label').allTextContents()).map(plain),['Sent','Pending','Confirmed']);
  assert.deepEqual(await screen.locator('.rs-steps > li').evaluateAll(list=>list.map(li=>li.getAttribute('aria-current'))),
    [null,'step',null]);
  assert.match(await read(screen.locator('.rs-ticket h3')),/\bRift\b/);
  assert.equal(await screen.locator('.rs-ticket h3 use[href="#i-verified"]').count(),1);
  assert.equal(await read(screen.locator('.rs-total strong')),total);
  assert.equal(await read(screen.locator('.rs-unpaid')),'No payment taken.');
  // Chat is only explained here. There is nothing to open.
  assert.equal(await read(screen.locator('.rs-lock')),'Chat opens if Rift accepts.');
  assert.equal(await screen.getByRole('link').count(),0);
  assert.equal(await screen.getByRole('button',{name:/chat/i}).count(),0);
  assert.equal(await read(screen.locator('.rs-more')),more);
}
async function sentFits(p) {
  const {width}=p.viewportSize();
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  const problems=await sent(p).evaluate(root=>{
    const found=[];
    for (const name of ['.bk-logo','.rs-close','h2','.rs-wait','.rs-steps > li','.rs-label','.rs-ticket','.rs-ticket h3',
      '.rs-game','.rs-slot > span','.rs-review','.rs-total strong','.rs-unpaid','.rs-lock','.rs-view','.rs-more']) {
      for (const el of root.querySelectorAll(name)) {
        const box=el.getBoundingClientRect();
        if (!box.width || !box.height || box.left<-.5 || box.right>innerWidth+.5) found.push(name+' is off screen');
        if (name!=='.bk-logo' && el.scrollWidth>el.clientWidth+1 && el.clientWidth) found.push(name+' is clipped');
        if (el.matches('button') && (box.height<43.5 || box.width<43.5)) found.push(name+' is too small to tap');
      }
    }
    return found;
  });
  assert.deepEqual(problems,[],'request sent at '+width+'px');
}
// The seller replaces every published time from the bulk editor on a phone.
async function publishBusy(p,unchanged) {
  const date=day=>new Date(day*DAY*1000).toISOString().slice(0,10);
  const last=date(start+11);
  let saves=0;
  // Only requests made by the page itself are counted, not the api() helper's.
  p.on('request',request=>{if (request.postData()?.includes('availability_save')) saves++;});
  await p.goto(base);
  await p.locator('.xp-book').click();
  await p.locator('.carbon-pro').getByRole('button',{name:'Edit availability',exact:true}).click();
  const editor=p.locator('.availability .av-form');
  await editor.locator('.av-manage summary').click();
  await editor.getByRole('button',{name:'Clear all times',exact:true}).click();
  await editor.getByRole('button',{name:'Confirm clear',exact:true}).click();
  await editor.locator('#coach-add-slot').click();
  await editor.locator('#coach-bulk summary').click();
  for (const [name,value] of [['from',date(start)],['to',last],['first','11:00'],['last','20:00']]) {
    await editor.locator('#coach-bulk-'+name).fill(value);
  }
  await editor.locator('#coach-bulk-add').click();
  await editor.locator('#coach-bulk-note').filter({hasText:'Added 120 times. Not saved yet.'}).waitFor();

  const lastDay=editor.locator('[data-day="'+last+'"]');
  for (let i=0;i<2 && !await lastDay.count();i++) await editor.getByRole('button',{name:'Next week'}).click();
  await lastDay.click();
  assert.equal(await lastDay.getAttribute('aria-pressed'),'true');
  assert.equal(await editor.locator('.av-row').count(),10);
  assert.deepEqual(await editor.locator('.av-row time').evaluateAll(list=>list.map(t=>t.getAttribute('datetime'))),
    Array.from({length:10},(_,i)=>last+'T'+(11+i)+':00'));

  for (const width of [320,481,390]) {
    await p.setViewportSize({width,height:844});
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
    const outside=await editor.locator('input:visible,select:visible,button:visible').evaluateAll(list=>list.filter(el=>{
      const box=el.getBoundingClientRect();
      return !box.width || box.left<0 || box.right>innerWidth;
    }).length);
    assert.equal(outside,0,'availability controls outside the '+width+'px screen');
  }
  await shot(p,'05-Availability-mobile');

  assert.equal(saves,0,'times were sent before saving');
  await unchanged();
  await editor.locator('#coach-save-times').click();
  await editor.getByText('Availability saved.').waitFor();
  assert.equal(saves,1);
}

try {
  const seller=await page(390,844), player=await page(390,844), guest=await page(1440,900);
  await register(seller,'Rift');
  await register(player,'Aman');
  await api(seller,'apply',{game:'VALORANT',language:'English, Hindi',specialty:'Duelist & entry',
    bio:'I queue with you and call the plays.',achievement:'Radiant, regional finalist',slots:[]});
  admin('verify','Rift');
  await api(seller,'pro_apply',{proof:'Regional final bracket and ranked profile.'});
  admin('pro-approve','Rift');
  const {id:offerId}=await api(seller,'offer',match);
  const save=(slots,status)=>api(seller,'availability_save',{username:'Rift',slots},status);
  const [{id:coachId}]=(await api(guest,'browse',{kind:'match_pack'})).coaches;
  const published=async()=>(await api(guest,'detail',{coachId})).slots;
  const bookings=async()=>(await api(player,'mine')).requests;

  // Two times a day, on a phone and on desktop.
  await save(sparse.flat());
  assert.deepEqual(await published(),sparse.flat());
  for (const [p,label] of [[player,'mobile'],[guest,'desktop']]) {
    await openBooking(p);
    await unpicked(p,sparse,0);
    assert.ok(await form(p).evaluate(el=>el.contains(document.activeElement)),'the form takes focus');
    const text=await form(p).textContent();
    for (const value of ['Rift',match.title,'No payment is taken now.']) assert.ok(text.includes(value),label+' is missing '+value);
    assert.match(text,/time zone/i);
    assert.match(text,/IST|GMT\+5:30/);
    const service=form(p).locator('.dir-bill .dir-between').filter({hasText:'Service fee (5%)'});
    assert.equal(await service.locator('strong').textContent(),'₹38');
    assert.equal(await form(p).locator('.dir-bill .dir-total strong').textContent(),'₹799');
    await everyDay(p,sparse);
    await jump(p,0);
    await input(p,sparse[0][1]).check();
    assert.deepEqual((await state(p)).picked,[sparse[0][1]]);
    assert.ok(await submit(p).isEnabled());
    await fits(p);
    await shot(p,'05-Booking-'+label);
  }
  await guest.getByRole('button',{name:'Back to profile',exact:true}).click();
  await guest.locator('.carbon-pro').waitFor();
  assert.equal(await guest.locator('#home.booking-open').count(),0);

  // The publishing limit is 900 times in total.
  const hourly=Array.from({length:901},(_,i)=>(today+1)*DAY-IST+i*HOUR);
  await save(hourly,400);
  await save(hourly.slice(0,900));
  assert.deepEqual(await published(),hourly.slice(0,900));

  // The player still has a time selected that the pro has now removed.
  await publishBusy(seller,async()=>assert.deepEqual(await published(),hourly.slice(0,900)));
  assert.deepEqual(await published(),busy.flat());
  await submit(player).click();
  await form(player).locator('[role=alert]').filter({hasText:/open time/i}).waitFor();
  for (const slot of [sparse[0][1],lastSlot+HOUR,lastSlot-HOUR/2]) {
    await api(player,'request',{coachId,offerId,slot},409);
  }
  assert.deepEqual(await bookings(),[]);
  await form(player).getByRole('button',{name:'Refresh times',exact:true}).click();
  await form(player).locator('[role=alert]').filter({hasText:'Times refreshed.'}).waitFor();
  await unpicked(player,busy,0);

  // Ten times a day. All 120 can be reached, and changing day clears the choice.
  for (const [p,label] of [[player,'mobile'],[guest,'desktop']]) {
    await openBooking(p);
    await unpicked(p,busy,0);
    const strip=form(p).locator('.bk-days');
    await form(p).getByRole('button',{name:'Later dates'}).click();
    await p.waitForFunction(()=>document.querySelector('.bk-days').scrollLeft>0);
    await form(p).getByRole('button',{name:'Earlier dates'}).click();
    await p.waitForFunction(()=>document.querySelector('.bk-days').scrollLeft===0);
    await strip.locator('.bk-day').first().press('End');
    await p.keyboard.press('Enter');
    await unpicked(p,busy,11);
    await everyDay(p,busy);
    await input(p,lastSlot).check();
    assert.ok(await submit(p).isEnabled());
    await changeDay(p,busy);
    await form(p).locator('.bk-time').nth(4).click();
    assert.deepEqual((await state(p)).picked,[lastDay[4]]);
    assert.equal(await form(p).locator('.bk-selected').getAttribute('datetime'),new Date(lastDay[4]*1000).toISOString());
    const cols=await form(p).locator('.bk-time').evaluateAll(list=>new Set(list.map(el=>el.getBoundingClientRect().left)).size);
    assert.equal(cols,label==='mobile'?2:5);
    await fits(p);
    await shot(p,'05-Booking-busy-'+label);
  }

  // Every time can be tapped on both phone sizes.
  for (const width of [320,390]) {
    await player.setViewportSize({width,height:width===320?700:844});
    await jump(player,0);
    await jump(player,busy.length-1);
    await dayInView(player);
    await fits(player);
    const times=form(player).locator('.bk-time');
    assert.equal(await times.count(),10);
    for (let i=0;i<10;i++) {
      assert.ok((await times.nth(i).boundingBox()).height>=44,'time is too small to tap');
      await times.nth(i).tap();
      assert.deepEqual((await state(player)).picked,[lastDay[i]]);
    }
  }

  // Guests are asked to sign in. The player's request is for the last day.
  await submit(guest).click();
  await form(guest).locator('[role=alert]').getByText('Sign in to book').waitFor();
  assert.deepEqual(await bookings(),[]);
  await submit(player).click();
  await pendingReceipt(player,{kicker:'Duo match',total:'₹799',more:'Explore more pros'});
  const receipt=sent(player), slotTime=receipt.locator('time.rs-slot');
  assert.match(await read(receipt.locator('.rs-game')),/^valorant · 60 min$/i);
  assert.equal(await slotTime.getAttribute('datetime'),new Date(lastSlot*1000).toISOString());
  // Browser versions differ on the comma before the year.
  const date=await player.evaluate(slot=>{
    const parts=new Intl.DateTimeFormat('en-IN',{weekday:'short',day:'numeric',month:'short',year:'numeric',
      timeZone:'Asia/Kolkata'}).formatToParts(slot*1000);
    return ['weekday','day','month','year'].map(type=>parts.find(part=>part.type===type).value).join(' ');
  },lastSlot);
  const [shownDate,shownTime,...extra]=(await slotTime.locator(':scope > span').allTextContents()).map(plain);
  assert.deepEqual([shownDate.replaceAll(',',''),shownTime,extra.length],[date,'8:00 PM IST',0]);
  await sentFits(player);
  await shot(player,'06-Request-sent-mobile');
  await player.setViewportSize({width:320,height:700});
  await sentFits(player);
  await player.setViewportSize({width:1440,height:900});
  await sentFits(player);
  await shot(player,'06-Request-sent-desktop');
  await player.setViewportSize({width:390,height:844});
  const [booking,...others]=await bookings();
  assert.equal(others.length,0);
  assert.deepEqual([booking.coach,booking.title,booking.slot,booking.price,booking.player_fee,booking.status],
    ['Rift',match.title,lastSlot,761,38,'pending']);
  assert.deepEqual(await published(),busy.flat().slice(0,-1));

  // View request opens this booking and leaves nothing of the previous screen behind.
  await receipt.getByRole('button',{name:'View request',exact:true}).click();
  const bookingsScreen=player.locator('#home.bookings-open #market section.carbon-booking.carbon-my-bookings');
  await bookingsScreen.getByRole('heading',{name:'My bookings',exact:true}).waitFor();
  const request=bookingsScreen.locator('.mb-list > #coach-request-'+booking.id);
  await request.locator('.mb-toggle[aria-expanded=true]').waitFor();
  assert.equal(await player.locator('.request').count(),1);
  assert.equal(await request.getAttribute('data-status'),'pending');
  assert.equal(await bookingsScreen.locator('.mb-tab[aria-pressed=true]').getAttribute('data-tab'),'pending');
  assert.equal(await read(request.locator('.mb-status.pending')),'Waiting for Rift to accept.');
  assert.match(await read(request.locator('.mb-name')),/^Play with Rift\b/);
  assert.equal(await request.locator('.mb-name use[href="#i-verified"]').count(),1);
  assert.match(await read(request.locator('.mb-game')),/valorant · duo match · 60 min/i);
  const requestTime=request.locator('time.mb-time');
  assert.equal(await requestTime.getAttribute('datetime'),new Date(lastSlot*1000).toISOString());
  const [requestDate,requestClock]=(await requestTime.locator(':scope > span').allTextContents()).map(plain);
  assert.deepEqual([requestDate.replaceAll(',',''),requestClock],[date,'8:00 PM IST']);
  assert.equal(await read(request.locator('.mb-total strong')),'₹799');
  assert.equal(await read(request.locator('.mb-fee')),'Includes ₹38 fee');
  assert.equal(await read(request.locator('.mb-beta')),'No payment taken. Free beta.');
  assert.equal(await read(request.locator('.mb-lock')),'Chat opens if Rift accepts.');
  assert.equal(await read(request.locator('.mb-free')),'Free to cancel until Rift accepts.');
  assert.ok(await request.getByRole('button',{name:'Cancel request',exact:true}).isVisible());
  assert.equal(await request.getByRole('button',{name:'Open session chat'}).count(),0);
  assert.equal(await player.locator('#home.sent-open, #home.booking-open, .carbon-sent').count(),0);
  for (const hidden of ['.market-bar','#home .topline nav']) assert.ok(await player.locator(hidden).isHidden(),hidden+' is still shown');

  // Back returns to Explore, where this player came from.
  await bookingsScreen.getByRole('button',{name:'Back',exact:true}).click();
  await player.locator('#explore .xp-book').waitFor();
  assert.ok(await player.locator('#home').isHidden());
  assert.equal(await player.locator('#home.bookings-open').count(),0);

  // Once the daily limit is reached, that day's other times are shown as full.
  await api(seller,'booking_settings',{max_per_day:1});
  await api(seller,'respond',{id:booking.id,status:'accepted'});
  await openBooking(guest);
  await jump(guest,busy.length-1);
  await unpicked(guest,[...busy.slice(0,-1),lastDay.slice(0,-1)],busy.length-1);
  assert.equal(await form(guest).locator('[name=dir-slot]:enabled').count(),0);
  await jump(guest,0);
  assert.equal(await form(guest).locator('[name=dir-slot]:enabled').count(),10);

  // A gameplay review has no time, so its receipt must not invent one. Close returns to Explore.
  const review={kind:'gameplay_review',title:'Replay feedback',game:'valorant',format:'solo',units:1,price:400,turnaround_days:2};
  await api(seller,'offer',review);
  await player.setViewportSize({width:1440,height:900});
  await player.goto(base);
  await player.locator('.xp-book').click();
  await player.locator('.carbon-pro label.offer-card',{hasText:review.title}).click();
  await player.getByRole('button',{name:'Continue to booking',exact:true}).click();
  await submit(player).click();
  await pendingReceipt(player,{kicker:'Gameplay review',total:'₹420',more:'Explore more coaches'});
  assert.equal(await sent(player).locator('time').count(),0);
  assert.ok(await sent(player).locator('.rs-review').isVisible());
  assert.doesNotMatch(await read(sent(player).locator('.rs-ticket')),/\d:\d{2}|Invalid|1970/);
  await sentFits(player);
  const saved=(await bookings()).find(r=>r.title===review.title);
  assert.deepEqual([saved.slot??null,saved.price,saved.player_fee,saved.status],[null,400,20,'pending']);
  await sent(player).getByRole('button',{name:'Close',exact:true}).click();
  await player.locator('#explore .xp-book').waitFor();
  assert.ok(await player.locator('#home').isHidden());
  assert.equal(await player.locator('#home.sent-open').count(),0);
  assert.deepEqual(errors,[]);
  console.log('Passed booking with 2 and 10 times a day, month change, day switching, prices, phone taps, the 900 limit, removed and full times, guest sign-in, the request and its receipt.');
} finally {
  await browser.close();
}
