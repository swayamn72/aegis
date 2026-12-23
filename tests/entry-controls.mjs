// Run via scripts/check-market.ps1 -Test entry-controls with payments disabled.
// Every area runs even after another fails, so one run lists all broken entry points.
import assert from 'node:assert/strict';
import {account,api,browser,button,errors} from './tryout-fixtures.mjs';

const base='http://127.0.0.1:4198/';
const details={game:'valorant',kind:'need_player',roles:['flex'],rankBand:'high',times:6,public:true};
const failures=[];
const exploreDock=p=>p.locator('#explore .xp-nav');
const recruitDock=p=>p.locator('.carbon-recruit .xp-nav');

async function area(name,run) {
  try {
    await run();
    console.log('PASS '+name);
  } catch (error) {
    failures.push(name);
    console.error('FAIL '+name+'\n  '+error.message);
  }
}
async function shows(locator,message) {
  try {await locator.waitFor({timeout:6000});}
  catch (error) {throw new Error(message+'\n  '+error.message.split('\n')[0]);}
}
// Desktop runs use the keyboard and phone runs use the pointer.
const activate=(control,keyboard)=>keyboard?control.press('Enter'):control.click();

// A fresh load that waits for the page's lookups, so a missing marker is a real result.
async function explore(p) {
  await p.goto(base,{waitUntil:'networkidle'});
  await exploreDock(p).waitFor();
}
async function back(p) {
  await p.goBack();
  await shows(exploreDock(p),'Back returns to Explore');
}
async function twoPosts(p) {
  const {posts}=await api(p,'team_my_posts');
  for (let n=posts.length;n<2;n++) await api(p,'team_post_create',{...details,headline:'Open tryout '+(n+1)});
}

async function atLimit(p) {
  const mine=p.locator('.carbon-recruit .rc-mine');
  await shows(mine,'Post a tryout opens My tryouts when two posts are active');
  await mine.getByText('2 of 2 active posts',{exact:true}).waitFor();
  assert.ok(await mine.getByText('Close a tryout to make room for another.',{exact:true}).isVisible());
  assert.ok(await button(p.locator('.rc-head'),'Post').isDisabled());
  return mine;
}
async function closeThenPost(p,keyboard,headline) {
  await twoPosts(p);
  await explore(p);
  await activate(button(p.locator('#explore'),'Post a tryout'),keyboard);
  const mine=await atLimit(p);
  const first=mine.locator('.rc-post').first();
  await activate(button(first,'Close tryout'),keyboard);
  await activate(button(first,'Confirm close'),keyboard);
  await p.getByText('Tryout closed.',{exact:true}).waitFor();
  await mine.getByText('1 of 2 active posts',{exact:true}).waitFor();
  assert.ok(await mine.locator('.mt-limit').isHidden());
  await activate(button(p.locator('.rc-head'),'Post'),keyboard);

  const form=p.locator('.rc-editor');
  await form.getByRole('checkbox',{name:'Flex',exact:true}).check();
  await form.locator('[name=headline]').fill(headline);
  await activate(button(form,'Post tryout'),keyboard);
  await p.getByText('Tryout posted!',{exact:true}).waitFor();
  await atLimit(p);
  const {posts}=await api(p,'team_my_posts');
  assert.equal(posts.length,2);
  assert.ok(posts.some(post=>post.headline===headline));
  await back(p);
}

// Two failures in a row show that every retry keeps the intent.
async function retryLookup(p,keyboard,arrive) {
  let remaining=2;
  await p.route('**/api/market',route=>{
    if (remaining && route.request().postDataJSON().action==='team_my_posts') {
      remaining--;
      return route.fulfill({status:503,json:{error:'Lookup failed.'}});
    }
    return route.continue();
  });
  try {
    await explore(p);
    await activate(button(p.locator('#explore'),'Post a tryout'),keyboard);
    const screen=p.locator('#market .teammates');
    for (let n=0;n<2;n++) {
      await screen.getByText('Lookup failed.',{exact:true}).waitFor();
      await activate(button(screen,'Try again'),keyboard);
    }
    await arrive();
    assert.equal(remaining,0);
    await back(p);
  } finally {await p.unroute('**/api/market');}
}

