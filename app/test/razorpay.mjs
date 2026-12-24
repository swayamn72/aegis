// A real Razorpay test payment through the app's payment window. No real money moves. Needs the internet:
//   powershell -File app\test\start.ps1 -Lane 2 -Payments test
//   . scripts\local-postgres.ps1 | Out-Null; node app\test\razorpay.mjs 2 [screenshot folder]
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {account, errors, phone, shot, step, test} from './kit.mjs';
import {makeStaff, staff} from './staff.mjs';

const site = `http://127.0.0.1:${4183 + Number(process.argv[2] || 0)}`;
const keys = JSON.parse(readFileSync(new URL('../../.aegis/razorpay-test.json', import.meta.url), 'utf8'));
const razorpay = async (path, body, key) => (await fetch('https://api.razorpay.com/v1/' + path, {...(body && {method: 'POST', body: JSON.stringify(body)}),
  headers: {...(body && {'content-type': 'application/json', 'x-refund-idempotency': key}), authorization: 'Basic ' + Buffer.from(`${keys.id}:${keys.secret}`).toString('base64')}})).json();
const wait = ms => new Promise(done => setTimeout(done, ms));

await test(async () => {
  const demo = await account('DemoPlayer'), {coaches} = await demo('browse', {kind: 'session', limit: 12});
  const mira = coaches.find(c => c.tag === 'Mira').id;
  await step('staff activate payouts', async () => {
    try {makeStaff('Zoya', 'test');} catch (e) {if (!/already in that state/.test(e.message)) throw e;}
    const send = await staff('Zoya');
    await (await account('Mira'))('payout_request');
    await send('staff_payout', {id: mira, kyc: 'active', providerAccount: 'acc_TestCoach00000', note: 'Test'}).catch(e => {if (!/already|change/i.test(e.message)) throw e;});
  });
  const d = await demo('detail', {coachId: mira}), offer = d.offers.find(o => o.units === 1);
  let order, proof;
  await step('the server creates a real Razorpay order', async () => {
    order = await demo('checkout_start', {offerId: offer.id, revision: offer.revision, slot: d.slots.find(s => s > Date.now() / 1000 + 48 * 3600), checkoutTerms: '2026-12-23'});
    const real = await razorpay('orders/' + order.orderId);
    assert.deepEqual([real.amount, real.status], [order.amount, 'created']);
  });
  /** Choose a bank in the app's payment window, then how the bank answers. */
  const bankAnswers = async (answer, shots) => {
    // Doubled resolution shrinks Razorpay's frame in screenshots only.
    const page = await phone({viewport: {width: 420, height: 860}, deviceScaleFactor: 1});
    await page.goto(`${site}/pay.html#${new URLSearchParams({order: order.orderId, key: order.keyId, amount: order.amount})}`);
    await page.locator('iframe.razorpay-checkout-frame').waitFor();
    const f = page.frameLocator('iframe.razorpay-checkout-frame').first();
    await f.locator('input[type=tel], input[name=contact]').first().pressSequentially('9000090000', {delay: 60});
    await f.getByRole('button', {name: 'Continue'}).click();
    await f.getByText('Netbanking', {exact: true}).first().click();
    if (shots) await shot(page, '1-methods');
    const opened = page.waitForEvent('popup');
    await f.getByText('Canara Bank', {exact: true}).first().click();
    await wait(1500);
    if (!page.context().pages()[1]) await f.getByRole('button', {name: 'Continue'}).click();
    const bank = await opened;
    await bank.getByRole('button', {name: answer}).click({timeout: 25000});
    return page;
  };
  await step('a declined payment charges nothing and the order stays open', async () => {
    const page = await bankAnswers('Failure');
    let tries;
    for (let i = 0; i < 15 && !(tries = (await razorpay(`orders/${order.orderId}/payments`)).items)?.some(p => p.status === 'failed'); i++) await wait(1000);
    assert.deepEqual(tries.map(p => p.status), ['failed']);
    await shot(page, '2-declined');
    assert.equal((await demo('checkout_status', {paymentId: order.paymentId})).state, 'open');
    await page.close();
  });
  await step('paying the same order again works', async () => {
    const page = await bankAnswers('Success', true);
    await page.getByText('Payment sent.').waitFor({timeout: 25000});
    const back = new URL(await page.locator('#back').getAttribute('href'));
    assert.equal(back.protocol + '//' + back.host, 'app.aegis.play://pay');
    proof = {paymentId: order.paymentId, providerPayment: back.searchParams.get('payment'), signature: back.searchParams.get('signature')};
    await shot(page, '3-paid');
    assert.equal((await razorpay('payments/' + proof.providerPayment)).status, 'authorized', 'Nothing is collected before the time is ours');
  });
  let status;
  await step('a changed signature books nothing', async () => {
    await assert.rejects(demo('checkout_confirm', {...proof, signature: '0'.repeat(64)}));
    assert.equal((await demo('checkout_status', {paymentId: order.paymentId})).state, 'open');
  });
  await step('the signed payment is collected and booked once', async () => {
    status = await demo('checkout_confirm', proof);
    for (let i = 0; i < 15 && status.state !== 'booked'; i++) {await wait(1000); status = await demo('checkout_status', {paymentId: order.paymentId});}
    assert.equal(status.state, 'booked');
    assert.equal((await razorpay('payments/' + proof.providerPayment)).status, 'captured');
    assert.equal((await demo('checkout_confirm', proof)).requestId, status.requestId);
  });
  await step('Razorpay accepts our refund request, once', async () => {
    // Without Route the coach's share can't be held, so Aegis leaves such an order to staff. Check the refund call itself.
    const key = 'refund-' + order.paymentId, body = {amount: offer.price * 100, speed: 'normal', receipt: key};
    const first = await razorpay(`payments/${proof.providerPayment}/refund`, body, key), again = await razorpay(`payments/${proof.providerPayment}/refund`, body, key);
    assert.deepEqual([first.amount, first.receipt, first.payment_id], [body.amount, key, proof.providerPayment], JSON.stringify(first));
    assert.match(first.status, /^(processed|pending)$/);
    assert.equal(again.id, first.id, JSON.stringify(again));
  });
  errors.length = 0; // Razorpay's own frame logs warnings.
});
