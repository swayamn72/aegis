// scripts/check-market.ps1 -Test booking-requests. Disposable accounts, no live payments.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {account,api,browser,button,errors,shots} from './tryout-fixtures.mjs';
import {setupDashboard} from './coach-fixtures.mjs';

const base='http://127.0.0.1:4198/';
async function checkLayout(p,screen,width,height,side) {
  await p.setViewportSize({width,height});
  const overflow=await screen.evaluate(async root=>{
    await document.fonts.ready;
    await Promise.all([...root.querySelectorAll('img')].map(image=>image.decode()));
    return [document.documentElement,root,...root.querySelectorAll('button,h2,.br-row,.br-player,.br-actions,.br-time')].filter(x=>
      x.clientWidth && (x.scrollWidth>x.clientWidth+1 || x.getBoundingClientRect().right>innerWidth+1)
    ).map(x=>x.className || x.tagName);
  });
  assert.deepEqual(overflow,[],'Overflow at '+width+': '+overflow.join(', '));
  const dock=await screen.locator('.xp-nav').boundingBox();
  assert.ok(Math.abs(dock.y+dock.height-height)<=1);
  if (side) {
    const lock=await screen.locator('.br-lock').boundingBox();
    assert.ok(lock.y+lock.height<dock.y,'Both requests and chat note fit above the dock');
    if (shots) {
      await p.mouse.move(0,0);
      await p.screenshot({path:join(shots,'18-Booking-requests-'+side+'.png'),animations:'disabled'});
    }
  }
}

try {
  const p=await account('Zoya'),rift=await account('Rift'),aman=await account('Aman');
  const {coachId}=await setupDashboard(p,rift,aman);
  await api(p,'booking_settings',{max_per_day:8,max_per_week:16});
  const screen=p.locator('.booking-requests');
  const rows=screen.locator('.br-row');
  const tap=name=>button(screen,name).click();
  await p.goto(base);
  await button(p.locator('#explore .xp-nav'),'Profile').click();
  await button(p.locator('.carbon-account'),'Coach dashboard').click();
  await button(p,'Pending requests').click();
  await screen.getByRole('heading',{name:'Booking requests',exact:true}).waitFor();
  await screen.getByText('2 pending · 4 active',{exact:true}).waitFor();
  assert.equal(await p.title(),'Aegis · Booking requests');
  assert.equal(await p.locator('.seller-tabs:visible,.market-bar:visible,#market-nav:visible').count(),0);
  assert.equal(await screen.locator('[aria-current=page]').textContent(),'Profile');
  assert.equal(await screen.locator('[aria-pressed=true]').textContent(),'Pending');
  assert.equal(await rows.count(),2);
  assert.match(await rows.first().innerText(),/@Rift.*5\.0 · 1 review.*VALORANT · Ranked coaching/s);
  assert.match(await rows.last().innerText(),/@Aman.*New player.*VALORANT · Aim practice/s);
  for (const row of await rows.all()) {
    assert.match(await row.innerText(),/IST.*Expires in/s);
    assert.equal(await row.getByRole('button').count(),3);
    const actions=await row.locator('.br-actions button').evaluateAll(items=>items.map(i=>i.textContent));
    assert.deepEqual(actions,['View booking','Decline','Accept']);
  }
  assert.doesNotMatch(await screen.innerText(),/₹|You receive|Open session chat|Seller/i);
  for (const size of [[390,844,'mobile'],[1440,900,'desktop'],[740,360],[320,720]]) {
    await checkLayout(p,screen,...size);
  }
  const second=await rows.last().getAttribute('id');
  await button(rows.last(),'View booking').click();
  await screen.getByRole('heading',{name:'Booking details'}).waitFor();
  await screen.locator('#'+second+' .order-body').waitFor();
  assert.doesNotMatch(await screen.innerText(),/₹|You receive|Open session chat/);
  await checkLayout(p,screen,320,720);
  await tap('All requests');
  assert.equal(await p.evaluate(()=>document.activeElement.id),second);
  await tap('Active');
  assert.equal(await rows.count(),4);
  await checkLayout(p,screen,320,720);
  await tap('All');
  assert.equal(await rows.count(),7);
  await tap('Pending');

  // Fail one read and one decision. Retry must keep the filter and allow a real server decision.
  let fail='mine';
  await p.route('**/api/market',route=>{
    if (!fail || route.request().postDataJSON()?.action!==fail) return route.continue();
    fail=null;
    return route.fulfill({status:503,json:{error:'Temporarily unavailable'}});
  });
  await tap('Refresh');
  await screen.getByText('Temporarily unavailable').waitFor();
  await tap('Try again');
  await screen.locator('[data-filter=pending][aria-pressed=true]').waitFor();
  fail='respond';
  const accept=screen.getByRole('button',{name:/^Accept Ranked coaching for Rift/});
  await accept.click();
  await rows.first().getByText('Temporarily unavailable').waitFor();
  await accept.click();
  await screen.getByText('Accepted the request from @Rift.').waitFor();
  await screen.getByText('1 pending · 5 active').waitFor();
  const pending=(await api(aman,'mine')).requests.find(r=>r.status==='pending');
  assert.equal('coach-request-'+pending.id,second);
  await button(rows.first(),'View booking').click();
  await screen.getByRole('button',{name:/^Decline Aim practice for Aman/}).click();
  await screen.getByText('Declined the request from @Aman.').waitFor();
  await tap('All requests');
  await screen.getByText('No pending requests.').waitFor();
  assert.equal((await api(aman,'mine')).requests.find(r=>r.id===pending.id).status,'declined');
  await api(aman,'ticket',{id:pending.id},403);
  await tap('Active');
  assert.equal(await button(screen,'Open session chat').count(),5);
  await tap('Dashboard');
  await button(p,'Pending requests').waitFor();
  assert.equal(await button(p,'Pending requests').locator('strong').innerText(),'0');
  assert.equal(await button(p,'Active bookings').locator('strong').innerText(),'5');

  const offer=await api(p,'offer',{kind:'gameplay_review',title:'VOD feedback',game:'valorant',
    format:'solo',price:300,units:1,valid_days:30,turnaround_days:2});
  await api(aman,'request',{coachId,offerId:offer.id});
  await button(p,'Pending requests').click();
  await rows.getByText('Recording review').waitFor();
  assert.match(await rows.innerText(),/Expires in/);
  await tap('Profile');
  await button(p.locator('.carbon-account'),'Coach dashboard').waitFor();
  assert.equal(await screen.count(),0);
  assert.deepEqual(errors,[]);
  console.log('Passed booking requests at four widths, player reputation, filters, details, retry, decisions, counts, chat gating and untimed review.');
} finally {
  await browser.close();
}
