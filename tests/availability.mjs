// scripts/check-market.ps1 -Test availability. The shared fixture enforces a disposable DB and no payments.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {account,api,browser,button,errors,shots} from './tryout-fixtures.mjs';

const base='http://127.0.0.1:4198/';
// The fixture browser runs in Asia/Kolkata, so every local value here is IST.
const today=new Date(Date.now()+19800000).toISOString().slice(0,10);
const plus=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const seconds=local=>Date.parse(local+':00+05:30')/1000;
// The Wednesday after next, 8 to 14 days away.
const weekday=new Date(today+'T00:00:00Z').getUTCDay();
const wed=plus(today,((3-weekday+7)%7 || 7)+7);
const at=(time,day=wed)=>day+'T'+time;
const four=at('16:00'),five=at('17:00'),seven=at('19:00'),eight=at('20:00');
const nextWeek=at('10:00',plus(wed,7));

try {
  const p=await account('Zoya');
  const screen=p.locator('.availability');
  const days=screen.locator('.av-day');
  const day=value=>screen.locator('.av-day[data-day="'+value+'"]');
  const rows=screen.locator('.av-row');
  const row=value=>rows.filter({has:p.locator('time[datetime="'+value+'"]')});
  const editor=screen.locator('.av-editor');
  const start=screen.locator('#av-start');
  const apply=screen.locator('#av-apply');
  const save=screen.locator('#coach-save-times');
  const savedNote=screen.locator('#coach-times-note').filter({hasText:'Availability saved.'});

  let saves=0,fail=false;
  await p.route('**/api/market',route=>{
    if (route.request().postDataJSON()?.action!=='availability_save') return route.continue();
    saves++;
    if (!fail) return route.continue();
    fail=false;
    return route.fulfill({status:503,json:{error:'Temporarily unavailable'}});
  });

  async function open(role='Coach') {
    await p.goto(base);
    await button(p.locator('#explore .xp-nav'),'Profile').click();
    await button(p.locator('.carbon-account'),role+' dashboard').click();
    await enter();
  }
  async function enter() {
    await button(p.locator('.coach-dashboard'),'Availability').click();
    await days.first().waitFor();
    await save.waitFor();
  }
  async function toDashboard(role='Coach') {
    await button(screen,'Dashboard').click();
    await p.locator('.coach-dashboard').getByRole('heading',{name:role+' dashboard',exact:true}).waitFor();
    assert.equal(await screen.count(),0);
  }
  const shownDays=()=>days.evaluateAll(list=>list.map(x=>x.dataset.day));
  async function checkWeek() {
    const list=await shownDays();
    assert.equal(list.length,7);
    list.forEach((value,i)=>assert.equal(value,plus(list[0],i),'Days are consecutive'));
    return list;
  }
  async function moveWeek(name) {
    const before=await checkWeek();
    const first=plus(before[0],name==='Next week'?7:-7);
    await button(screen,name).click();
    await p.waitForFunction(value=>document.querySelector('.availability .av-day')?.dataset.day===value,first);
    if (await button(screen,name).isEnabled()) assert.ok(await button(screen,name).evaluate(b=>b===document.activeElement));
    return checkWeek();
  }
  async function selected(value) {
    await screen.locator('.av-day[data-day="'+value+'"][aria-pressed=true]').waitFor();
    assert.equal(await screen.locator('.av-day[aria-pressed=true]').count(),1);
    assert.equal(await screen.locator('.av-day[aria-pressed=false]').count(),6);
  }
  async function pick(value) {
    await day(value).click();
    await selected(value);
  }
  async function times(...expected) {
    await p.waitForFunction(want=>[...document.querySelectorAll('.availability .av-row time')]
      .map(x=>x.getAttribute('datetime')).join()===want,expected.join()).catch(async error=>{
      const found=await rows.locator('time').evaluateAll(list=>list.map(x=>x.getAttribute('datetime')));
      throw new Error('Expected '+expected.join()+' but found '+found.join(),{cause:error});
    });
    assert.equal(await rows.count(),expected.length);
    assert.equal(await rows.locator('button.av-edit').count(),expected.length);
    assert.equal(await rows.locator('button.av-remove').count(),expected.length);
  }
  const pending=()=>screen.locator('.av-pending').filter({hasText:/unsaved change/});
  async function clean() {
    await pending().waitFor({state:'hidden'});
    assert.equal(await screen.locator('.av-new:visible').count(),0);
  }
  async function eightIsDraft() {
    await times(four,five,seven,eight);
    await row(eight).locator('.av-new').filter({hasText:/^\s*New\s*$/}).waitFor();
    assert.equal(await screen.locator('.av-new:visible').count(),1);
    await screen.locator('.av-pending').filter({hasText:/^\s*1 unsaved change\s*$/}).waitFor();
  }
  async function openAdd(value) {
    await screen.locator('button.av-add').click();
    await editor.waitFor();
    assert.equal((await start.inputValue()).slice(0,10),value,'New times start on the selected day');
    assert.equal((await apply.textContent()).trim(),'Add time');
  }
  // Reads the server through the api helper, which skips the page route.
  async function published(...expected) {
    const slots=(await api(p,'mine')).application.slots;
    assert.deepEqual([...slots].sort((a,b)=>a-b),expected.map(seconds).sort((a,b)=>a-b));
  }
  async function saveTimes() {
    const before=saves;
    await save.click();
    await savedNote.waitFor();
    assert.equal(saves,before+1,'One save request');
    await clean();
  }

  async function layout(width,height,side) {
    await p.setViewportSize({width,height});
    const {overflow,small,widths}=await screen.evaluate(async root=>{
      await document.fonts.ready;
      await Promise.all([...root.querySelectorAll('img')].map(image=>image.decode()));
      // Let Edge finish restoring the focused field's scroll position after a resize.
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const name=x=>(x.getAttribute('aria-label') || x.textContent.trim() || x.className || x.tagName).slice(0,70);
      return {
        overflow:[document.documentElement,root,...root.querySelectorAll('button,h2,h3,input,.av-row,.av-row *,.av-editor')]
          .filter(x=>{
            const box=x.getBoundingClientRect();
            return x.checkVisibility() && x.clientWidth>1 && (x.scrollWidth>x.clientWidth+1 || box.right>innerWidth+1 || box.left<-1);
          }).map(name),
        // Day widths are checked separately because seven share a 320px screen.
        small:[...root.querySelectorAll('button')].filter(x=>{
          const box=x.getBoundingClientRect();
          return x.checkVisibility() && box.width && (box.height<43.5 || (!x.matches('.av-day') && box.width<43.5));
        }).map(name),
        widths:[...root.querySelectorAll('.av-day')].map(x=>x.getBoundingClientRect().width),
      };
    });
    assert.deepEqual(overflow,[],'Overflow at '+width+': '+overflow.join(', '));
    assert.deepEqual(small,[],'Under 44px at '+width+': '+small.join(', '));
    assert.equal(widths.length,7);
    assert.ok(Math.min(...widths)>=43.5,'Day widths at '+width+': '+widths.join(', '));
    assert.ok(Math.max(...widths)-Math.min(...widths)<=1.5,'Equal days at '+width+': '+widths.join(', '));

    // The end of the page must scroll clear of the fixed dock.
    await p.evaluate(()=>window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'}));
    await p.waitForFunction(()=>scrollY+innerHeight>=document.documentElement.scrollHeight-1);
    const dock=await screen.locator('.xp-nav').boundingBox();
    assert.ok(Math.abs(dock.y+dock.height-height)<=1,'Dock at '+width);
    const end=await screen.evaluate(root=>Math.max(...[...root.querySelectorAll('button,input,select,summary')]
      // Edge can report rectangles for controls inside a closed details element.
      .filter(x=>!x.closest('.xp-nav') && x.checkVisibility()).map(x=>x.getBoundingClientRect().bottom)));
    assert.ok(end<=dock.y+1,'Last control clears the dock at '+width+' ('+end+' vs '+dock.y+')');
    await p.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
    await p.waitForFunction(()=>scrollY===0);
    if (!side) return;

    // The approved view fits from the toolbar to Save, with no stray messages.
    const toolbar=await button(screen,'Dashboard').boundingBox();
    const action=await save.boundingBox();
    assert.ok(toolbar.y>=0,'Toolbar visible at '+width);
    assert.ok(action.y+action.height<=dock.y+1,'Save fits above the dock at '+width);
    const messages=await screen.locator('[role=status],[role=alert]').evaluateAll(list=>list.filter(x=>{
      const box=x.getBoundingClientRect();
      return box.width>1 && box.height>1 && !x.matches('.av-pending') && !x.closest('.av-pending') &&
        !x.querySelector('.av-pending');
    }).map(x=>x.textContent.trim()).filter(Boolean));
    assert.deepEqual(messages,[],'Extra messages at '+width);
    if (shots) {
      await p.mouse.move(0,0);
      await p.screenshot({path:join(shots,'20-Availability-'+side+'.png'),animations:'disabled'});
    }
  }

  const profile=await api(p,'apply',{game:'VALORANT',language:'English',specialty:'Duelist',bio:'Duo practice',
    achievement:'Regional finalist',slots:[four,five,seven,nextWeek].map(seconds)});
  assert.equal(profile.status,'approved');

  // Entry selects the first listed day and shows only its times.
  await open();
  assert.equal(await screen.locator('.xp-nav [aria-current=page]').textContent(),'Profile');
  assert.equal(await p.locator('.seller-tabs:visible,.market-bar:visible,#market-nav:visible').count(),0);
  assert.ok((await checkWeek()).includes(wed));
  await selected(wed);
  await times(four,five,seven);
  assert.match(await row(four).locator('time').innerText(),/\b4(:00)?\s*pm\b/i);
  await clean();

  // Cancel leaves the list alone. Applying a time only changes the draft.
  await openAdd(wed);
  await start.fill(eight);
  await button(screen,'Cancel').click();
  await editor.waitFor({state:'hidden'});
  await times(four,five,seven);
  await clean();
  await openAdd(wed);
  await start.fill(eight);
  await apply.click();
  await editor.waitFor({state:'hidden'});
  await eightIsDraft();
  for (const size of [[390,844,'mobile'],[1440,900,'desktop'],[740,360],[320,720]]) await layout(...size);

  // An overlapping start is rejected in the editor and never joins the draft.
  await openAdd(wed);
  await start.fill(at('16:30'));
  await apply.click();
  await editor.locator('[role=alert]').filter({hasText:/\S/}).waitFor();
  assert.equal(await start.inputValue(),at('16:30'));
  for (const size of [[320,720],[740,360]]) await layout(...size);
  await editor.locator('#coach-bulk summary').click();
  await editor.locator('#coach-bulk-from').waitFor();
  await layout(320,720);
  await p.setViewportSize({width:390,height:844});
  await button(screen,'Cancel').click();
  await editor.waitFor({state:'hidden'});
  await eightIsDraft();

  // Switch days, including an empty one.
  const empty=(await shownDays()).find(value=>value!==wed && value>today);
  await pick(empty);
  await times();
  await screen.locator('.av-empty').waitFor();
  await openAdd(empty);
  await button(screen,'Cancel').click();
  await editor.waitFor({state:'hidden'});
  await pick(wed);
  await eightIsDraft();
  assert.equal(await screen.locator('.av-empty:visible').count(),0);

  // Change weeks and return without losing the draft.
  assert.ok((await moveWeek('Next week')).includes(plus(wed,7)));
  await pick(plus(wed,7));
  await times(nextWeek);
  assert.ok((await moveWeek('Previous week')).includes(wed));
  await pick(wed);
  await eightIsDraft();

  // Look for a week that crosses a month, from the current week up to about six weeks on.
  const crosses=list=>list[0].slice(0,7)!==list[6].slice(0,7);
  let week=await checkWeek();
  while (!crosses(week) && week[0]>today && await button(screen,'Previous week').isEnabled()) {
    week=await moveWeek('Previous week');
  }
  while (!crosses(week) && week[6]<plus(today,45) && await button(screen,'Next week').isEnabled()) {
    week=await moveWeek('Next week');
  }
  const crossed=crosses(week);
  if (crossed) {
    const newMonth=week.find(value=>value.slice(0,7)!==week[0].slice(0,7));
    if (newMonth>today) {
      await pick(newMonth);
      if (newMonth===wed) await eightIsDraft();
      else if (newMonth===plus(wed,7)) await times(nextWeek);
      else await times();
    }
    await layout(320,720);
    await p.setViewportSize({width:390,height:844});
  }
  while (!week.includes(wed)) week=await moveWeek(week[0]>wed?'Previous week':'Next week');
  await pick(wed);
  await eightIsDraft();

  // The draft survives the dashboard and a full reload. Nothing has been sent.
  await toDashboard();
  await enter();
  await pick(wed);
  await eightIsDraft();
  await toDashboard();
  await open();
  await pick(wed);
  await eightIsDraft();
  assert.equal(saves,0,'Drafts never save themselves');
  await published(four,five,seven,nextWeek);

  // A failed save keeps the draft. Retry publishes it.
  fail=true;
  await save.click();
  await screen.getByText('Temporarily unavailable').waitFor();
  assert.equal(saves,1);
  await eightIsDraft();
  assert.ok(await save.isEnabled());
  assert.equal((await save.textContent()).trim(),'Save availability');
  assert.equal(await savedNote.count(),0);
  await published(four,five,seven,nextWeek);
  await saveTimes();
  assert.equal(await screen.getByText('Temporarily unavailable').count(),0);
  await published(four,five,seven,eight,nextWeek);
  await open();
  await selected(wed);
  await times(four,five,seven,eight);
  await clean();

  // An edit may overlap the time it replaces, but no other time.
  const halfFive=at('17:30');
  await row(five).locator('button.av-edit').click();
  await editor.waitFor();
  assert.equal(await start.inputValue(),five);
  assert.equal((await apply.textContent()).trim(),'Update time');
  await start.fill(at('18:30'));
  await apply.click();
  await editor.locator('[role=alert]').filter({hasText:/\S/}).waitFor();
  await start.fill(halfFive);
  await apply.click();
  await editor.waitFor({state:'hidden'});
  await times(four,halfFive,seven,eight);
  await row(halfFive).locator('.av-new').filter({hasText:/^\s*Edited\s*$/}).waitFor();
  await pending().waitFor();
  await published(four,five,seven,eight,nextWeek);
  await saveTimes();
  await published(four,halfFive,seven,eight,nextWeek);

  // Removing a time is also a draft until it is saved.
  await row(seven).locator('button.av-remove').click();
  await times(four,halfFive,eight);
  await pending().waitFor();
  await published(four,halfFive,seven,eight,nextWeek);
  await saveTimes();
  await published(four,halfFive,eight,nextWeek);
  await open();
  await times(four,halfFive,eight);
  await clean();

  // Empty the day. The other week's time is kept, and entry moves to it.
  await screen.locator('.av-manage summary').click();
  await button(screen,'Remove this day').click();
  await button(screen,'Cancel').click();
  await times(four,halfFive,eight);
  await clean();
  await button(screen,'Remove this day').click();
  await layout(320,720);
  await button(screen,'Confirm removal').click();
  await p.setViewportSize({width:390,height:844});
  await times();
  await screen.locator('.av-empty').waitFor();
  await published(four,halfFive,eight,nextWeek);
  await saveTimes();
  await published(nextWeek);
  await open();
  await selected(plus(wed,7));
  await times(nextWeek);

  // An approved Pro reaches the same schedule.
  await api(p,'pro_apply',{proof:'Regional final bracket and ranked profile.'});
  execFileSync(process.env.AEGIS_TEST_BIN ?? 'target/debug/aegis.exe',['pro-approve','Zoya'],{windowsHide:true});
  await open('Pro');
  await selected(plus(wed,7));
  await times(nextWeek);
  await clean();
  await toDashboard('Pro');
  assert.equal(saves,5,'One failed and four successful saves');
  assert.deepEqual(errors,[]);
  console.log('Passed availability at four widths, days, weeks, drafts, overlap, retry, persistence, edit, remove, empty day and Pro access. '+
    (crossed?'Month rollover checked.':'Month rollover not checked: no crossing week in range.'));
} finally {
  await browser.close();
}
