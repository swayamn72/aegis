// scripts/check-market.ps1 -Test verification. The shared fixture enforces a disposable DB and no payments.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {account,api,browser,button,errors,shots} from './tryout-fixtures.mjs';

const base='http://127.0.0.1:4198/';
const profile={game:'VALORANT',language:'English',specialty:'Duelist',bio:'Duo practice',achievement:'Regional finalist',
  slots:[(Math.floor(Date.now()/86400000)+1)*86400+37800]};
const first='Immortal 3. Regional final bracket: https://example.com/bracket';
const second=first+'\nWon the Monsoon Cup.';
const proLabels=['Not applied','Pending review','Approved','Not approved'];
const staff=(command,name)=>execFileSync(process.env.AEGIS_TEST_BIN ?? 'target/debug/aegis.exe',[command,name],{windowsHide:true});

// Locators and steps for one signed-in account.
function journey(p) {
  // Every dashboard page shares this shell. Only one is mounted at a time.
  const page=p.locator('.carbon-account');
  const screen=p.locator('.verification-page');
  const proof=screen.getByRole('textbox',{name:'Private proof',exact:true});
  const submit=button(screen,'Submit for Pro review');
  const heading=name=>page.getByRole('heading',{name,exact:true});
  const label=name=>screen.getByText(name,{exact:true});

  async function enter(role='Coach') {
    await heading(role+' dashboard').waitFor();
    await button(page,'Verification').click();
    await screen.waitFor();
    await heading('Verification').waitFor();
  }
  async function open(role='Coach') {
    await p.goto(base);
    await button(p.locator('#explore .xp-nav'),'Profile').click();
    await button(page,role+' dashboard').click();
    await enter(role);
  }
  async function dashboardAndBack(role='Coach') {
    await button(screen,'Dashboard').click();
    await enter(role);
  }
  // The account badge and the Pro status are checked together because neither implies the other.
  async function shows(verified,pro) {
    await label(verified?'Verified':'Not verified').first().waitFor();
    assert.equal(await label(verified?'Not verified':'Verified').count(),0);
    await label(pro).first().waitFor();
    for (const other of proLabels) if (other!==pro) assert.equal(await label(other).count(),0,other+' with '+pro);
  }
  async function noForm() {
    await label('Account verification').waitFor();
    assert.equal(await screen.locator('textarea,input').count(),0);
    assert.equal(await submit.count(),0);
  }
  async function hasProof(value) {
    await proof.waitFor();
    assert.equal(await proof.inputValue(),value);
    await label([...value.trim()].length+'/1000').waitFor();
  }
  const proStatus=async()=>(await api(p,'mine')).application.pro_status;

  async function layout(width,height,last,side) {
    await p.setViewportSize({width,height});
    const {overflow,small}=await page.evaluate(async root=>{
      // The heading takes focus so the field shows no focus ring or caret.
      root.querySelector('h2').focus({preventScroll:true});
      await document.fonts.ready;
      await Promise.all([...root.querySelectorAll('img')].map(image=>image.decode()));
      // Let Edge finish restoring the scroll position after a resize.
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const name=x=>(x.getAttribute('aria-label') || x.id || x.textContent.trim() || x.tagName).slice(0,70);
      return {
        overflow:[document.documentElement,root,...root.querySelectorAll('button,h2,h3,p,label,textarea')].filter(x=>{
          const box=x.getBoundingClientRect();
          return x.checkVisibility() && x.clientWidth>1 &&
            (x.scrollWidth>x.clientWidth+1 || box.right>innerWidth+1 || box.left<-1);
        }).map(name),
        small:[...root.querySelectorAll('button,textarea')].filter(x=>{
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
    assert.ok(await clears(),'Last item clears the dock at '+width);
    await p.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
    await p.waitForFunction(()=>scrollY===0);
    if (!side) return;

    assert.ok(await clears(),'The whole form fits above the dock at '+width);
    assert.ok((await proof.boundingBox()).width<=681,'The form keeps its column at '+width);
    if (shots) {
      await p.mouse.move(0,0);
      await p.screenshot({path:join(shots,'22-Verification-'+side+'.png'),animations:'disabled'});
    }
  }
  return {page,screen,proof,submit,label,enter,open,dashboardAndBack,shows,noForm,hasProof,proStatus,layout};
}

try {
  const p=await account('Zoya'),other=await account('Rift');
  const {page,screen,proof,submit,label,open,enter,dashboardAndBack,shows,noForm,hasProof,proStatus,layout}=journey(p);

  // Only real proof is recorded. The api helper skips this route.
  const sent=[];
  let fail=false;
  await p.route('**/api/market',route=>{
    const body=route.request().postDataJSON();
    if (body?.action!=='pro_apply' || !body.proof?.trim()) return route.continue();
    sent.push(body.proof);
    if (!fail) return route.continue();
    fail=false;
    return route.fulfill({status:503,json:{error:'Temporarily unavailable'}});
  });

  // A verified coach who has never applied, as in the approved concept.
  assert.equal((await api(p,'apply',profile)).status,'approved');
  const coachId=(await api(p,'mine')).application.id;
  staff('verify','Zoya');
  await open();
  await shows(true,'Not applied');
  await label('Apply to be a Pro').waitFor();
  await hasProof('');
  assert.equal(await page.locator('.xp-nav [aria-current=page]').textContent(),'Profile');
  assert.equal(await p.locator('.seller-tabs:visible,.market-bar:visible,#market-nav:visible').count(),0);
  const description=await proof.evaluate(field=>(field.getAttribute('aria-describedby') || '').split(/\s+/)
    .map(id=>document.getElementById(id)?.textContent ?? '').join(' '));
  assert.match(description,/0\/1000/);
  assert.match(description,/Only you and Aegis staff can see this proof\./);
  for (const [width,height,side] of [[390,844,'mobile'],[1440,900,'desktop'],[740,360],[320,720]]) {
    await layout(width,height,submit,side);
  }

  // Preserve pasted text, but never send a value over the server's code point limit.
  const long='https://example.com/'.padEnd(1000,'a');
  await proof.fill(long);
  await hasProof(long);
  await proof.press('End');
  await proof.pressSequentially('b');
  await hasProof(long+'b');
  await submit.click();
  await screen.getByRole('alert').filter({hasText:/1,?000/}).waitFor();
  assert.equal(await proof.getAttribute('aria-invalid'),'true');
  assert.ok(await proof.evaluate(field=>field===document.activeElement));
  assert.deepEqual(sent,[]);
  await proof.fill('🏆'.repeat(1000));
  await hasProof('🏆'.repeat(1000));
  assert.equal(await proof.getAttribute('aria-invalid'),'false');
  await proof.fill(long);
  await layout(320,720,submit);
  await p.setViewportSize({width:390,height:844});

  // Spaces alone show a problem and never become an application.
  await proof.fill('   ');
  await submit.click();
  await p.waitForFunction(()=>[...document.querySelectorAll('.verification-page [role=alert]')]
    .some(x=>x.checkVisibility() && x.textContent.trim()) || document.querySelector('.verification-page textarea:invalid'));
  await hasProof('   ');
  assert.equal(await proStatus(),'none');

  // Unsent proof survives a dashboard visit without being written to the device.
  await proof.fill(first);
  await hasProof(first);
  await dashboardAndBack();
  await hasProof(first);
  const stored=await p.evaluate(()=>JSON.stringify([{...localStorage},{...sessionStorage}]));
  assert.ok(!stored.includes('Regional final bracket'),'Private proof stays out of browser storage');

  // A failed save keeps the text and can be retried. A double press sends it once.
  fail=true;
  await submit.click();
  await screen.getByText('Temporarily unavailable').waitFor();
  await hasProof(first);
  assert.equal(await proStatus(),'none');
  await dashboardAndBack();
  await hasProof(first);
  const disabled=await submit.evaluate(control=>{
    control.click();
    control.click();
    return control.disabled && document.querySelector('.verification-page .cd-back').disabled;
  });
  assert.ok(disabled,'Both submit and Dashboard are disabled while sending');
  await shows(true,'Pending review');
  await p.waitForFunction(()=>{
    const root=document.querySelector('.verification-page');
    return [document.activeElement,...root.querySelectorAll('[role=status],[aria-live]')]
      .some(x=>root.contains(x) && x.textContent.includes('Pending review'));
  });
  await noForm();
  assert.deepEqual(sent,[first,first],'One failed and one successful submission');
  assert.equal(await proStatus(),'pending');
  await dashboardAndBack();
  await shows(true,'Pending review');
  await noForm();
  await layout(320,720,label('Pending review').first());
  await p.setViewportSize({width:390,height:844});

  // Players never receive the proof.
  const detail=await api(other,'detail',{coachId});
  assert.equal(detail.profile.game,profile.game);
  assert.ok(!JSON.stringify(detail).includes('Regional final bracket'));

  // Staff can change either status while Dashboard is already open.
  await button(screen,'Dashboard').click();
  await button(page,'Verification').waitFor();
  staff('unverify','Zoya');
  await enter();
  await shows(false,'Pending review');
  await button(screen,'Dashboard').click();
  await button(page,'Verification').waitFor();
  staff('pro-reject','Zoya');
  await enter();
  await shows(false,'Not approved');
  await hasProof(first);
  await layout(320,720,submit);
  await p.setViewportSize({width:390,height:844});
  await proof.fill(second);
  await dashboardAndBack();
  await hasProof(second);
  await submit.click();
  await shows(false,'Pending review');
  await noForm();
  assert.deepEqual(sent,[first,first,second]);
  assert.equal((await api(p,'mine')).application.proof,second);

  // Pro approval does not grant the badge, and the badge can follow it.
  staff('pro-approve','Zoya');
  await open('Pro');
  await shows(false,'Approved');
  await noForm();
  staff('verify','Zoya');
  await open('Pro');
  await shows(true,'Approved');
  await noForm();
  await dashboardAndBack('Pro');
  await shows(true,'Approved');

  // Without a profile the only step is to create one.
  const rift=journey(other);
  await rift.open();
  await rift.label('Not verified').waitFor();
  await rift.noForm();
  const go=button(rift.screen,'Go to profile');
  for (const [width,height] of [[1440,900],[740,360],[320,720],[390,844]]) await rift.layout(width,height,go);
  await go.click();
  await other.locator('.profile-editor').waitFor();

  // A profile hidden by staff cannot apply either, whatever the badge says.
  await api(other,'apply',profile);
  staff('verify','Rift');
  staff('reject','Rift');
  await rift.open();
  await rift.label('Verified').waitFor();
  await rift.noForm();
  await api(other,'pro_apply',{proof:first},409);
  assert.equal(await rift.proStatus(),'none');

  // If another tab submits first, refresh the status and never replace its proof.
  staff('approve','Rift');
  await rift.dashboardAndBack();
  await rift.proof.fill(second);
  // A staff action during submission hides the form. If staff restore this
  // profile during the same visit, the unsent text is still available.
  staff('reject','Rift');
  await rift.submit.click();
  await rift.screen.getByText(/Staff have hidden your coach profile/).waitFor();
  await rift.noForm();
  assert.equal((await api(other,'mine')).application.proof,null);
  staff('approve','Rift');
  await rift.dashboardAndBack();
  await rift.hasProof(second);
  await api(other,'pro_apply',{proof:first});
  await rift.submit.click();
  await rift.shows(true,'Pending review');
  await rift.noForm();
  assert.equal((await api(other,'mine')).application.proof,first);
  staff('reject','Rift');
  await rift.dashboardAndBack();
  await rift.shows(true,'Pending review');
  await rift.screen.getByText(/while your coach profile is hidden/).waitFor();
  await rift.noForm();

  assert.deepEqual(errors,[]);
  console.log('Passed verification at four widths, proof limits, retry, privacy, every Pro status, the separate badge, and missing and hidden profiles.');
} finally {
  await browser.close();
}
