// scripts/check-market.ps1 -Test coach-dashboard. The shared fixture enforces a disposable DB and no payments.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {account,api,browser,button,errors,shots} from './tryout-fixtures.mjs';
import {setupDashboard} from './coach-fixtures.mjs';

const base='http://127.0.0.1:4198/';
const dashboard=p=>p.locator('.coach-dashboard');
const tap=(p,name)=>button(dashboard(p),name).click();
const admin=(command,name)=>execFileSync(process.env.AEGIS_TEST_BIN ?? 'target/debug/aegis.exe',[command,name],{windowsHide:true});

async function open(p,role='Coach') {
  await p.goto(base);
  await button(p.locator('#explore .xp-nav'),'Profile').click();
  await button(p.locator('.carbon-account'),role+' dashboard').click();
  await dashboard(p).getByRole('heading',{name:role+' dashboard',exact:true}).waitFor();
  assert.equal(await p.locator('.market-bar:visible,#market-nav:visible').count(),0);
  assert.equal(await dashboard(p).locator('[aria-current=page]').textContent(),'Profile');
  assert.doesNotMatch(await dashboard(p).innerText(),/seller|Earnings|payout|Get paid/i);
}
async function leaveProfile(p,role) {
  const editor=p.locator('.profile-editor');
  await editor.getByRole('heading',{name:role+' profile',exact:true}).waitFor();
  await button(editor,'Dashboard').click();
  await dashboard(p).getByRole('heading',{name:role+' dashboard',exact:true}).waitFor();
}
async function layout(p,width,height,side) {
  await p.setViewportSize({width,height});
  const overflow=await dashboard(p).evaluate(async root=>{
    await document.fonts.ready;
    await Promise.all([...root.querySelectorAll('img')].map(image=>image.decode()));
    // Finish the landscape-to-portrait reflow before checking the heading's vw size.
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    return [document.documentElement,root,...root.querySelectorAll('button,h2,input')].filter(x=>
      x.clientWidth && (x.scrollWidth>x.clientWidth+1 || x.getBoundingClientRect().right>innerWidth+1)
    ).map(x=>x.className||x.tagName);
  });
  assert.deepEqual(overflow,[],'overflow at '+width+': '+overflow.join(', '));
  const dock=await dashboard(p).locator('.xp-nav').boundingBox();
  assert.ok(Math.abs(dock.y+dock.height-height)<=1);
  if (side) {
    const last=await button(dashboard(p),'Verification').boundingBox();
    assert.ok(last.y+last.height<dock.y);
    if (shots) {
      await p.mouse.move(0,0);
      const name=await dashboard(p).locator('h2').textContent();
      await p.screenshot({path:join(shots,'17-'+name.replace(' ','-')+'-'+side+'.png'),animations:'disabled'});
    }
  }
}

