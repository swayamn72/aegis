// scripts/check-market.ps1 -Test profile-editor. The shared fixture enforces a disposable DB and no payments.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {account,api,browser,button,errors,shots} from './tryout-fixtures.mjs';

const base='http://127.0.0.1:4198/';
// The values in the approved concept. Only the bio starts out different.
const mock={game:'VALORANT',language:'English, Hindi',specialty:'Aim and crosshair placement',
  bio:'I review your duels and build a warm-up around the shots you miss.',
  achievement:'Immortal 3 · Regional finalist'};
const seeded={...mock,bio:'Duo practice'};
const names=Object.keys(mock);
// The fixture browser runs in Asia/Kolkata: 4 PM one day and 5 PM the next.
const tomorrow=(Math.floor(Date.now()/86400000)+1)*86400;
const slots=[tomorrow+37800,tomorrow+86400+41400];

try {
  const p=await account('Zoya');
  // Every dashboard page shares this shell. Only one is mounted at a time.
  const page=p.locator('.carbon-account');
  const screen=p.locator('.profile-editor');
  const form=screen.locator('.pe-form');
  const review=p.locator('.pe-review');
  const field=name=>form.locator('#coach-'+name);
  const heading=name=>page.getByRole('heading',{name,exact:true});
  const draftSaved=()=>screen.getByText('Draft saved on this device.',{exact:true}).waitFor();

  let applies=0,fail=false;
  await p.route('**/api/market',route=>{
    if (route.request().postDataJSON()?.action!=='apply') return route.continue();
    applies++;
    if (!fail) return route.continue();
    fail=false;
    return route.fulfill({status:503,json:{error:'Temporarily unavailable'}});
  });

  async function editorReady(role='Coach') {
    await form.waitFor();
    await heading(role+' profile').waitFor();
    await screen.locator('.pe-status').getByText('Published',{exact:true}).waitFor();
  }
  async function enter(role='Coach') {
    await heading(role+' dashboard').waitFor();
    await button(page,role+' profile').click();
    await editorReady(role);
  }
  async function open(role='Coach') {
    await p.goto(base);
    await button(p.locator('#explore .xp-nav'),'Profile').click();
    await button(page,role+' dashboard').click();
    await enter(role);
  }
  async function shows(expected) {
    const found={};
    for (const name of names) found[name]=await field(name).inputValue();
    assert.deepEqual(found,expected);
  }
  const counts=(...expected)=>form.locator('.count').allTextContents()
    .then(found=>assert.deepEqual(found.map(x=>x.trim()),expected));

  // The api helper skips the page route. detail is what players see.
  const {status}=await api(p,'apply',{...seeded,slots});
  assert.equal(status,'approved');
  const coachId=(await api(p,'mine')).application.id;
  async function published(expected) {
    const {profile}=await api(p,'detail',{coachId});
    assert.deepEqual(Object.fromEntries(names.map(name=>[name,profile[name]])),expected);
    assert.deepEqual((await api(p,'mine')).application.slots,slots,'Published times are unchanged');
  }

  async function preview(expected) {
    await button(screen,'Preview profile').click();
    await reviewReady(expected);
  }
  async function reviewReady(expected) {
    await heading('Check your profile').waitFor();
    const rows=Object.fromEntries(await review.locator('.preview dt').evaluateAll(list=>
      list.map(x=>[x.textContent.trim(),x.nextElementSibling.textContent.trim()])));
    for (const [label,name] of [['Game','game'],['Language','language'],['Specialty','specialty'],
      ['About you','bio'],['Best achievement','achievement']]) assert.equal(rows[label],expected[name]);
    const times=await review.locator('.preview li').allTextContents();
    assert.equal(times.length,slots.length);
    assert.match(times[0],/4:00\s*pm/i);
    assert.match(times[1],/5:00\s*pm/i);
  }
  async function edit() {
    await button(review,'Edit').click();
    await editorReady();
  }

  async function layout(width,height,last,side) {
    await p.setViewportSize({width,height});
    const {overflow,small}=await page.evaluate(async root=>{
      // The heading takes focus so no field shows a focus ring or caret.
      root.querySelector('h2').focus({preventScroll:true});
      await document.fonts.ready;
      await Promise.all([...root.querySelectorAll('img')].map(image=>image.decode()));
      // Let Edge finish restoring the focused field's scroll position after a resize.
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const name=x=>(x.getAttribute('aria-label') || x.id || x.textContent.trim() || x.className || x.tagName).slice(0,70);
      return {
        overflow:[document.documentElement,root,...root.querySelectorAll('button,h2,input,textarea,.errors,.pe-form *,.preview,.preview *')]
          .filter(x=>{
            const box=x.getBoundingClientRect();
            return x.checkVisibility() && x.clientWidth>1 &&
              (x.scrollWidth>x.clientWidth+1 || box.right>innerWidth+1 || box.left<-1);
          }).map(name),
        small:[...root.querySelectorAll('button,input,textarea')].filter(x=>{
          const box=x.getBoundingClientRect();
          return x.checkVisibility() && (box.width<43.5 || box.height<43.5);
        }).map(name),
      };
    });
    assert.deepEqual(overflow,[],'Overflow at '+width+': '+overflow.join(', '));
    assert.deepEqual(small,[],'Under 44px at '+width+': '+small.join(', '));

    // The end of the page must scroll clear of the fixed dock.
    await p.evaluate(()=>window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'}));
    await p.waitForFunction(()=>scrollY+innerHeight>=document.documentElement.scrollHeight-1);
    const dock=await page.locator('.xp-nav').boundingBox();
    assert.ok(Math.abs(dock.y+dock.height-height)<=1,'Dock at '+width);
    const clears=async()=>{
      const box=await last.boundingBox();
      return box.y+box.height<=dock.y+1;
    };
    assert.ok(await clears(),'Last control clears the dock at '+width);
    await p.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
    await p.waitForFunction(()=>scrollY===0);
    if (!side) return;

    assert.ok(await clears(),'The whole form fits above the dock at '+width);
    const [game,language]=[await field('game').boundingBox(),await field('language').boundingBox()];
    assert.ok(Math.abs(game.y-language.y)<=1 && language.x>=game.x+game.width,'Game and Language share a row at '+width);
    if (shots) {
      await p.mouse.move(0,0);
      await p.screenshot({path:join(shots,'21-Coach-profile-'+side+'.png'),animations:'disabled'});
    }
  }

  // The published text fills the form. Editing updates its counter and saves a draft.
  await open();
  assert.equal(await page.locator('.xp-nav [aria-current=page]').textContent(),'Profile');
  assert.equal(await p.locator('.seller-tabs:visible,.market-bar:visible,#market-nav:visible').count(),0);
  await shows(seeded);
  await counts('8/40','14/40','27/60','12/400','30/160');
  await field('bio').fill(mock.bio);
  await counts('8/40','14/40','27/60','66/400','30/160');
  await draftSaved();
  for (const [width,height,side] of [[390,844,'mobile'],[1440,900,'desktop'],[740,360],[320,720]]) {
    await layout(width,height,button(screen,'Preview profile'),side);
  }
  await p.setViewportSize({width:390,height:844});

  // The draft survives the dashboard and a reload, and players still see the old text.
  await button(screen,'Dashboard').click();
  await enter();
  await shows(mock);
  await open();
  await shows(mock);
  await published(seeded);

  // Availability opened here returns here.
  await button(screen,'Edit availability').click();
  await p.locator('.availability .av-day').first().waitFor();
  await button(p.locator('.availability'),'Back').click();
  await editorReady();
  await shows(mock);

  // Blank fields, including spaces only, are named and block the preview.
  await field('specialty').fill('');
  await field('achievement').fill('   ');
  await button(screen,'Preview profile').click();
  const problems=screen.locator('.errors');
  await problems.getByText('Specialty is missing.').waitFor();
  await problems.getByText('Best achievement is missing.').waitFor();
  assert.equal(await review.count(),0);
  await shows({...mock,specialty:'',achievement:'   '});
  await layout(320,720,button(screen,'Preview profile'));
  await field('specialty').fill(mock.specialty);
  await field('achievement').fill(mock.achievement);

  // Preview, go back to change a field, then preview the change.
  await preview(mock);
  assert.equal(await problems.count(),0);
  for (const [width,height] of [[390,844],[1440,900],[740,360],[320,720]]) {
    await layout(width,height,button(review,'Publish profile'));
  }
  await p.setViewportSize({width:390,height:844});
  await edit();
  await shows(mock);
  const changed={...mock,specialty:'Entry timing'};
  await field('specialty').fill(changed.specialty);
  await draftSaved();
  await preview(changed);
  assert.equal(applies,0,'Drafts and previews never publish');
  await published(seeded);

  // A failed publish keeps the text in the preview and the editor.
  fail=true;
  await button(review,'Publish profile').click();
  await page.getByText('Temporarily unavailable').waitFor();
  assert.equal(applies,1);
  await reviewReady(changed);
  await published(seeded);
  await edit();
  await shows(changed);
  await preview(changed);
  await button(review,'Publish profile').click();
  await p.locator('.manage-offers').getByRole('heading',{name:'Manage offers',exact:true}).waitFor();
  assert.equal(applies,2);
  await published(changed);

  // Publishing clears the draft, so a newer published profile is what opens next.
  const newer={...changed,bio:'Updated on another device.'};
  await api(p,'apply',{...newer,slots});
  await open();
  await shows(newer);
  assert.equal(await screen.getByText(/Draft (saved|restored)/).count(),0);

  // Pro approval changes the name, not the profile.
  await api(p,'pro_apply',{proof:'Regional final bracket and ranked profile.'});
  execFileSync(process.env.AEGIS_TEST_BIN ?? 'target/debug/aegis.exe',['pro-approve','Zoya'],{windowsHide:true});
  await open('Pro');
  await shows(newer);
  assert.equal(await heading('Coach profile').count(),0);
  await button(screen,'Dashboard').click();
  await heading('Pro dashboard').waitFor();
  assert.equal(applies,2,'One failed and one successful publish');

  // A different tab publishes while the review is open. Preserve both
  // versions until the coach chooses one, even after a reload.
  await enter('Pro');
  const mine={...newer,game:'My draft'};
  const remote={...newer,game:'Live game'};
  await field('game').fill(mine.game);
  await preview(mine);
  await api(p,'apply',{...remote,slots});
  await button(review,'Publish profile').click();
  await editorReady('Pro');
  await screen.locator('.pe-conflict').waitFor();
  assert.ok(await button(screen,'Preview profile').isDisabled());
  await shows(mine);
  await published(remote);
  await open('Pro');
  await screen.locator('.pe-conflict summary').click();
  await screen.locator('.pe-conflict').getByText(remote.game,{exact:true}).waitFor();
  await layout(320,720,button(screen,'Preview profile'));
  await button(screen,'Keep my edits').click();
  await preview(mine);
  await api(p,'apply',{...newer,slots});
  await button(review,'Publish profile').click();
  await button(screen,'Use latest text').click();
  await shows(newer);
  await published(newer);

  // Saving a time separately leaves a text edit unpublished. A later
  // preview must be based on the new schedule revision.
  await field('specialty').fill('Draft specialty');
  await button(screen,'Edit availability').click();
  const availability=p.locator('.availability');
  await availability.locator('.av-remove').first().click();
  await button(availability,'Save availability').click();
  await availability.locator('#coach-times-note').filter({hasText:'Availability saved.'}).waitFor();
  await button(availability,'Back').click();
  await editorReady('Pro');
  assert.equal(await field('specialty').inputValue(),'Draft specialty');
  assert.equal((await api(p,'mine')).application.specialty,newer.specialty);
  await button(screen,'Preview profile').click();
  assert.equal(await review.locator('.preview li').count(),1);
  await button(review,'Publish profile').click();
  await p.locator('.manage-offers').waitFor();
  const final=(await api(p,'mine')).application;
  assert.equal(final.specialty,'Draft specialty');
  assert.deepEqual(final.slots,slots.slice(1));
  assert.deepEqual(errors,[]);
  console.log('Passed the profile editor at four widths, counters, drafts, blank fields, availability return, preview, retry, publishing and the Pro name.');
} finally {
  await browser.close();
}
