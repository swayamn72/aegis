// Run with scripts/check-market.ps1 -Test payment-ui. No provider requests.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID,createHmac} from 'node:crypto';
import {mkdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from 'playwright';

assert.equal(process.env.AEGIS_PAYMENTS,'fake');
assert.equal(process.env.AEGIS_PORT,'4198');
const db=new URL(process.env.DATABASE_URL);
assert.equal(db.hostname,'127.0.0.1');
assert.match(db.pathname,/^\/aegis_check_[a-f0-9]{32}$/);
assert.equal(db.pathname.slice(1),process.env.AEGIS_TEST_CHECKOUT_DB);
const base='http://127.0.0.1:4198/';
const browser=await chromium.launch({channel:process.env.AEGIS_UI_CHANNEL||undefined});
const shots=process.env.AEGIS_UI_SHOTS,errors=[];
if (shots) mkdirSync(shots,{recursive:true});
const admin=(...args)=>execFileSync(process.env.AEGIS_TEST_BIN,args,{stdio:'pipe',windowsHide:true});
const button=(p,name)=>p.getByRole('button',{name,exact:true});
async function api(p,action,input={}) {
  const res=await p.request.post(base+'api/market',{data:{action,...input},headers:{origin:base.slice(0,-1)}});
  const data=await res.json();
  assert.equal(res.status(),200,action+' '+(data.error||''));
  return data;
}
async function account(username) {
  const p=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1,
    reducedMotion:'reduce',locale:'en-IN',timezoneId:'Asia/Kolkata'});
  p.setDefaultTimeout(6000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{if (/^https?:/.test(r.url()) && !r.url().startsWith(base)) errors.push(new URL(r.url()).hostname);});
  await api(p,'register',{username,password:randomUUID(),birthDate:'1997-07-07',acceptTerms:true});
  return p;
}
async function profile(p,entry) {
  await p.goto(base);
  await button(p.locator('#explore .xp-nav'),'Profile').click();
  await button(p.locator('.carbon-account'),entry).click();
}
async function inspect(p,name,scope) {
  await p.locator(scope).first().waitFor();
  for (const [width,height] of [[320,720],[740,360],[1440,900],[390,844]]) {
    await p.setViewportSize({width,height});
    await p.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
    const overflow=await p.evaluate(scope=>{
      const bad=[];
      if (document.documentElement.scrollWidth>innerWidth+1) bad.push('page');
      for (const node of document.querySelectorAll(scope)) {
        if (!node.getClientRects().length) continue;
        for (const el of [node,...node.querySelectorAll('button,input,textarea,select,a,strong')]) {
          const rect=el.getBoundingClientRect();
          if (rect.width && (rect.left < -1 || rect.right>innerWidth+1 ||
              (el.tagName==='BUTTON' && el.scrollWidth>el.clientWidth+2))) bad.push(el.className+' '+el.textContent.slice(0,38));
        }
      }
      return bad;
    },scope);
    assert.deepEqual(overflow,[],name+' at '+width+'px');
    if (shots && (width===390 || width===1440)) {
      // The fixed marketplace dock belongs at the bottom of a full-page capture.
      // Expand only after verifying the original viewport and scroll behavior.
      const docked=width===390 && ['seller-verification','earnings','payment-history'].includes(name);
      if (docked) {
        const pageHeight=await p.evaluate(()=>document.documentElement.scrollHeight);
        await p.setViewportSize({width,height:Math.max(height,pageHeight)});
        await p.evaluate(()=>window.scrollTo(0,0));
      }
      await p.screenshot({path:join(shots,name+'-'+width+'.png'),fullPage:!scope.startsWith('dialog'),animations:'disabled'});
      if (docked) await p.setViewportSize({width,height});
    }
  }
  console.log('Verified '+name);
}
async function dispute(paymentId,state,id) {
  const entity={id,payment_id:'pay_fake_'+paymentId,amount:31500,currency:'INR',
    reason_code:'not_received',respond_by:Math.floor(Date.now()/1000)+86400};
  const body=JSON.stringify({event:'payment.dispute.'+state,payload:{dispute:{entity}}});
  const signature=createHmac('sha256','aegis-local-simulator').update(body).digest('hex');
  const res=await fetch(base+'webhooks/razorpay',{method:'POST',body,headers:{
    'x-razorpay-event-id':randomUUID(),'x-razorpay-signature':signature}});
  assert.equal(res.status,200);
}
try {
  const seller=await account('Rift'),payer=await account('Aman'),staff=await account('Sana');
  admin('staff-add','Sana');
  const slot=Math.ceil(Date.now()/3600000)*3600+48*3600;
  await api(seller,'apply',{game:'VALORANT',language:'English',specialty:'Duelist',bio:'Coordinated play',
    achievement:'Finalist',slots:[slot]});
  admin('verify','Rift');
  await api(seller,'pro_apply',{proof:'Regional final bracket and ranked profile.'});
  admin('pro-approve','Rift');
  await api(seller,'offer',{kind:'match_pack',title:'Ranked duo',game:'valorant',format:'duo',units:1,price:300,
    valid_days:30,focus:['game_sense'],description:'A ranked match with live comms.'});
  await profile(seller,'Pro dashboard');
  await button(seller,'Request payouts').click();
  await seller.locator('.payout-card').getByText('Payout request sent.').waitFor();
  await inspect(seller,'seller-verification','.payout-card');
  await profile(staff,'Staff tools');
  const tab=async name=>{
    await button(staff.locator('.staff-tabs'),name).click();
    await staff.locator('.staff:not([aria-busy])').waitFor();
  };
  await tab('Payouts');
  const card=staff.locator('.staff-payout');
  await card.locator('input').fill('acc_TestCoach0012A');
  await card.locator('select').selectOption('active');
  await card.locator('textarea').fill('Verified simulator account and destination.');
  await inspect(staff,'staff-onboarding','.staff-payout');
  await button(card,'Save payout status').click();
  await staff.getByText(/Payouts updated for/).waitFor();

  await payer.goto(base);
  await payer.locator('.xp-book').first().click();
  await button(payer,'Choose a time').click();
  const form=payer.locator('.dir-request');
  await form.locator('.bk-time').first().click();
  const submit=button(form,'Continue to checkout');
  await submit.click();
  assert.equal(await payer.locator('dialog.checkout').count(),0);
  await form.locator('[name=checkoutTerms]').check();
  await submit.click();
  const checkout=payer.locator('dialog.checkout');
  await inspect(payer,'checkout','dialog.checkout');
  await button(checkout,'Pay ₹315').click();
  await button(checkout,'Back').click();
  await button(checkout,'Pay ₹315').click();
  await button(checkout,'Pay').click();
  await payer.locator('.carbon-my-bookings').waitFor();
  const [order]=(await api(payer,'mine')).requests;
  assert.equal(order.paid,31500);
  assert.equal(order.payoutStatus,'held');
  assert.ok(order.invoice);
  assert.equal((await api(seller,'earnings')).totals.all.held,25500);
  await profile(seller,'Pro dashboard');
  await button(seller,'Earnings').click();
  await seller.locator('.earnings-list .earning').waitFor();
  await inspect(seller,'earnings','.earnings-page');
  await button(seller,'Receipt '+order.invoice).click();
  await seller.locator('dialog.receipt .receipt-summary').waitFor();
  await seller.keyboard.press('Escape');
  const caseId='disp_'+randomUUID().slice(0,8);
  await dispute(order.paymentId,'created',caseId);
  await tab('Payments');
  await staff.getByText(caseId,{exact:false}).first().waitFor();
  // List markers sit in the padding, so without it they fall outside the panel.
  assert.ok(await staff.locator('.staff-proof ul').first().evaluate(ul=>parseFloat(getComputedStyle(ul).paddingLeft)>=16));
  await inspect(staff,'staff-dispute','.staff-grid');
  assert.equal((await api(seller,'earnings')).items[0].status,'dispute');
  await dispute(order.paymentId,'won',caseId);
  await api(payer,'unit',{id:order.id,op:'cancel',cancelReason:'player_cancel_early'});
  await profile(payer,'Payment history');
  await payer.locator('.ac-transactions').getByText('Returned ₹300').waitFor();
  await inspect(payer,'payment-history','.ac-history');
  await button(payer,'View receipt').click();
  const receipt=payer.locator('dialog.receipt');
  await receipt.locator('.receipt-summary').getByText('₹15',{exact:true}).waitFor();
  await inspect(payer,'receipt','dialog.receipt');
  await payer.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true}));
  await button(receipt,'Copy receipt').click();
  assert.ok((await receipt.getByLabel('Receipt text').inputValue()).includes(order.invoice));
  const [file]=await Promise.all([payer.waitForEvent('download'),button(receipt,'Save receipt').click()]);
  assert.ok(readFileSync(await file.path(),'utf8').includes(order.invoice));
  await payer.keyboard.press('Escape');
  await receipt.waitFor({state:'hidden'});
  assert.ok(await payer.locator('.ac-history').isVisible());
  await tab('Reconciliation');
  const date=staff.locator('.staff-records input[type=date]');
  await date.fill(await date.getAttribute('max'));
  await staff.locator('.staff-records').getByRole('button',{name:/^Check /}).click();
  await staff.locator('.staff-records .staff-detail').getByText(/OK/).first().waitFor();
  await inspect(staff,'reconciliation','.staff-records');
  const [csv]=await Promise.all([staff.waitForEvent('download'),button(staff,'Download CSV').click()]);
  const rows=readFileSync(await csv.path(),'utf8');
  assert.ok(rows.includes(order.invoice) && rows.includes('"refund"'));
  assert.deepEqual(errors,[]);
  console.log('Passed seller verification, checkout, hold, disputes, refund, earnings, history, receipt, CSV and reconciliation.');
} catch(error) {
  for (const c of browser.contexts()) for (const p of c.pages()) console.error((await p.locator('body').innerText()).slice(-480));
  console.error(errors);
  throw error;
} finally {await browser.close();}
