// Run against an already started local instance. Uses isolated browser cookies.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch();
const errors=[];
async function player(tag,goal) {
  const p=await browser.newPage({viewport:{width:393,height:800},reducedMotion:'reduce'});
  p.on('pageerror',err=>errors.push(err.message));
  p.setDefaultTimeout(7000);
  await p.goto('http://127.0.0.1:4173/');
  for (const [index,value] of [goal,'focused','evening'].entries()) {
    await p.waitForSelector('#choices input[value='+value+']');
    assert.equal(await p.innerText('#step'),'Step '+(index+1)+' of 4');
    assert.equal(await p.getAttribute('#aegi','src'),'./aegi-'+['play','think','cheer'][index]+'.webp');
    await p.click('input[value='+value+']');
    await p.click('#submit');
  }
  await p.fill('#handle','!');
  await p.click('#submit');
  await p.waitForSelector('#handle[aria-invalid=true]');
  assert.equal(await p.locator('#mascots input').count(),4);
  await p.fill('#handle',tag);
  await p.click('#submit');
  await p.waitForSelector('#welcome');
  assert.match(await p.innerText('#welcome'),new RegExp(tag));
  return p;
}
try {
  const coach=await player('Nova','teach');
  await coach.click('nav [data-view=work]');
  await coach.click('#create-work');
  await coach.fill('#sheet input[name=title]','Watch a replay');
  await coach.fill('#sheet textarea','<b>Untrusted note</b>');
  await coach.click('#sheet form button');
  const code=await coach.inputValue('#sheet textarea[readonly]');
  const p=await player('SkyRunner','coach');
  const click=selector=>p.click(selector);
  const wait=text=>p.getByText(text,{exact:false}).first().waitFor();
  const submit=async()=>{await click('#sheet form button');await p.waitForSelector('#sheet',{state:'hidden'});};
  const layouts=async()=>{
    for (const width of [320,390,768,900,1024,1440]) {
      await p.setViewportSize({width,height:800});
      const layout=await p.evaluate(()=>{
        const nav=document.querySelector('.topline nav').getBoundingClientRect();
        const composer=document.querySelector('#composer')?.getBoundingClientRect();
        return {
          fits:document.documentElement.scrollWidth<=innerWidth,
          navTop:nav.top,navBottom:nav.bottom,
          composerBottom:composer?.bottom,
        };
      });
      assert(layout.fits,'layout '+width);
      if (width<1024) assert.equal(layout.navBottom,800);
      else assert(layout.navBottom<=90);
      if (layout.composerBottom) assert(layout.composerBottom<=(width<1024?layout.navTop:800));
    }
    await p.setViewportSize({width:390,height:800});
  };
  await layouts();
  assert.equal(await p.locator('#goals button[data-goal]').count(),4);
  await click('#next-action-button');
  await p.waitForSelector('nav [data-view=week][aria-current]');
  await layouts();
  await click('#edit-plan');
  await p.fill('#sheet input[name=minutes]','60');
  await submit();
  await wait('60 min');
  await click('#edit-week');
  await p.fill('#sheet input[name=days]','3');
  await p.fill('#sheet input[name=goal]','Fix one habit');
  await submit();
  await click('#weekly-note button');
  await p.waitForSelector('#weekly-note button[aria-pressed=true]');
  await click('nav [data-view=chat]');
  await layouts();
  assert.equal(await p.locator('#prompts button').count(),4);
  assert(await p.isVisible('#chat-log .assistant img'));
  const send=async message=>{
    await p.fill('#composer input',message);
    await click('#composer button');
    await p.waitForFunction(()=>document.querySelector('#composer input').value==='');
  };
  await send('I only have 20 minutes');
  await click('#chat-log button');
  await wait('Plan updated');
  await send('What is next?');
  await click('#new-chat');
  await send('Suggest a drill');
  await click('#new-chat');
  await send('What is my weekly progress?');
  assert(await p.isDisabled('#new-chat'));
  await click('nav [data-view=week]');
  await wait('20 min');
  for (const id of ['warmup','drill','review']) {
    const sel='[data-task='+id+']';
    await click(sel);
    await p.waitForSelector(sel+'[aria-pressed=true]');
  }
  await p.waitForSelector('#week-guide img[src="./aegi-sleep.webp"]');
  await p.locator('#week-info',{hasText:'1 of 3 days'}).waitFor();
  await click('nav [data-view=work]');
  await layouts();
  await click('#import-work');
  await p.fill('#sheet textarea',code);
  await click('#sheet form button');
  await wait('Preview homework');
  assert.equal(await p.locator('#sheet b').count(),0);
  await click('#sheet .primary');
  await p.waitForSelector('.assignment');
  await click('nav [data-view=home]');
  await p.waitForSelector('#next-action');
  assert.equal(await p.innerText('#next-title'),'Watch a replay');
  await click('#next-action-button');
  await click('#sheet .primary');
  await p.waitForSelector('#assignments .assignment.done');
  await p.reload();
  await p.waitForSelector('#welcome');
  await click('nav [data-view=week]');
  await p.locator('#week-info',{hasText:'1 of 3 days'}).waitFor();
  await click('nav [data-view=work]');
  await p.waitForSelector('#assignments .assignment.done');
  await click('nav [data-view=chat]');
  assert(await p.isDisabled('#new-chat'));
  assert.equal(await p.locator('#threads option').count(),3);
  await click('#profile');
  await click('#player-profile');
  await click('#edit');
  await click('#back');
  await click('#return-home');
  await p.waitForSelector('#welcome');
  // Headless Chromium can enforce an OS-level notification block.
  await p.evaluate(()=>Object.defineProperty(window,'Notification',{value:class {static permission='granted';}}));
  await click('#alerts');
  await click('#sheet form input[type=checkbox]');
  await submit();
  await p.waitForSelector('#alerts.active');
  await click('#alerts');
  await click('#sheet form input[type=checkbox]');
  await submit();
  assert.equal(await p.locator('#alerts.active').count(),0);
  // Exercise the marketplace handoff without creating an account or a real booking.
  let signedIn=true;
  const request={id:'sample',coach:'Nova',status:'accepted',kind:'solo',price:100,player_fee:5,
    slot:Math.floor(Date.now()/1000)+3600};
  await p.route('**/api/market',route=>{
    const {action}=route.request().postDataJSON();
    if (action==='logout') signedIn=false;
    const responses={
      me:signedIn?{username:'SkyRunner',adult:true}:null, mine:{requests:[request]},
      browse:{coaches:[]}, recovery_status:{remaining:1}, devices:{devices:[]}, logout:{},
    };
    return route.fulfill({contentType:'application/json',body:JSON.stringify(action in responses?responses[action]:{})});
  });
  await click('nav [data-view=home]');
  await p.waitForFunction(()=>document.querySelector('#next-title').textContent==='Session with Nova');
  await click('#next-action-button');
  await p.waitForSelector('#market #coach-request-sample');
  await click('#profile');
  await click('#manage-account');
  await p.waitForSelector('#market .account-safety');
  await click('#profile');
  await click('#sign-out');
  await p.locator('#market .market-bar').getByText('Sign in',{exact:true}).waitFor();
  assert.equal(signedIn,false);
  await click('#profile');
  await click('#manage-account');
  await p.waitForSelector('#market input[name=username]');
  assert.deepEqual(errors,[]);
  console.log('Passed onboarding, planning, week, homework, chat limits, persistence and reminder toggle.');
} finally {await browser.close();}
