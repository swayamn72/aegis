// Run only via scripts/check-market.ps1 -Test my-bookings on its disposable server, payments off.
// Fits the default budget: 3 registrations and fewer than 60 writes.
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
async function api(p,action,body={}) {
  const res=await p.request.post(base+'api/market',{data:{action,...body}});
  const data=await res.json();
  assert.equal(res.status(),200,action+' '+(data.error||''));
  return data;
}
const register=(p,username)=>api(p,'register',{username,password:randomUUID(),birthDate:'1996-05-05',acceptTerms:true});

// 8:30 PM in India, a number of days from today.
const DAY=86400, IST=19800;
const today=Math.floor((Date.now()/1000+IST)/DAY);
const evening=days=>(today+days)*DAY-IST+20.5*3600;
const riftSlot=evening(1), miraSlot=evening(2), laterSlot=evening(3);

const screen=p=>p.locator('#home.bookings-open #market section.carbon-booking.carbon-my-bookings');
const card=(p,id)=>screen(p).locator('#coach-request-'+id);
const toggle=(p,id)=>card(p,id).locator('.mb-toggle');
const tab=(p,key)=>screen(p).locator('.mb-tab[data-tab='+key+']');
const button=(within,name)=>within.getByRole('button',{name,exact:true});
const plain=text=>text.replace(/\s+/g,' ').trim();
const read=async locator=>plain(await locator.textContent());

// The active tab, its cards in order, and the one card that is open.
async function shows(p,key,ids,open) {
  await screen(p).locator('.mb-tab[data-tab='+key+'][aria-pressed=true]').waitFor();
  const state=await screen(p).evaluate(root=>({
    pressed:[...root.querySelectorAll('.mb-tab[aria-pressed=true]')].map(el=>el.dataset.tab),
    cards:[...root.querySelectorAll('.mb-list > li.request')].map(el=>el.id.replace('coach-request-','')),
    open:[...root.querySelectorAll('.mb-toggle[aria-expanded=true]')].map(el=>el.closest('li').id.replace('coach-request-','')),
    panels:[...root.querySelectorAll('.mb-panel')].map(el=>el.closest('li').id.replace('coach-request-','')),
  }));
  const opened=open?[open]:[];
  assert.deepEqual(state,{pressed:[key],cards:ids,open:opened,panels:opened});
}

async function fits(p,width,height) {
  await p.setViewportSize({width,height});
  await p.evaluate(async()=>{await document.fonts.ready;});
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  // A clipped container can hide overflow from the document width.
  const problems=await screen(p).evaluate(root=>{
    const found=[];
    for (const name of ['.mb-back','.bk-logo','.mb-refresh','h2','.mb-tab','.mb-card','.mb-toggle','.mb-name','.mb-price',
      '.mb-game','.mb-status','.mb-time > span','.mb-total strong','.mb-fee','.mb-beta','.mb-lock','.mb-controls button','.mb-free']) {
      const list=root.querySelectorAll(name);
      if (!list.length) found.push(name+' is missing');
      for (const el of list) {
        const box=el.getBoundingClientRect();
        if (!box.width || !box.height || box.left<-.5 || box.right>innerWidth+.5) found.push(name+' is off screen');
        if (name!=='.bk-logo' && el.clientWidth && el.scrollWidth>el.clientWidth+1) found.push(name+' is clipped');
        if (el.matches('button') && (box.height<43.5 || box.width<43.5)) found.push(name+' is too small to tap');
      }
    }
    return found;
  });
  assert.deepEqual(problems,[],'my bookings at '+width+'px');
}

async function shot(p,name) {
  if (!shots) return;
  await p.mouse.move(0,0);
  await p.evaluate(async()=>{
    document.activeElement?.blur();
    window.scrollTo(0,0);
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll('.carbon-my-bookings img')].map(img=>img.decode()));
  });
  // The heading font and every other requested font must be in use, not a fallback.
  await p.waitForFunction(()=>{
    const h2=document.querySelector('.carbon-my-bookings h2'), css=getComputedStyle(h2);
    return document.fonts.status==='loaded' &&
      document.fonts.check([css.fontStyle,css.fontWeight,css.fontSize,css.fontFamily].join(' '),h2.textContent);
  });
  await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  await p.screenshot({path:join(shots,name+'.png'),fullPage:true,animations:'disabled'});
}