// The locator also checks that the accessible name is still exactly "Inbox".
async function marker(dock,shown,name) {
  const inbox=button(dock,'Inbox');
  await shows(inbox,name+' dock keeps the accessible name Inbox');
  try {await inbox.locator('.xp-inbox-activity').waitFor({state:shown?'visible':'hidden',timeout:6000});}
  catch {throw new Error(name+' dock should '+(shown?'show':'clear')+' .xp-inbox-activity');}
  const description=await inbox.evaluate(el=>(el.getAttribute('aria-describedby') || '').split(/\s+/)
    .map(id=>id && document.getElementById(id)?.textContent).filter(Boolean).join(' ').trim() ||
    el.getAttribute('aria-description') || '');
  assert.equal(Boolean(description),shown,name+' dock activity description: "'+description+'"');
}
// Checks both docks before failing, and ends on Recruit.
async function activity(p,shown) {
  const problems=[];
  const check=(dock,name)=>marker(dock,shown,name).catch(error=>problems.push(error.message));
  await explore(p);
  await check(exploreDock(p),'Explore');
  await button(exploreDock(p),'Recruit').click();
  await p.locator('.rc-feed').waitFor();
  await p.locator('.rc-feed .ds-skeleton').waitFor({state:'detached'});
  await check(recruitDock(p),'Recruit');
  assert.equal(problems.length,0,problems.join('\n  '));
}

// The foreground worker can signal a change without sending any player data.
async function refreshMarker(p,dock,name) {
  const reads=[];
  const capture=req=>{
    if (req.url()===base+'api/market') reads.push(req.postDataJSON().action);
  };
  p.on('request',capture);
  try {
    await p.evaluate(()=>navigator.serviceWorker.dispatchEvent(
      new MessageEvent('message',{data:{inboxChanged:true}})));
    await marker(dock,true,name);
    assert.deepEqual(reads.filter(action=>['me','team_invites','team_chats'].includes(action)),['me']);
  } finally {p.off('request',capture);}
}
async function openInbox(p,dock,keyboard) {
  await activate(button(dock,'Inbox'),keyboard);
  const tabs=p.getByRole('group',{name:'Inbox',exact:true});
  await tabs.waitFor();
  assert.equal(await button(tabs,'Incoming').getAttribute('aria-pressed'),'true');
  return tabs;
}

async function requests(p,sender,tag,keyboard) {
  try {
    await activity(p,false);
    await api(sender,'team_invite',{recipient:'Zoya',note:'Scrim tonight?'});
    await refreshMarker(p,recruitDock(p),'Recruit');
    await activity(p,true);
    await openInbox(p,recruitDock(p),keyboard);
    await p.locator('.inbox-request').getByText('@'+tag,{exact:true}).waitFor();
    // Looking at a request does not answer it.
    await back(p);
    await marker(exploreDock(p),true,'Explore');
    await openInbox(p,exploreDock(p),keyboard);
    const request=p.locator('.inbox-request').filter({hasText:'@'+tag});
    await activate(button(request,keyboard?'Decline':'Accept'),keyboard);
    if (keyboard) await p.getByText('No incoming requests yet.',{exact:true}).waitFor();
    else await p.locator('.team-thread').getByText('@'+tag).waitFor();
    await activity(p,false);
  } finally {
    // Leave no pending request behind for the other areas.
    for (const {id} of (await api(p,'team_invites')).incoming) await api(p,'team_respond',{id,status:'declined'});
  }
}