try {
  const p=await account('Zoya'),buyer=await account('Rift');
  await open(p);
  await button(dashboard(p),'Create coach profile').waitFor();
  assert.equal(await button(dashboard(p),'Booking limits').count(),0);
  await tap(p,'Create coach profile');
  await p.locator('.profile-editor .pe-form #coach-game').waitFor();
  const {next}=await setupDashboard(p,buyer);
  await open(p);
  const expectedTime=await p.evaluate(seconds=>new Date(seconds*1000).toLocaleTimeString(undefined,
    {hour:'numeric',minute:'2-digit',timeZoneName:'short'}),next);
  assert.ok((await button(dashboard(p),'Availability').textContent()).includes(expectedTime));
  await dashboard(p).getByText('5.0 · 1 review').waitFor();
  for (const [label,value] of [['Pending requests',2],['Active bookings',4],['Active offers',3]]) {
    assert.equal(await button(dashboard(p),label).locator('strong').innerText(),String(value));
  }
  await dashboard(p).getByText('Published',{exact:true}).waitFor();
  await dashboard(p).getByText('Not verified',{exact:true}).waitFor();
  await dashboard(p).getByText('4 per day · 16 per week',{exact:true}).waitFor();
  for (const size of [[390,844,'mobile'],[1440,900,'desktop'],[320,720],[740,360]]) await layout(p,...size);

  for (const [width,height] of [[320,720],[1440,900]]) {
    await layout(p,width,height);
    for (const [label,status,n] of [['Pending requests','pending',2],['Active bookings','accepted',4]]) {
      await tap(p,label);
      await p.locator('[data-filter="'+status+'"][aria-pressed=true]').waitFor();
      assert.equal(await p.locator('.request-group .request').count(),n);
      if (status==='accepted') {
        const booking=p.locator('.request-group .request').nth(1);
        const id=await booking.getAttribute('id');
        await button(booking,'View booking').click();
        await button(p,'Open session chat').click();
        await button(p,'Back to bookings').click();
        await p.locator('#'+id+' .order-body').waitFor();
        await button(p,'All requests').click();
        await p.locator('[data-filter="accepted"][aria-pressed=true]').waitFor();
        assert.equal(await p.locator('.request-group .request').count(),4);
      }
      await button(p.locator('[aria-label="Filter requests"]'),'All').click();
      assert.equal(await p.locator('.request-group .request').count(),7);
      await button(p.locator('.booking-requests'),'Dashboard').click();
      await dashboard(p).getByRole('heading',{name:'Coach dashboard'}).waitFor();
    }
    await tap(p,'Active offers');
    await p.locator('.manage-offers .mo-list').waitFor();
    await button(p.locator('.manage-offers'),'Dashboard').click();
    await dashboard(p).getByRole('heading',{name:'Coach dashboard'}).waitFor();
    for (const [label,selector] of [['Availability','.availability .av-week'],
      ['Coach profile','#coach-game'],['Verification','.verification-page #vp-proof']]) {
      await tap(p,label);
      await p.locator(selector).waitFor();
      if (label==='Coach profile') await leaveProfile(p,'Coach');
      else {
        await tap(p,'Dashboard');
        await dashboard(p).getByRole('heading',{name:'Coach dashboard'}).waitFor();
      }
    }
    await tap(p,'Booking limits');
    await layout(p,width,height);
    const form=p.locator('#cd-settings form');
    const limit=width===320?'6':'8';
    await form.locator('[name=max_per_day]').fill(limit);
    await form.locator('[name=max_active_orders]').fill('2');
    await button(form,'Save').click();
    await dashboard(p).getByText('Booking limits saved.').waitFor();
    const saved=(await api(p,'mine')).application;
    assert.deepEqual([saved.max_per_day,saved.max_per_week,saved.max_active_orders],[+limit,16,2]);
    await tap(p,'Booking limits');
    await form.locator('[name=max_per_day]').focus();
    await p.keyboard.press('Escape');
    assert.ok(await form.isHidden());
    await tap(p,'Account');
    await button(p.locator('.carbon-account'),'Coach dashboard').click();
  }
  admin('verify','Zoya');
  await open(p);
  await dashboard(p).getByText('Verified',{exact:true}).waitFor();
  assert.ok(!(await api(p,'me')).pro);
  await api(p,'pro_apply',{proof:'Regional final bracket and ranked profile.'});
  await open(p);
  admin('pro-approve','Zoya');
  assert.ok((await api(p,'me')).pro);
  await open(p,'Pro');
  await layout(p,390,844,'mobile');
  await layout(p,1440,900,'desktop');
  await tap(p,'Pro profile');
  await leaveProfile(p,'Pro');
  await tap(p,'Profile');
  await button(p.locator('.carbon-account'),'Pro dashboard').click();
  await tap(p,'Bookings');
  await button(p,'Pro dashboard').click();
  await tap(p,'Explore');
  await p.locator('#explore .xp-nav').waitFor();
  assert.equal(await p.locator('#home.account-open').count(),0);

  // Failure and historical profile states use local response fixtures only.
  let state='offline';
  const mine=await api(p,'mine');
  await p.route('**/api/market',route=>{
    if (route.request().postDataJSON()?.action!=='mine') return route.continue();
    if (state==='offline') return route.fulfill({status:503,json:{error:'Dashboard temporarily unavailable'}});
    const application={...mine.application,status:state,slots:[],review_count:0,rating_sum:0,
      game:'A deliberately long game name for layout'};
    return route.fulfill({json:{...mine,application,requests:[],offers:[],next:'more',afterOffer:'more',strikeWarning:true}});
  });
  await button(p.locator('#explore .xp-nav'),'Profile').click();
  await button(p.locator('.carbon-account'),'Pro dashboard').click();
  await p.getByText('Dashboard temporarily unavailable').waitFor();
  state='approved';
  await button(p,'Try again').click();
  await dashboard(p).getByText('No open times',{exact:true}).waitFor();
  await dashboard(p).getByText('No reviews yet').waitFor();
  await dashboard(p).getByText(/3 cancellations/).waitFor();
  assert.equal(await dashboard(p).getByText('0+',{exact:true}).count(),3);
  await dashboard(p).getByText(/only the first page/).waitFor();
  await layout(p,320,720);
  for (state of ['pending','rejected']) {
    await open(p,'Pro');
    await dashboard(p).getByText(state==='pending'?'Pending approval':'Hidden',{exact:true}).waitFor();
    assert.equal(await button(dashboard(p),'Booking limits').count(),0);
    assert.equal(await button(dashboard(p),'Availability').count(),0);
  }
  assert.deepEqual(errors,[]);
  console.log('Passed coach and Pro dashboard layouts, role labels, actions, counts, review and limit persistence.');
} finally {
  await browser.close();
}
