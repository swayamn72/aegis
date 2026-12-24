// A real Cashfree sandbox payment through the app's payment window. No real money moves. Needs the internet:
//   powershell -File app\test\start.ps1 -Lane 2 -Payments cashfree
//   . scripts\local-postgres.ps1 | Out-Null; node app\test\cashfree.mjs 2 [screenshot folder]
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {account, errors, origin, phone, press, shot, signIn, step, test} from './kit.mjs';
import {makeStaff, sql, staff} from './staff.mjs';

const site = `http://localhost:${4183 + Number(process.argv[2] || 0)}`;
const keys = JSON.parse(readFileSync(new URL('../../.aegis/cashfree-test.json', import.meta.url), 'utf8'));
const cashfree = async (path, body) => (await fetch('https://sandbox.cashfree.com/pg/' + path, {...(body && {method: 'POST', body: JSON.stringify(body)}),
  headers: {'x-client-id': keys.id, 'x-client-secret': keys.secret, 'x-api-version': '2025-01-01', 'content-type': 'application/json'}})).json();
const wait = ms => new Promise(done => setTimeout(done, ms));
const upi = (session, id) => cashfree('orders/sessions', {payment_session_id: session, payment_method: {upi: {channel: 'collect', upi_id: id}}});
const answered = async order => {for (let i = 0; i < 50; i++) {const [p] = await cashfree(`orders/${order}/payments`); if (p && !/PENDING|NOT_ATTEMPTED/.test(p.payment_status)) return p.payment_status; await wait(1000);}};

