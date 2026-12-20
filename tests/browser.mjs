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
  for (const value of [goal,'focused','evening']) {
    await p.click('input[value='+value+']');
    await p.click('#submit');
  }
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
  const close=()=>click('#dismiss');
  for (const width of [320,393,768,900,1440]) {
    await p.setViewportSize({width,height:800});
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'layout '+width);
  }
  await p.setViewportSize({width:393,height:800});
  await click('#edit-plan');
  await p.fill('#sheet input[name=minutes]','60');
  await submit();
  await wait('60 min');
  await click('nav [data-view=week]');
  await click('#edit-week');
  await p.fill('#sheet input[name=days]','3');
  await p.fill('#sheet input[name=goal]','Fix one habit');
  await submit();
  await click('#weekly-note button');
  await p.waitForSelector('#weekly-note button[aria-pressed=true]');
  await click('nav [data-view=chat]');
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
  await close();
  await click('nav [data-view=home]');
  await wait('20 min');
  for (const id of ['warmup','drill','review']) {
    const sel='[data-task='+id+']';
    await click(sel);
    await p.waitForSelector(sel+'[aria-pressed=true]');
  }
  await click('nav [data-view=week]');
  await wait('1 of 3 days');
  await click('nav [data-view=work]');
  await click('#import-work');
  await p.fill('#sheet textarea',code);
  await click('#sheet form button');
  await wait('Preview homework');
  assert.equal(await p.locator('#sheet b').count(),0);
  await click('#sheet .primary');
  await p.waitForSelector('.assignment');
  await click('.assignment');
  await click('#sheet .primary');
  await wait('Done 20');
  await p.reload();
  await p.waitForSelector('#welcome');
  await click('nav [data-view=week]');
  await wait('1 of 3 days');
  await click('nav [data-view=work]');
  await wait('Done 20');
  await click('nav [data-view=chat]');
  assert(await p.isDisabled('#new-chat'));
  assert.equal(await p.locator('#threads option').count(),3);
  await close();
  await click('#profile');
  await click('#edit');
  await click('#back');
  await click('#return-home');
  await p.waitForSelector('#welcome');
  // Headless Chromium can enforce an OS-level notification block.
  await p.evaluate(()=>Object.defineProperty(window,'Notification',{value:class {static permission='granted';}}));
  await click('#alerts');
  await click('#sheet input[type=checkbox]');
  await submit();
  await p.waitForSelector('#alerts.active');
  await click('#alerts');
  await click('#sheet input[type=checkbox]');
  await submit();
  assert.equal(await p.locator('#alerts.active').count(),0);
  assert.deepEqual(errors,[]);
  console.log('Passed onboarding, planning, week, homework, chat limits, persistence and reminder toggle.');
} finally {await browser.close();}
