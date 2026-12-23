// Run via scripts/check-market.ps1 -Test entry-routes with payments disabled.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {account,api,browser,button,errors,recruit} from './tryout-fixtures.mjs';

const base='http://127.0.0.1:4198/';
const offline='Could not reach the marketplace.';
const password=randomUUID();

async function page(width,height) {
  const p=await browser.newPage({viewport:{width,height},locale:'en-IN',timezoneId:'Asia/Kolkata',reducedMotion:'reduce'});
  p.setDefaultTimeout(10000);
  p.on('pageerror',e=>errors.push(e.message));
  return p;
}
const cold=(p,open)=>p.goto(base+'?open='+open);
// The same message sw.js posts to an open page, received by the listener in web/push.js.
const tapAlert=(p,open)=>p.evaluate(open=>{
  navigator.serviceWorker.dispatchEvent(new MessageEvent('message',{data:{open}}));
},open);

async function inbox(p,tab,route) {
  const shown=await p.locator('.inbox-tabs [aria-pressed=true]').filter({hasText:tab}).waitFor().then(()=>true,()=>false);
  assert.ok(shown,route+' reaches Inbox '+tab);
  if (tab==='Incoming') {
    await p.locator('.inbox-request').getByText('@Sender').waitFor();
    await button(p.locator('.inbox-request'),'Accept').waitFor();
    assert.equal(await p.locator('.team-thread').count(),0);
  } else {
    await button(p.locator('.team-thread'),'Unread chat with Friend').waitFor();
    assert.equal(await p.locator('.inbox-request').count(),0);
  }
  // Nothing about the request, chat or player belongs in the address.
  assert.equal(p.url(),base+'#marketplace');
}
async function back(p) {
  await p.goBack();
  await p.locator('#explore .xp-nav').waitFor();
  assert.equal(await p.locator('.inbox-tabs').count(),0);
  assert.equal(p.url(),base);
}

try {
  const player=await page(390,844);
  await api(player,'register',{username:'Player',password,birthDate:'1996-05-05',acceptTerms:true});
  await api(player,'team_card_save',{game:'valorant',role:'flex',rankBand:'high',times:6,
    vibe:'focused',voice:true,mascot:'red',visible:true});
  const sender=await account('Sender','blue'),friend=await account('Friend','orange');
  await api(sender,'team_invite',{recipient:'Player',note:'Scrims tonight?'});
  const {id}=await api(friend,'team_invite',{recipient:'Player',note:'Duo?'});
  await api(player,'team_respond',{id,status:'accepted'});
  await api(friend,'team_post',{id,text:'Ready when you are'});

  for (const [width,height,signedOut,tab] of [[390,844,'team_chats','Chats'],[1440,900,'teammates','Incoming']]) {
    const at=' at '+width;
    await player.setViewportSize({width,height});

    // Aegis was closed when the alert was tapped.
    await cold(player,'teammates');
    await inbox(player,'Incoming','/?open=teammates'+at);
    await back(player);
    await cold(player,'team_chats');
    await inbox(player,'Chats','/?open=team_chats'+at);
    await back(player);

    // Aegis was already open, first on Explore and then on another marketplace page.
    await tapAlert(player,'team_chats');
    await inbox(player,'Chats','team_chats alert'+at);
    await tapAlert(player,'teammates');
    await inbox(player,'Incoming','teammates alert'+at);
    await back(player);
    await tapAlert(player,'sessions');
    await player.locator('#home.bookings-open').waitFor();
    assert.equal(await player.locator('.inbox-tabs').count(),0);
    await back(player);

    // A failed first load keeps the tab the alert asked for.
    let failing='me';
    const fail=route=>route.request().postDataJSON().action===failing?route.abort():route.continue();
    await player.route('**/api/market',fail);
    await cold(player,'team_chats');
    await player.getByRole('alert').filter({hasText:offline}).waitFor();
    failing='team_invites';
    await button(player,'Try again').press('Enter');
    await player.locator('#market .teammates').getByRole('alert').filter({hasText:offline}).waitFor();
    failing=null;
    await button(player,'Try again').click();
    await inbox(player,'Chats','Retry'+at);
    await player.unroute('**/api/market',fail);

    // Recruit still opens posts. Its Inbox button and the tabs work from the keyboard.
    await recruit(player);
    await player.locator('.rc-feed').waitFor();
    await player.locator('.rc-tabs [aria-pressed=true]').filter({hasText:'Find a team'}).waitFor();
    assert.equal(await player.locator('.inbox-tabs').count(),0);
    assert.equal(await player.title(),'Aegis · Recruit');
    await button(player.locator('.carbon-recruit .xp-nav'),'Inbox').press('Enter');
    await inbox(player,'Incoming','Inbox button'+at);
    assert.equal(await player.evaluate(()=>document.activeElement.textContent),'Incoming');
    await player.keyboard.press('Tab');
    await player.keyboard.press('Tab');
    await player.context().setOffline(true);
    await player.keyboard.press('Enter');
    await player.getByRole('alert').filter({hasText:offline}).waitFor();
    await player.context().setOffline(false);
    await button(player,'Try again').press('Enter');
    await inbox(player,'Chats','Keyboard retry'+at);

    // A signed-out player reaches the same tab after signing in.
    const guest=await page(width,height);
    await cold(guest,signedOut);
    await guest.fill('.account-form input[name=username]','Player');
    await guest.fill('.account-form input[name=password]',password);
    await guest.press('.account-form input[name=password]','Enter');
    await inbox(guest,tab,'Sign-in from /?open='+signedOut+at);
    await back(guest);
    await guest.close();
  }
  assert.deepEqual(errors,[]);
  console.log('Entry routes passed at 390 and 1440 px: cold and open-page alerts, Incoming, Chats, bookings, Back, retry, keyboard, sign-in and Recruit.');
} finally {
  await browser.close();
}