// The accepted session is shared by the player and the pro. Use real messages
// and their server timestamps in both responsive captures.
async function conversation(player,rift,id) {
  const chat=player.locator('#home.chat-open .carbon-chat');
  await chat.locator('.status[data-state=live]').waitFor({state:'attached'});
  await chat.locator('.empty').waitFor();
  assert.match(plain(await chat.locator('.sc-who .detail').innerText()),/VALORANT.*8:30 PM IST/);
  assert.equal(await chat.locator('.sc-who use[href="#i-verified"]').count(),1);
  assert.equal(await player.locator('.market-bar').isVisible(),false);
  const input=chat.locator('#session-chat-input');
  const lines=[
    'Hey! What role do you play?',
    'Mostly smokes. I want to work on my comms.',
    'Cool, I’ll play entry. You call the first few rounds.',
    'Deal. Which server?',
    'Mumbai works for me.',
    'Perfect, see you at 8:30!',
  ];
  for (const [i,text] of lines.entries()) {
    if (i%2) {
      await input.fill(text);
      if (i===1) await input.press('Enter');
      else await button(chat,'Send').click();
    } else await api(rift,'post',{id,text});
    await chat.getByText(text,{exact:true}).waitFor();
  }
  assert.deepEqual((await api(rift,'messages',{id})).messages.map(m=>m.text),lines);
  const icons=chat.locator('.sc-avatar img');
  assert.equal(await icons.count(),6);
  const sources=await icons.evaluateAll(async images=>{
    await Promise.all(images.map(i=>i.decode()));
    return images.map(i=>i.src);
  });
  assert.equal(new Set(sources).size,2);
  await player.evaluate(async()=>{document.activeElement.blur();await document.fonts.ready;});
  for (const [width,height] of [[390,844],[1440,900],[320,620]]) {
    await player.setViewportSize({width,height});
    const problems=await chat.evaluate(root=>{
      const issues=[];
      const log=root.querySelector('.log');
      log.scrollTop=log.scrollHeight;
      if (document.documentElement.scrollWidth>innerWidth || root.scrollHeight>innerHeight+1) issues.push('overflow');
      for (const el of root.querySelectorAll('.sc-header,.composer,.back,summary,.send,.sc-avatar,.bubble,.meta,.log,.sc-who')) {
        const b=el.getBoundingClientRect();
        if (!b.width && !b.height) continue;
        if (b.left<-.5 || b.right>innerWidth+.5 || el.scrollWidth>el.clientWidth+1) issues.push(el.className);
        if (el.matches('.composer,.sc-header') && (b.top<0 || b.bottom>innerHeight+.5)) issues.push('outside view');
      }
      for (const msg of root.querySelectorAll('.message')) {
        const a=msg.querySelector('.sc-avatar').getBoundingClientRect();
        const b=msg.querySelector('.bubble').getBoundingClientRect();
        if (msg.classList.contains('mine')?a.left<b.right:a.right>b.left) issues.push('avatar placement');
      }
      return issues;
    });
    assert.deepEqual(problems,[],'chat layout at '+width);
    if (shots && width!==320) {
      await player.mouse.move(0,0);
      const size=width===390?'mobile':'desktop';
      await player.screenshot({path:join(shots,'08-Session-chat-'+size+'.png'),animations:'disabled'});
    }
  }
  await chat.locator('summary').click();
  await chat.getByRole('combobox').waitFor();
  assert.ok(await chat.locator('details[open]').evaluate(menu=>{
    const b=menu.getBoundingClientRect();
    return b.left>=0 && b.right<=innerWidth && b.bottom<=innerHeight+1 &&
      menu.scrollWidth<=menu.clientWidth+1 && [...menu.querySelectorAll('button')].every(el=>el.scrollWidth<=el.clientWidth+1);
  }),'open report and block menu fits the phone');
  await player.keyboard.press('Escape');
  assert.equal(await chat.locator('details[open]').count(),0);
  await input.fill('x'.repeat(1000));
  await input.press('Enter');
  await chat.getByText('x'.repeat(1000),{exact:true}).waitFor();
  assert.ok(await chat.locator('.log').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await player.setViewportSize({width:390,height:844});
}

// Book Rift from Explore, then follow the link on the receipt.
async function bookRift(p,dayIndex,slot) {
  await p.goto(base);
  await p.locator('.xp-book').click();
  await button(p.locator('.carbon-pro'),'Choose a time').click();
  const form=p.locator('#home.booking-open form.dir-request.carbon-booking');
  await form.locator('.dir-times select').selectOption({index:dayIndex});
  await form.locator('[name=dir-slot][value="'+slot+'"]').check();
  await form.locator('[type=submit]').click();
  const receipt=p.locator('#home.sent-open .carbon-sent');
  await receipt.getByRole('heading',{name:'Request sent',exact:true}).waitFor();
  await button(receipt,'View request').click();
  await screen(p).waitFor();
  assert.equal(await p.locator('#home.sent-open, #home.booking-open, .carbon-sent').count(),0);
}

async function pendingDetails(p,id,{title,tag,game,total,fee,slot,verified}) {
  const item=card(p,id);
  assert.equal(await item.getAttribute('data-status'),'pending');
  assert.ok((await read(item.locator('.mb-name'))).startsWith(title));
  assert.equal(await item.locator('.mb-name use[href="#i-verified"]').count(),verified?1:0);
  assert.match(await read(item.locator('.mb-game')),game);
  assert.equal(await read(item.locator('.mb-status')),'Waiting for '+tag+' to accept.');
  assert.equal(await item.locator('time.mb-time').getAttribute('datetime'),new Date(slot*1000).toISOString());
  // Browser versions differ on the comma before the year.
  const date=await p.evaluate(slot=>{
    const parts=new Intl.DateTimeFormat('en-IN',{weekday:'short',day:'numeric',month:'short',year:'numeric',
      timeZone:'Asia/Kolkata'}).formatToParts(slot*1000);
    return ['weekday','day','month','year'].map(type=>parts.find(part=>part.type===type).value).join(' ');
  },slot);
  const [shownDate,shownTime,...extra]=(await item.locator('.mb-time > span').allTextContents()).map(plain);
  assert.deepEqual([shownDate.replaceAll(',',''),shownTime,extra.length],[date,'8:30 PM IST',0]);
  assert.equal(await read(item.locator('.mb-total strong')),total);
  assert.equal(await read(item.locator('.mb-fee')),'Includes '+fee+' fee');
  assert.equal(await read(item.locator('.mb-beta')),'No payment taken. Free beta.');
  // Chat is only explained. There is nothing to open.
  assert.equal(await read(item.locator('.mb-lock')),'Chat opens if '+tag+' accepts.');
  assert.equal(await item.locator('.mb-lock use[href="#i-lock"]').count(),1);
  assert.equal(await item.locator('.mb-controls').getByRole('button',{name:/chat/i}).count(),0);
  assert.equal(await button(item,'Cancel request').count(),1);
  assert.equal(await read(item.locator('.mb-free')),'Free to cancel until '+tag+' accepts.');
}

try {
  const rift=await page(390,844), mira=await page(390,844), player=await page(390,844);
  await register(rift,'Rift');
  await register(mira,'Mira');
  await register(player,'Aman');
  const profile={game:'VALORANT',language:'English, Hindi',specialty:'Duelist & entry',
    bio:'I queue with you and call the plays.',achievement:'Radiant, regional finalist',slots:[]};
  for (const seller of [rift,mira]) await api(seller,'apply',profile);
  admin('verify','Rift');
  await api(rift,'pro_apply',{proof:'Regional final bracket and ranked profile.'});
  admin('pro-approve','Rift');
  const offer={game:'valorant',units:1,valid_days:90};
  await api(rift,'offer',{...offer,kind:'match_pack',title:'Duo match',format:'duo',price:761});
  const {id:miraOffer}=await api(mira,'offer',{...offer,kind:'session',title:'Solo session',format:'solo',price:475});
  await api(rift,'availability_save',{username:'Rift',slots:[riftSlot,laterSlot]});
  await api(mira,'availability_save',{username:'Mira',slots:[miraSlot]});
  const [{id:riftId}]=(await api(player,'browse',{kind:'match_pack'})).coaches;
  const {id:miraId}=(await api(player,'browse',{kind:'session'})).coaches.find(c=>c.tag==='Mira');
  const riftTimes=async()=>(await api(player,'detail',{coachId:riftId})).slots;
  const bookings=async()=>(await api(player,'mine')).requests;
  const statusOf=async id=>(await bookings()).find(r=>r.id===id)?.status;

  // Mira's request is already waiting. Rift's is sent from the app.
  const {id:miraRequest}=await api(player,'request',{coachId:miraId,offerId:miraOffer,slot:miraSlot});
  await bookRift(player,0,riftSlot);
  const saved=await bookings();
  assert.equal(saved.length,2);
  const first=saved.find(r=>r.coach==='Rift');
  assert.deepEqual([first.slot,first.price,first.player_fee,first.status],[riftSlot,761,38,'pending']);

  await shows(player,'pending',[first.id,miraRequest],first.id);
  assert.equal((await read(screen(player).locator('h2'))).toLowerCase(),'my bookings');
  assert.deepEqual((await screen(player).locator('.mb-tab').allTextContents()).map(plain),
    ['Upcoming','Pending','Completed','Cancelled']);
  assert.ok(await player.locator('.market-bar').isHidden(),'the market bar is hidden');
  const riftDetails={title:'Play with Rift',tag:'Rift',game:/^valorant · duo match · 60 min/i,
    total:'₹799',fee:'₹38',slot:riftSlot,verified:true};
  await pendingDetails(player,first.id,riftDetails);
  assert.ok((await read(card(player,miraRequest).locator('.mb-name'))).startsWith('Train with Mira'));
  assert.equal(await read(card(player,miraRequest).locator('.mb-price')),'₹499');
  assert.equal(await read(card(player,miraRequest).locator('.mb-status')),'Waiting for Mira to accept.');

  await fits(player,320,700);
  await fits(player,1440,900);
  await shot(player,'07-My-bookings-desktop');
  await fits(player,390,844);
  await shot(player,'07-My-bookings-mobile');

  // One card is open at a time, and all of them can be closed.
  await toggle(player,first.id).click();
  await shows(player,'pending',[first.id,miraRequest]);
  assert.equal(await read(card(player,first.id).locator('.mb-price')),'₹799');
  await toggle(player,miraRequest).click();
  await shows(player,'pending',[first.id,miraRequest],miraRequest);
  await pendingDetails(player,miraRequest,{title:'Train with Mira',tag:'Mira',game:/^valorant · .*60 min/i,
    total:'₹499',fee:'₹24',slot:miraSlot,verified:false});
  await toggle(player,first.id).click();
  await shows(player,'pending',[first.id,miraRequest],first.id);

  // Nothing is completed yet.
  await tab(player,'completed').click();
  await shows(player,'completed',[]);
  assert.ok(await screen(player).locator('.mb-empty').isVisible());
  assert.ok(await button(screen(player),'Browse coaches').isVisible());
  await tab(player,'pending').click();
  await shows(player,'pending',[first.id,miraRequest],first.id);

  // Cancelling asks first. Keeping the request changes nothing.
  const cancel=button(card(player,first.id),'Cancel request');
  const confirm=button(card(player,first.id),'Confirm cancellation');
  await cancel.click();
  await confirm.waitFor();
  assert.equal(await statusOf(first.id),'pending');
  await button(card(player,first.id),'Keep request').click();
  await cancel.waitFor();
  assert.equal(await confirm.count(),0);
  assert.equal(await statusOf(first.id),'pending');
  assert.deepEqual(await riftTimes(),[laterSlot]);

  // The cancelled card stays open in its new tab, and the time is free again.
  await cancel.click();
  await confirm.click();
  await shows(player,'cancelled',[first.id],first.id);
  assert.equal(await card(player,first.id).getAttribute('data-status'),'cancelled');
  assert.equal(await card(player,first.id).locator('.mb-lock,.mb-free').count(),0);
  assert.equal(await cancel.count(),0);
  assert.doesNotMatch(await read(card(player,first.id)),/Waiting for/);
  assert.deepEqual([await statusOf(first.id),await statusOf(miraRequest)],['cancelled','pending']);
  assert.deepEqual(await riftTimes(),[riftSlot,laterSlot]);
  await tab(player,'pending').click();
  await shows(player,'pending',[miraRequest],miraRequest);

  // Book Rift again, after Mira's time. The link opens that request, not the first card.
  await bookRift(player,1,laterSlot);
  const second=(await bookings()).find(r=>r.coach==='Rift' && r.status==='pending');
  await shows(player,'pending',[miraRequest,second.id],second.id);
  await pendingDetails(player,second.id,{...riftDetails,slot:laterSlot});

  // Refreshing after Rift accepts follows the same booking to Upcoming, where chat opens.
  await api(rift,'respond',{id:second.id,status:'accepted'});
  await button(screen(player),'Refresh').click();
  await shows(player,'upcoming',[second.id],second.id);
  const accepted=card(player,second.id);
  assert.equal(await accepted.getAttribute('data-status'),'accepted');
  assert.equal(await accepted.locator('.mb-lock,.mb-free').count(),0);
  assert.equal(await button(accepted,'Cancel request').count(),0);
  assert.doesNotMatch(await read(accepted),/Waiting for Rift to accept/);
  await accepted.getByRole('button',{name:/open.*chat/i}).click();
  await player.getByRole('heading',{name:'Chat with Rift',exact:true}).waitFor();
  assert.equal(await player.locator('#home.bookings-open, .carbon-my-bookings').count(),0);

  await conversation(player,rift,second.id);

  // Back returns to the same open card.
  await button(player,'Back to bookings').click();
  assert.equal(await player.locator('#home.chat-open').count(),0);
  await shows(player,'upcoming',[second.id],second.id);
  await tab(player,'pending').click();
  await shows(player,'pending',[miraRequest],miraRequest);

  // Back leaves nothing of this screen behind.
  await button(screen(player),'Back').click();
  await player.waitForFunction(()=>!document.querySelector('.carbon-my-bookings, #home.bookings-open'));
  assert.deepEqual(errors,[]);
  console.log('Passed my bookings from the receipt link, prices, dates, tabs, open and closed cards, cancelling, acceptance, chat, 3 screen sizes and Back.');
} finally {
  await browser.close();
}
