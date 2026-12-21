// Two-profile marketplace walk-through through the real UI. Run against a disposable database only:
//   AEGIS_UI_BASE=http://127.0.0.1:4199 AEGIS_UI_ADMIN="<command that runs aegis.exe with that DB>" node tests/market-ui.mjs
// AEGIS_UI_HEADED=1 shows both browser windows (AEGIS_UI_CHANNEL=chrome uses installed Chrome). Screenshots go to AEGIS_UI_SHOTS when set.
import assert from 'node:assert/strict';
import {execSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from 'playwright';

const base=process.env.AEGIS_UI_BASE??'http://127.0.0.1:4198';
const adminCmd=process.env.AEGIS_UI_ADMIN;
assert.ok(adminCmd,'AEGIS_UI_ADMIN must run aegis.exe against the disposable database');
const shots=process.env.AEGIS_UI_SHOTS;
if (shots) mkdirSync(shots,{recursive:true});
const admin=(op,tag)=>execSync(`${adminCmd} "${op} ${tag}"`,{stdio:'pipe'}).toString();
const run=randomUUID().slice(0,6);
const browser=await chromium.launch({channel:process.env.AEGIS_UI_CHANNEL||undefined,headless:process.env.AEGIS_UI_HEADED!=='1',slowMo:process.env.AEGIS_UI_HEADED==='1'?120:0});
let step=0;
const snap=async(p,name)=>{ if (shots) await p.screenshot({path:join(shots,`${String(++step).padStart(2,'0')}-${name}.png`),fullPage:true}); };
const local=s=>{const d=new Date(s*1000);const z=n=>String(n).padStart(2,'0');return `${d.getFullYear()}-${z(d.getMonth()+1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;};

async function profile(goal,handle) {
  const ctx=await browser.newContext({viewport:{width:393,height:820}});
  const p=await ctx.newPage();
  p.setDefaultTimeout(8000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('dialog',d=>{errors.push('dialog: '+d.message());d.dismiss();});
  await p.goto(base);
  for (const value of [goal,'focused','evening']) { await p.click(`input[value=${value}]`); await p.click('#submit'); }
  await p.fill('#handle',handle);
  await p.click('#submit');
  await p.click('nav [data-view=coaches]');
  await p.getByRole('button',{name:'Sign in',exact:true}).first().click();
  await p.getByRole('button',{name:'Create an account'}).click();
  await p.fill('input[name=username]',handle);
  await p.fill('input[name=password]',randomUUID());
  await p.fill('input[name=birthDate]','1995-05-05');
  await p.check('input[name=acceptTerms]');
  await p.getByRole('button',{name:'Create account'}).click();
  assert.ok(await p.locator('.account-form').getByRole('button',{name:'Continue',exact:true}).isDisabled());
  await p.getByLabel('I saved them').check();
  await p.locator('.account-form').getByRole('button',{name:'Continue',exact:true}).click();
  await p.locator('.market-bar').getByText('@'+handle).waitFor();
  const api=async(action,params={})=>{const r=await p.request.post(base+'/api/market',{data:{action,...params}});return {status:r.status(),body:await r.json().catch(()=>null)};};
  return {ctx,p,api,errors,handle};
}

try {
  const coach=await profile('teach','Nova'+run);
  const player=await profile('coach','Sky'+run);
  await snap(player.p,'player-empty-directory');
  const listingForCoach=async()=> (await player.api('browse')).body.coaches.find(c=>c.tag===coach.handle);
  assert.equal(await listingForCoach(),undefined);

  // Coach fills the application form, sees validation, previews, submits.
  const c=coach.p;
  await c.getByRole('button',{name:'Seller tools'}).first().click();
  await c.locator('.seller-tabs').getByRole('button',{name:'Profile',exact:true}).click();
  await c.getByRole('button',{name:'Preview profile'}).click();
  await c.getByText('Please fix these before continuing:').waitFor();
  await snap(c,'coach-validation');
  const slot=Math.ceil(Date.now()/3600000)*3600+86400;
  await c.fill('#coach-game','Practice Arena');
  await c.fill('#coach-language','English');
  await c.fill('#coach-specialty','Aim and crosshair placement');
  await c.fill('#coach-bio','<b>Calm</b> VOD reviews for new players.');
  await c.fill('#coach-achievement','Regional finalist');
  await c.locator('.seller-tabs').getByRole('button',{name:'Availability'}).click();
  await c.fill('#coach-slot-0',local(slot));
  await c.click('#coach-add-slot');
  await c.fill('#coach-slot-1',local(slot+7200));
  await c.getByRole('button',{name:'Preview profile'}).click();
  await c.getByText('Check your profile').waitFor();
  await snap(c,'coach-preview');
  await c.getByRole('button',{name:'Publish profile'}).click();
  await c.getByRole('button',{name:'Add offer'}).click();
  await c.fill('input[name=title]','Solo session');
  await c.selectOption('select[name=game]','other');
  await c.fill('input[name=price]','400');
  await c.getByText('You receive ₹340 after 15% commission').waitFor();
  await c.getByRole('button',{name:'Save offer'}).click();
  await c.getByRole('heading',{name:'Solo session'}).waitFor();
  await snap(c,'coach-submitted');
  const listing=await listingForCoach();
  assert.equal(listing.tag,coach.handle);
  assert.equal(listing.verified,false);
  assert.equal(listing.evidence,undefined,'evidence must stay private');
  admin('verify',coach.handle);

  // Player browses, opens the listing, requests both times.
  const p=player.p;
  await p.getByRole('button',{name:'Coaches',exact:true}).first().click();
  await p.locator('.dir-card').filter({hasText:coach.handle}).waitFor();
  await p.locator('.dir-card').filter({hasText:coach.handle}).locator('.verified').waitFor();
  const excerpt=p.locator('.dir-card').filter({hasText:coach.handle}).locator('.dir-excerpt');
  assert.equal(await excerpt.textContent(),'<b>Calm</b> VOD reviews for new players.');
  assert.equal(await excerpt.locator('b').count(),0,'card bio must render as text');
  assert.equal(await p.locator('.dir-bio').count(),0);
  await p.locator('.dir-card').filter({hasText:coach.handle}).getByText('0 sessions completed').waitFor();
  await snap(p,'player-directory');
  for (const index of [0,1]) {
    await p.locator('.dir-card').filter({hasText:coach.handle}).click();
    assert.equal(await p.locator('.dir-bio').textContent(),'<b>Calm</b> VOD reviews for new players.','bio must render as text');
    await p.getByRole('button',{name:'Book a session',exact:true}).click();
    await p.getByText('Times in your local timezone').waitFor();
    await p.getByText('Aegis service fee (5%)',{exact:true}).waitFor();
    assert.equal(await p.locator('.dir-bill .dir-between').filter({hasText:'service fee'}).locator('strong').textContent(),'₹20');
    assert.equal(await p.locator('.dir-total strong').textContent(),'₹420');
    await p.getByText('No payment is taken yet.').waitFor();
    // A requested time leaves the directory, so the second pass sees one time left.
    await p.locator('input[name=dir-slot]').first().waitFor({state:'attached'});
    const date=p.locator('.dir-times select');
    const times=[];
    for (let i=0;i<await date.locator('option').count();i++) {
      await date.selectOption({index:i});
      times.push(...await p.locator('input[name=dir-slot]').evaluateAll(nodes=>nodes.map(n=>Number(n.value))));
    }
    assert.deepEqual(times,[slot,slot+7200].slice(index));
    await date.selectOption({index:0});
    assert.ok(await p.getByRole('button',{name:'Request booking'}).isDisabled());
    await p.locator('input[name=dir-slot]').first().check();
    await snap(p,'player-request-'+index);
    await p.getByRole('button',{name:'Request booking'}).click();
    await p.getByRole('heading',{name:'Booking request sent!'}).waitFor();
    await p.getByRole('button',{name:'View request'}).click();
    await p.getByRole('heading',{name:'Booking details'}).waitFor();
    await p.locator('.request .pending').waitFor();
    const request=(await player.api('mine')).body.requests.find(r=>r.slot===slot+index*7200);
    assert.equal(await p.locator('.request').getAttribute('id'),'coach-request-'+request.id);
    await p.getByRole('button',{name:'Coaches',exact:true}).first().click();
  }
  assert.equal((await coach.api('request',{coachId:listing.id,kind:'solo',slot})).status>=400,true,'coach must not book own listing');

  // Coach accepts the first and declines the second.
  await c.getByRole('button',{name:'Coaches',exact:true}).first().click();
  await c.getByRole('button',{name:'My bookings'}).first().click();
  await c.getByText('Requests to coach you').waitFor();
  await snap(c,'coach-requests');
  const rows=c.locator('li:has(button:text-is("Accept"))');
  assert.equal(await rows.count(),2);
  assert.equal(await rows.getByText('New player',{exact:true}).count(),2);
  await rows.first().getByRole('button',{name:'Accept'}).click();
  await c.getByText('Accepted').first().waitFor();
  await c.locator('li:has(button:text-is("Decline"))').first().getByRole('button',{name:'Decline'}).click();
  await c.getByText('Declined').first().waitFor();
  await snap(c,'coach-decided');

  const mine=(await player.api('mine')).body.requests;
  const declined=mine.find(r=>r.status==='declined');
  const accepted=mine.find(r=>r.status==='accepted');
  assert.ok(declined&&accepted,JSON.stringify(mine));
  assert.equal((await player.api('post',{id:declined.id,text:'hi'})).status,403,'declined session has no chat');
  assert.equal((await player.api('ticket',{id:declined.id})).status,403);
  assert.equal((await player.api('respond',{id:accepted.id,status:'declined'})).status,403,'player cannot decide');

  // Live chat both ways.
  await p.getByRole('button',{name:'My bookings'}).first().click();
  await p.getByText('Sessions you requested').waitFor();
  await snap(p,'player-sessions');
  assert.equal(await p.getByText('Open session chat',{exact:true}).count(),1,'only the accepted session offers chat');
  await p.getByText('Open session chat',{exact:true}).click();
  await c.getByText('Open session chat',{exact:true}).click();
  await p.getByText('No messages yet. Say hello and plan your session.').waitFor();
  const xss='<img src=x onerror=alert(1)> see you at 8';
  await p.fill('#session-chat-input',xss);
  await p.keyboard.press('Enter');
  await c.getByText(xss,{exact:true}).waitFor();
  await c.fill('#session-chat-input','Great, bring a replay');
  await c.keyboard.press('Enter');
  await p.getByText('Great, bring a replay',{exact:true}).waitFor();
  await snap(p,'player-chat');
  await snap(c,'coach-chat');
  assert.equal((await player.api('post',{id:accepted.id,text:'x'.repeat(5000)})).status,400,'overlong message rejected');

  // A recording can be finished immediately without moving the server clock.
  const call=async(who,action,params)=>{
    const result=await who.api(action,params);
    assert.equal(result.status,200,action+' '+(result.body?.error||''));
    return result.body;
  };
  const vod=await call(coach,'offer',{kind:'gameplay_review',title:'Replay practice',game:'other',
    format:'solo',price:500,units:1,turnaround_days:2});
  const {id}=await call(player,'request',{coachId:listing.id,offerId:vod.id});
  await call(coach,'respond',{id,status:'accepted'});
  await call(player,'unit',{id,op:'submit',recording:'https://clips.twitch.tv/PracticeClip'});
  await call(coach,'unit',{id,op:'deliver',feedback:'Check positioning'});
  await call(player,'unit',{id,op:'confirm'});
  for (const page of [p,c]) {
    await page.getByRole('button',{name:'Back to bookings'}).click();
    await page.locator('#coach-request-'+id).getByRole('button',{name:'View booking'}).click();
    await page.getByRole('radiogroup').waitFor();
  }
  const rate=async(page,stars,text)=>{
    const form=page.locator('.session-review');
    await form.getByRole('radio',{name:stars+' stars'}).check();
    await form.locator('textarea').fill(text);
    await form.getByRole('button',{name:'Save',exact:true}).click();
  };
  await rate(p,5,'<b>Helpful</b>');
  await p.getByText(/Your review is saved.*both of you/).waitFor();
  await c.getByRole('button',{name:'Refresh',exact:true}).click();
  await c.getByRole('radiogroup').waitFor();
  assert.equal(await c.getByText('<b>Helpful</b>').count(),0);
  await rate(c,4,'Prepared');
  await c.getByText('<b>Helpful</b>',{exact:true}).waitFor();
  await p.getByRole('button',{name:'Refresh',exact:true}).click();
  await p.getByText('Prepared',{exact:true}).waitFor();
  await snap(p,'revealed-reviews');

  // Proof and the pro decision are independent of verification.
  const tools=async()=>{
    await c.click('nav [data-view=coaches]');
    await c.getByRole('button',{name:'Seller tools'}).click();
  };
  await tools();
  await c.locator('.seller-tabs').getByRole('button',{name:'Verification'}).click();
  await c.getByLabel('Private proof for Aegis staff').fill('Finalist · private replay');
  await c.getByRole('button',{name:'Submit proof'}).click();
  await c.getByText(/Pro status · pending/).waitFor();
  admin('pro-approve',coach.handle);
  await tools();
  await c.locator('.seller-tabs').getByRole('button',{name:'Offers'}).click();
  await c.getByRole('button',{name:'Add offer'}).click();
  await c.selectOption('select[name=kind]','match_pack');
  await c.fill('input[name=title]','Duo practice');
  await c.selectOption('select[name=game]','other');
  await c.selectOption('select[name=format]','duo');
  await c.fill('input[name=units]','3');
  await c.getByRole('button',{name:'Save offer'}).click();
  await c.getByRole('heading',{name:'Duo practice'}).waitFor();
  await p.click('nav [data-view=home]');
  await p.click('#goals [data-goal=pro]');
  await p.getByRole('heading',{name:'Play with a pro'}).waitFor();
  const pro=p.locator('.dir-card').filter({hasText:coach.handle});
  await pro.getByText('Pro',{exact:true}).waitFor();
  await pro.locator('.verified').waitFor();
  await pro.click();
  await p.locator('.offer-card').filter({hasText:'Duo practice'}).click();
  await p.getByText('Play on your own accounts. Account sharing and boosting are not allowed.').waitFor();
  assert.equal(await p.getByText(/private replay/).count(),0);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await snap(p,'pro-booking');

  // Badge revocation and sign-out.
  admin('unverify',coach.handle);
  assert.equal((await listingForCoach()).verified,false);
  assert.equal((await listingForCoach()).pro,true);
  await p.locator('.market-bar').getByRole('button',{name:'Sign out'}).click();
  await p.getByRole('button',{name:'Sign in',exact:true}).first().waitFor();
  assert.equal((await player.api('me')).body,null,'signed-out me is a guest');
  assert.equal((await player.api('mine')).status,401,'session cookie revoked');
  for (const who of [coach,player]) assert.deepEqual(who.errors,[],who.handle+' page errors');
  console.log('UI flow passed: form validation, preview, immediate publication, pro gating, verify/unverify, request, accept, decline, chat both ways, XSS-as-text, access checks, sign out.');
} finally {
  await browser.close();
}
