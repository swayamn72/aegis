// Checkout, receipts, refunds and earnings with the simulated provider, or the free-beta state when payments are off.
// Start the lane with -Payments fake. Setting up payouts needs DATABASE_URL, so run it from PowerShell:
//   . scripts\local-postgres.ps1 | Out-Null; node app\test\payments.mjs <lane> [screenshot folder]
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync, statSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {account, origin, passwords, phone, press, see, shot, signIn, step, test} from './kit.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const pages = {history: '/payments', earnings: '/payments/earnings', checkout: '/payments/checkout', receipt: '/payments/receipt/none'};
const button = (page, name) => page.getByRole('button', {name, exact: true}).filter({visible: true}).last();

function makeStaff(username) {
  const {database} = JSON.parse(readFileSync(`${root}.aegis/app-test-${process.argv[2]}.json`, 'utf8'));
  assert.match(database, /^aegis_carbon_app_\d+$/);
  assert.ok(URL.canParse(process.env.DATABASE_URL || ''), 'Set DATABASE_URL. See the top of this file.');
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.host, '127.0.0.1:55483');
  url.pathname = '/' + database;
  const built = ['debug', 'app-test/debug'].map(d => `${root}target/${d}/aegis.exe`).filter(f => statSync(f, {throwIfNoEntry: false}))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  try {execFileSync(built, ['staff-add', username], {stdio: 'pipe', cwd: root, env: {...process.env, DATABASE_URL: url.href, AEGIS_AUTO_MIGRATE: '0', AEGIS_PAYMENTS: 'fake'}});}
  catch (error) {throw new Error('staff-add failed: ' + String(error.stderr).slice(0, 200));}
}
/** Staff tools refuse the app, so sign in like a browser. */
async function staff(user) {
  let cookie = '';
  const send = async (action, input = {}) => {
    const res = await fetch(origin + '/api/market', {method: 'POST', headers: {'content-type': 'application/json', origin, cookie}, body: JSON.stringify({...input, action})});
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    const data = await res.json();
    if (!res.ok) throw new Error(`${action} ${res.status} ${data?.error}`);
    return data;
  };
  await send('login', {username: user, password: passwords[user]});
  return send;
}

