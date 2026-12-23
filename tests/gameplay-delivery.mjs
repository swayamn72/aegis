// Disposable buyer, coach and outsider. Never opens an external recording.
import assert from 'node:assert/strict';
import {account,api,browser,button,errors} from './tryout-fixtures.mjs';
import {carbonLayout} from './carbon-layout.mjs';

// Fail one request only. Removing the route after the abort could also catch a quick retry.
async function failUnit(page,operation) {
  let failed=false;
  await page.route('**/api/market',route=>{
    const {action,op}=route.request().postDataJSON();
    if (failed || action!=='unit' || op!==operation) return route.fallback();
    failed=true;
    return route.abort();
  });
}
// Refresh removes the old card at once. Wait for its own reload before using the new one.
async function refresh(page,ready) {
  await Promise.all([
    page.waitForResponse(res=>res.url().endsWith('/api/market') && res.request().postDataJSON().action==='mine'),
    button(page,'Refresh').click(),
  ]);
  await ready.waitFor();
}

try {
  const coach=await account('Mira'),buyer=await account('Zoya'),other=await account('Aman');
  await api(coach,'apply',{game:'VALORANT',language:'English',specialty:'Positioning',bio:'VOD analysis',achievement:'Regional finalist',slots:[]});
  const coachId=(await api(coach,'mine')).application.id;
  const {id:offerId}=await api(coach,'offer',{game:'valorant',kind:'gameplay_review',format:'solo',title:'Replay analysis',units:1,price:450,turnaround_days:2});
  const {id}=await api(buyer,'request',{coachId,offerId});
  await api(coach,'respond',{id,status:'accepted'});
  const card=p=>p.locator('#coach-request-'+id);
  const state=async()=> (await api(buyer,'mine')).requests.find(r=>r.id===id);
  const base='http://127.0.0.1:4198/';
  await buyer.goto(base);
  await button(buyer.locator('#explore .xp-nav'),'Bookings').click();
  const link=card(buyer).getByLabel('Recording link');
  await link.fill('http://example.invalid/test');
  const submit=button(card(buyer),'Submit recording');
  await submit.click();
  await card(buyer).getByText('Enter an HTTPS recording link.').waitFor();
  assert.equal(await submit.evaluate(node=>node.previousElementSibling.textContent),'Enter an HTTPS recording link.');
  await link.fill('https://youtube.com.invalid/watch?v=bad');
  await submit.click();
  await card(buyer).locator('.delivery [role=alert]:not(:empty)').waitFor();
  assert.ok(!(await state()).recording);
  const recording='https://youtu.be/ReviewRoundEight';
  await link.fill(recording);
  assert.equal(await card(buyer).locator('.delivery [role=alert]').textContent(),'');
  await failUnit(buyer,'submit');
  await submit.click();
  await card(buyer).getByText('Could not reach the marketplace.').waitFor();
  assert.equal(await link.inputValue(),recording);
  await refresh(buyer,link);
  await link.fill(recording);
  await carbonLayout(buyer,card(buyer),'30-Gameplay-review',{align:'center',fullPage:true});
  await submit.click();
  await card(buyer).getByText('Recording submitted').waitFor();
  assert.equal((await state()).recording,'https://www.youtube.com/watch?v=ReviewRoundEight');
  assert.equal((await state()).units_done,0);
  assert.equal((await api(other,'mine')).requests.length,0);
  assert.equal(await button(card(buyer),'Confirm receipt').count(),0);
  await coach.goto(base);
  await button(coach.locator('#explore .xp-nav'),'Profile').click();
  await button(coach.locator('.carbon-account'),'Coach dashboard').click();
  await button(coach,'Active bookings').click();
  await button(coach,'View booking').click();
  const feedback=card(coach).getByLabel('Feedback',{exact:true});
  const send=button(card(coach),'Deliver feedback');
  await send.click();
  await card(coach).getByText('Write 1 to 4,000 characters of feedback.').waitFor();
  assert.equal(await send.evaluate(node=>node.previousElementSibling.textContent),'Write 1 to 4,000 characters of feedback.');
  const advice='Your crosshair stayed at head height on entry. In round eight, you left cover before the flash landed.\n\nNext time, call the flash and swing with your teammate.';
  await feedback.fill(advice);
  assert.equal(await card(coach).locator('.delivery [role=alert]').textContent(),'');
  await carbonLayout(coach,card(coach),'31-Coach-feedback',{align:'center',fullPage:true});
  await failUnit(coach,'deliver');
  await send.click();
  await card(coach).getByText('Could not reach the marketplace.').waitFor();
  assert.equal(await feedback.inputValue(),advice);
  await send.click();
  await card(coach).getByText(/Delivered · Waiting/).waitFor();
  assert.equal((await state()).units_done,0);
  assert.equal(await button(card(coach),'Confirm receipt').count(),0);
  await refresh(buyer,card(buyer).locator('.feedback-copy').getByText(/crosshair stayed/));
  await button(card(buyer),'Confirm receipt').click();
  await button(card(buyer),'Previous feedback').click();
  await card(buyer).locator('.delivery-history').getByText(/crosshair stayed/).waitFor();
  assert.equal((await state()).status,'completed');
  assert.equal((await state()).units_done,1);
  assert.equal(await card(buyer).getByRole('radiogroup').count(),1);
  assert.deepEqual(errors,[]);
  console.log('Recording validation, retry, private delivery, receipt, history and rating passed.');
} finally {await browser.close();}