async function messages(p,sender,tag,id,keyboard) {
  try {
    await activity(p,false);
    await explore(p);
    const text='Ready for scrims '+(keyboard?'tomorrow':'today')+'?';
    await api(sender,'team_post',{id,text});
    await refreshMarker(p,exploreDock(p),'Explore');
    await activity(p,true);
    const tabs=await openInbox(p,recruitDock(p),keyboard);
    await activate(button(tabs,'Chats (1 unread)'),keyboard);
    await activate(button(p,'Unread chat with '+tag),keyboard);
    const log=p.getByRole('log',{name:'Messages'});
    await log.getByText(text,{exact:true}).waitFor();
    if (keyboard) {
      const input=p.locator('#session-chat-input');
      await input.fill('See you there');
      await input.press('Enter');
      await log.getByText('See you there',{exact:true}).waitFor();
    }
    await activate(button(p,'Back to chats'),keyboard);
    await button(p.getByRole('group',{name:'Inbox',exact:true}),'Chats').waitFor();
    await activity(p,false);
  } finally {await api(p,'team_messages',{id});}
}

async function training(p,keyboard) {
  await p.goto(base+'?training');
  await p.locator('#welcome:visible,#title:visible').first().waitFor();
  if (await p.locator('#title').isVisible()) {
    for (const value of ['teammates','focused','evening']) {
      await p.click('#choices input[value='+value+']');
      await p.click('#submit');
    }
    await p.fill('#handle','AmanTrains');
    await p.click('#submit');
    await p.locator('#welcome').waitFor();
  }
  const goal=p.locator('#goals [data-goal=teammates]');
  await activate(goal,keyboard);
  await shows(p.locator('.ft-card'),'Training opens Find teammates directly');
  await activate(button(p.locator('.ft-open'),'Back'),keyboard);
  await shows(goal,'Back from Find teammates restores Training');
  await activate(goal,keyboard);
  await activate(button(p.locator('.team-tabs'),'Tryouts'),keyboard);
  await recruitDock(p).waitFor();
  await activate(button(recruitDock(p),'Explore'),keyboard);
  await shows(exploreDock(p),'Training marketplace Explore opens public Explore, not the coach directory');
  assert.ok(!new URL(p.url()).searchParams.has('training'));
  assert.ok(await p.locator('#home').isHidden());
  await button(p.locator('#explore'),'Post a tryout').waitFor();
  await p.goBack();
  await shows(p.locator('#home'),'Back returns to Training');
  assert.ok(new URL(p.url()).searchParams.has('training'));
}

try {
  // Four accounts stay below the default registration limit of five per hour.
  const zoya=await account('Zoya','blue'),nox=await account('Nox','orange'),
    mira=await account('Mira','yellow'),aman=await account('Aman','red');
  const {id}=await api(aman,'team_invite',{recipient:'Zoya'});
  await api(zoya,'team_respond',{id,status:'accepted'});

  for (const [width,height] of [[390,844],[1440,900]]) {
    const keyboard=width===1440, at=' at '+width+'x'+height;
    for (const p of [zoya,nox,mira,aman]) await p.setViewportSize({width,height});
    await area('Two active posts, close one, then post'+at,()=>
      closeThenPost(zoya,keyboard,'Replacement tryout '+width));
    await area('Failed lookup with two active posts'+at,async()=>{
      await twoPosts(zoya);
      await retryLookup(zoya,keyboard,()=>atLimit(zoya));
    });
    await area('Failed lookup with room to post'+at,()=>retryLookup(nox,keyboard,()=>
      shows(nox.getByRole('heading',{name:'New tryout',exact:true}),'Retry still opens New tryout')));
    await area('Incoming request activity'+at,()=>
      requests(zoya,keyboard?mira:nox,keyboard?'Mira':'Nox',keyboard));
    await area('Unread message activity'+at,()=>messages(zoya,aman,'Aman',id,keyboard));
    await area('Training to public Explore'+at,()=>training(aman,keyboard));
  }
  await area('No page errors',()=>assert.deepEqual(errors,[]));
  assert.equal(failures.length,0,failures.length+' failed:\n'+failures.join('\n'));
  console.log('Entry controls passed at 390x844 and 1440x900.');
} finally {
  await browser.close();
}