await test(async () => {
  const demo = await account('DemoPlayer'), aman = await account('Rishi'), {coaches} = await demo('browse', {kind: 'session', limit: 12});
  const mira = coaches.find(c => c.tag === 'Mira').id;
  await step('staff activate payouts', async () => {
    makeStaff('Zoya', 'test');
    const send = await staff('Zoya');
    await (await account('Mira'))('payout_request');
    await send('staff_payout', {id: mira, kyc: 'active', providerAccount: 'coach_mira', note: 'Test'});
  });
  const d = await demo('detail', {coachId: mira}), offer = d.offers.find(o => o.units === 1), slot = d.slots.find(s => s > Date.now() / 1000 + 48 * 3600);
  const later = d.slots.find(s => s > slot);
  const start = (who, extra = {phone: '9000090000'}, at = slot) => who('checkout_start', {offerId: offer.id, revision: offer.revision, slot: at, checkoutTerms: '2026-12-23', ...extra});
  let order, rival, late;
  await step('an order needs a mobile number', async () => {
    assert.equal((await demo('me')).paymentProvider, 'cashfree');
    await assert.rejects(start(demo, {}), /latest Aegis app/);
    await assert.rejects(start(demo, {phone: '12345'}), /mobile number/);
    [order, rival] = await Promise.all([start(demo), start(aman)]);
    late = await start(await account('Zoya'), undefined, later);
    assert.match(order.session, /^session_/);
  });
  await step('confirming before paying books nothing', async () => {
    assert.equal((await demo('checkout_confirm', {paymentId: order.paymentId})).state, 'open');
  });
  await step('the app asks for a mobile number first', async () => {
    const page = await phone(), t = d.slots.filter(s => s > later)[0];
    await signIn(page, 'DemoPlayer');
    await page.goto(`${origin}/payments/checkout?${new URLSearchParams({coachId: mira, offerId: offer.id, revision: offer.revision, slot: t})}`);
    await page.getByLabel('Mobile number').fill('90000');
    await page.getByRole('checkbox').filter({visible: true}).last().click();
    const go = page.getByRole('button', {name: 'Continue to payment'}).filter({visible: true}).last();
    assert.ok(await go.isDisabled());
    await page.getByLabel('Mobile number').fill('+91 90000 90000');
    assert.equal(await page.getByLabel('Mobile number').inputValue(), '9000090000');
    await page.getByLabel('Mobile number').scrollIntoViewIfNeeded();
    await shot(page, '0-number');
    await press(page, 'Continue to payment');
    await page.getByRole('button', {name: /^Pay /}).filter({visible: true}).last().waitFor();
    await shot(page, '0-pay');
    await page.close();
  });
  // Pays on Cashfree's own page. Its pretend bank asks which answer to give.
  const pay = async (session, answer, name) => {
    const page = await phone({viewport: {width: 420, height: 860}});
    await page.goto(`${site}/pay.html#${new URLSearchParams({session})}`);
    await page.waitForURL(/cashfree\.com/, {timeout: 25000});
    await page.getByText('Pay Now').nth(1).waitFor({timeout: 20000});
    await shot(page, name + '-methods');
    await page.getByText('Pay Now').nth(1).click();
    await page.waitForURL(/simulator/, {timeout: 20000});
    await page.getByPlaceholder(/OTP/).fill('111000');
    await page.getByText(answer, {exact: true}).click();
    await page.getByRole('button', {name: 'Submit'}).click();
    return page;
  };
  const settled = async (who, paymentId, action = 'checkout_confirm') => {
    let r;
    for (let i = 0; i < 12; i++) {r = await who(action, {paymentId}); if (r.state !== 'open') break; await wait(1000);}
    return r;
  };
  // Both run together: the sandbox takes half a minute to decline a UPI request.
  const declined = upi(order.session, 'testfailure@gocash').then(() => answered(order.orderId));
  const paidLate = upi(late.session, 'testsuccess@gocash').then(() => answered(late.orderId));
  let first;
  await step('paying in the Cashfree window returns to the app', async () => {
    const page = await pay(rival.session, 'SUCCESS', '1');
    await page.waitForURL(/pay\.html\?done=1/, {timeout: 25000, waitUntil: 'commit'});
    assert.match(await page.locator('#back').getAttribute('href'), /^app\.aegis\.play:\/\/pay/);
    await shot(page, '2-back');
    assert.equal((await aman('checkout_status', {paymentId: rival.paymentId})).state, 'open', 'Coming back proves nothing by itself');
    await page.close();
  });
  await step('only a signed message counts, and it books once', async () => {
    const body = JSON.stringify({type: 'PAYMENT_SUCCESS_WEBHOOK', data: {order: {order_id: rival.orderId}}}), stamp = String(Date.now());
    const send = signature => fetch(`${site}/webhooks/cashfree`, {method: 'POST', body, headers: {'content-type': 'application/json', 'x-webhook-timestamp': stamp, 'x-webhook-signature': signature}});
    assert.ok((await send(Buffer.alloc(32).toString('base64'))).status >= 400);
    assert.equal((await aman('checkout_status', {paymentId: rival.paymentId})).state, 'open');
    const signature = createHmac('sha256', keys.secret).update(stamp + body).digest('base64');
    for (let i = 0; i < 2; i++) assert.ok((await send(signature)).ok);
    first = await settled(aman, rival.paymentId, 'checkout_status');
    assert.equal(first.state, 'booked');
    assert.equal((await aman('checkout_confirm', {paymentId: rival.paymentId})).requestId, first.requestId);
  });
  await step('a declined payment charges nothing and the order stays open', async () => {
    assert.equal(await declined, 'FAILED');
    assert.equal((await demo('checkout_confirm', {paymentId: order.paymentId})).state, 'open');
  });
  await step('paying again works, and losing the time is not a booking', async () => {
    const page = await pay(order.session, 'SUCCESS', '3');
    await page.waitForURL(/pay\.html\?done=1/, {timeout: 25000, waitUntil: 'commit'});
    const r = await settled(demo, order.paymentId);
    assert.equal(r.state, 'slot_taken');
    assert.ok(r.returnBy);
  });
  await step('money that arrives after an order expired is owed back, not booked', async () => {
    assert.match(late.paymentId, /^[0-9a-f-]{36}$/);
    assert.equal(await paidLate, 'SUCCESS');
    sql(`UPDATE payments SET status='failed' WHERE id='${late.paymentId}'`);
    await (await account('Zoya'))('checkout_confirm', {paymentId: late.paymentId});
    assert.match(sql(`SELECT status,slot_lost,provider_payment,request_id IS NULL FROM payments WHERE id='${late.paymentId}'`), /^failed\|t\|aegis_\w+-\d+\|t$/);
  });
  await step('the late payment is sent back in full', async () => {
    const refunds = await cashfree(`orders/${order.orderId}/refunds`);
    if (!refunds.length && (await cashfree(`orders/${order.orderId}/refunds`, {refund_id: 'void_' + order.orderId.slice(6), refund_amount: order.amount / 100})).code === 'ip_not_whitelisted') return console.log('NOT TESTED: Cashfree refuses refunds until this computer is on its approved list');
    assert.deepEqual(refunds.map(r => r.refund_amount), [order.amount / 100], JSON.stringify(refunds));
  });
  errors.length = 0; // Cashfree's own pages log warnings.
});