await test(async () => {
  const demo = await account('DemoPlayer');
  const player = await phone();
  const sent = [];
  player.on('request', r => {if (r.url().endsWith('/api/market')) sent.push(JSON.parse(r.postData() || '{}').action);});
  const count = action => sent.filter(a => a === action).length;
  await signIn(player, 'DemoPlayer');

  if (!(await demo('me')).payments) {
    await step('payments off: every money screen explains itself', async () => {
      await player.goto(origin + '/profile');
      await see(player, 'Training');
      assert.equal(await player.getByRole('button', {name: /^Payments/}).count(), 0);
      for (const page of Object.values(pages)) {
        await player.goto(origin + page);
        await see(player, 'No payments yet');
      }
      await shot(player, 'off');
      assert.deepEqual(sent.filter(a => /checkout|receipt|payment_history|earnings|payout/.test(a)), []);
    });
    return;
  }

  const ids = Object.fromEntries((await Promise.all(['session', 'match_pack'].map(kind => demo('browse', {kind, limit: 12})))).flatMap(p => p.coaches).map(c => [c.tag, c.id]));
  // Each seller gets a time that clashes with none of the others, since one player books them all.
  const times = [], picked = {};
  const target = async (tag, again) => {
    const d = await demo('detail', {coachId: ids[tag]});
    const offer = d.offers.find(o => o.units === 1);
    if (again || !picked[tag]) times.push(picked[tag] = d.slots.find(s => s > Date.now() / 1000 + 48 * 3600 && times.every(t => Math.abs(t - s) >= 3600)));
    const input = {coachId: ids[tag], offerId: offer.id, revision: offer.revision, slot: picked[tag]};
    return {...input, offer, url: `${origin}/payments/checkout?${new URLSearchParams(input)}`};
  };
  const agree = async page => {
    assert.ok(await button(page, 'Continue to payment').isDisabled());
    await page.getByRole('checkbox').filter({visible: true}).last().click();
    await press(page, 'Continue to payment');
    await see(page, 'Test payment');
  };
  const rupees = n => '₹' + n.toLocaleString('en-IN');
  const total = offer => rupees(offer.price + Math.floor((offer.price * 5 + 50) / 100));

  const mira = await phone();
  await step('a seller without payouts cannot be paid', async () => {
    await player.goto((await target('Mira')).url);
    await see(player, 'Not taking paid bookings yet');
    await signIn(mira, 'Mira');
    await mira.goto(origin + pages.earnings);
    await see(mira, 'Payouts not set up');
    await shot(mira, '1-payouts');
    await press(mira, 'Request payouts');
    await see(mira, 'Payout request sent.');
    await see(mira, 'Waiting for setup');
  });
  await step('staff activate payouts', async () => {
    makeStaff('Zoya');
    const send = await staff('Zoya');
    for (const [i, tag] of ['Mira', 'Rift', 'Rishi', 'Dev', 'Isha'].entries()) {
      await (await account(tag))('payout_request');
      await send('staff_payout', {id: ids[tag], kyc: 'active', providerAccount: 'acc_TestCoach00' + String(i).padStart(3, '0'), note: 'Test'});
    }
    await (await account('Rishi'))('booking_settings', {booking_mode: 'approve_first'});
    await mira.reload();
    await see(mira, 'No payouts yet. Paid bookings appear here.');
    assert.equal(await mira.getByText('Waiting for setup').count(), 0);
  });
  await step('checkout: two taps, one payment', async () => {
    const t = await target('Mira');
    await player.goto(t.url);
    await see(player, 'GST included');
    await shot(player, '2-review');
    await agree(player);
    assert.equal(count('checkout_start'), 1);
    await shot(player, '3-pay');
    await button(player, 'Pay ' + total(t.offer)).evaluate(el => {el.click(); el.click(); el.click();});
    await see(player, 'You’re booked');
    assert.deepEqual([count('checkout_fake'), count('checkout_confirm')], [1, 1]);
    await shot(player, '4-booked');
    await press(player, 'View receipt');
    await see(player, 'Total paid');
    await shot(player, '5-receipt');
  });
  await step('receipt is shared as text', async () => {
    await player.evaluate(() => Object.defineProperty(navigator, 'share', {configurable: true, value: async d => {window.shared = d;}}));
    await press(player, 'Share receipt');
    await player.waitForFunction(() => window.shared);
    const {text} = await player.evaluate(() => window.shared);
    assert.match(text, /^Receipt\nReceipt number {2}\S+/);
    assert.match(text, /No real money moves\.$/);
  });
  await step('a failed payment charges nothing and can start again', async () => {
    await player.goto((await target('Rift')).url);
    await agree(player);
    await press(player, 'Make it fail');
    await see(player, 'Payment failed');
    await shot(player, '6-failed');
    await press(player, 'Start again');
    await see(player, 'Continue to payment');
  });
  await step('leaving and coming back keeps the same checkout', async () => {
    const before = count('checkout_start');
    await agree(player);
    await player.goto(origin + pages.history);
    await see(player, 'Finish your checkout');
    await see(player, 'Failed');
    await shot(player, '7-unfinished');
    await press(player, /^Finish your checkout/);
    await see(player, 'Test payment');
    assert.equal(count('checkout_start'), before + 1);
  });
  await step('a payment sent into a dead connection is checked, never repeated', async () => {
    const starts = count('checkout_start');
    await player.route('**/api/market', route => /checkout_confirm/.test(route.request().postData() || '') ? route.abort() : route.continue());
    await button(player, 'Pay ' + total((await target('Rift')).offer)).click();
    await see(player, /Please do not pay again/);
    await shot(player, '8-stuck');
    await player.unroute('**/api/market');
    // Another offer must not open while this payment is unresolved.
    await player.goto((await target('Isha')).url);
    await see(player, 'One match together');
    await see(player, /Checking never charges you twice/);
    await press(player, 'Check again');
    await see(player, 'You’re booked');
    assert.equal(count('checkout_start'), starts);
    const paid = (await demo('payment_history')).items.filter(p => p.coach === 'Rift' && p.status === 'captured');
    assert.equal(paid.length, 1);
  });
  await step('a lost reply still ends as booked', async () => {
    await player.goto((await target('Isha')).url);
    await agree(player);
    await player.route('**/api/market', async route => {
      if (!/checkout_confirm/.test(route.request().postData() || '')) return route.continue();
      await route.fetch();
      await route.abort();
    });
    await player.getByRole('button', {name: /^Pay ₹/}).filter({visible: true}).last().click();
    await see(player, 'You’re booked');
    await player.unroute('**/api/market');
  });
  await step('approve first reserves the money', async () => {
    await player.goto((await target('Rishi')).url);
    await see(player, /has 24 hours to accept/);
    await agree(player);
    await player.getByRole('button', {name: /^Reserve ₹/}).filter({visible: true}).last().click();
    await see(player, 'Request sent');
    await shot(player, '9-reserved');
    await press(player, 'View my bookings');
    await see(player, 'Waiting for reply');
  });
  await step('someone else takes the time first', async () => {
    const t = await target('Dev');
    await player.goto(t.url);
    await agree(player);
    const aman = await account('Aman');
    const order = await aman('checkout_start', {offerId: t.offerId, revision: t.revision, slot: t.slot, checkoutTerms: '2026-12-23'});
    await see(player, '1 other is booking this slot right now');
    await aman('checkout_confirm', await aman('checkout_fake', {paymentId: order.paymentId, fail: false}));
    await see(player, 'That time is gone');
    await shot(player, '10-taken');
    await player.goto(t.url);
    await see(player, 'That time isn’t open');
  });
  await step('an old checkout expires', async () => {
    await player.goto((await target('Dev', true)).url);
    await agree(player);
    await player.evaluate(() => {
      const key = Object.keys(localStorage).find(k => k.startsWith('aegis.checkout.'));
      localStorage.setItem(key, JSON.stringify({...JSON.parse(localStorage.getItem(key)), opened: Date.now() - 21 * 60_000}));
    });
    await player.reload();
    await see(player, 'Checkout expired');
  });
  await step('a refund shows for both sides', async () => {
    const order = (await demo('mine')).requests.find(r => r.coach === 'Mira');
    await demo('unit', {id: order.id, revision: order.revision, op: 'cancel', cancelReason: order.cancelQuote.reason});
    for (let i = 0; i < 40 && !(await demo('payment_history')).items.some(p => p.coach === 'Mira' && p.refunded); i++) await player.waitForTimeout(500);
    await player.goto(origin + pages.history);
    await see(player, /^Returned ₹/);
    await shot(player, '11-history');
    await player.getByRole('button', {name: /Partly refunded.*View receipt/}).filter({visible: true}).last().click();
    await see(player, 'Net total after refunds');
    await shot(player, '12-refunded');
    await mira.reload();
    await see(mira, /^Returned ₹/);
    await shot(mira, '13-returned');
    const rift = await phone();
    await signIn(rift, 'Rift');
    await rift.goto(origin + pages.earnings);
    await see(rift, /^On hold until/);
    await shot(rift, '14-earnings');
    await rift.getByRole('button', {name: /View receipt/}).filter({visible: true}).last().click();
    await see(rift, 'Payment status');
  });
  await step('someone else’s receipt stays private', async () => {
    const {id} = (await demo('payment_history')).items.find(p => p.coach === 'Rift' && p.number);
    await mira.goto(origin + '/payments/receipt/' + id);
    await see(mira, 'Couldn’t load this');
  });
  await step('a real provider sends people to the website', async () => {
    const starts = count('checkout_start');
    await player.route('**/api/market', async route => {
      if (JSON.parse(route.request().postData() || '{}').action !== 'me') return route.continue();
      const reply = await route.fetch();
      await route.fulfill({response: reply, json: {...await reply.json(), payments: 'test'}});
    });
    await player.goto((await target('Dev')).url);
    await see(player, 'Finish on the website');
    await shot(player, '15-website');
    assert.equal(count('checkout_start'), starts);
  });
  await step('signed out', async () => {
    const guest = await phone();
    await guest.goto(origin + pages.history);
    await see(guest, 'You’re signed out');
  });
});
