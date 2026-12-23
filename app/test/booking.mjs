// One booking's life for both sides. Usage: node test/booking.mjs <lane> [screenshot folder]
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {account, origin, phone, press, see, shot, signIn, step, test} from './kit.mjs';

const lane = Number(process.argv[2] || 0), root = fileURLToPath(new URL('../..', import.meta.url));
const {database} = JSON.parse(readFileSync(`${root}/.aegis/app-test${lane ? '-' + lane : ''}.json`, 'utf8'));
assert.match(database, /^aegis_carbon_app_\d+$/);
/** Runs only against this lane's disposable database. The password stays inside PowerShell. */
const sql = text => execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `$ErrorActionPreference='Stop'
. .\\scripts\\local-postgres.ps1 | Out-Null
$u=[uri]$env:DATABASE_URL; $user,$pass=$u.UserInfo.Split(':'); $env:PGPASSWORD=[uri]::UnescapeDataString($pass)
& "$env:ProgramFiles\\PostgreSQL\\18\\bin\\psql.exe" -X -w -h $u.Host -p $u.Port -U $user -d $env:TEST_DB -v ON_ERROR_STOP=1 -qtAc $env:TEST_SQL
exit $LASTEXITCODE`], {cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: {...process.env, TEST_DB: database, TEST_SQL: text}}).trim();
const now = () => Math.floor(Date.now() / 1000);
/** Move a scheduled hour into the past, as the root tests do. Past hours stay reserved, so each run uses its own. */
let hours = 2 + Math.random() * 40;
function pass(id) {
  hours += 2;
  assert.match(id, /^[a-f0-9-]{36}$/);
  const slot = (Math.floor(now() / 60) - Math.round(hours * 60)) * 60;
  sql(`BEGIN; UPDATE reserved_slots h SET slot=${slot} FROM coach_requests r WHERE r.id='${id}' AND h.request_id=r.id AND h.slot=r.slot; UPDATE coach_requests SET slot=${slot} WHERE id='${id}'; COMMIT`);
}
const offerOf = async (api, extra) => (await api('offer', {format: 'duo', price: 500, focus: ['aim'], description: 'Made for the booking test.', ...extra})).id;

/** Runs when the server was started with -Payments fake. */
async function paid(player, seller, coachId) {
  await seller('payout_request');
  sql(`UPDATE payout_accounts SET kyc='active',provider='razorpay',provider_account='acc_TestBooking001' WHERE account_id='${coachId}'`);
  const {offers, slots} = await player('detail', {coachId});
  const page = await phone();
  await signIn(page, 'Aman');
  await step('paid offer leads to checkout', async () => {
    await page.goto(origin + '/coach/' + coachId);
    await press(page, 'Choose a time');
    await page.getByRole('button', {name: /^\d+:\d\d [AP]M$/}).filter({visible: true}).last().click();
    await press(page, 'Continue to checkout');
    await page.waitForURL(/payments\/checkout\?.*slot=\d+/);
  });
  await step('cancelling shows the refund first', async () => {
    const {paymentId} = await player('checkout_start', {checkoutTerms: '2026-12-23', offerId: offers[0].id, slot: slots.at(-1)});
    const {requestId} = await player('checkout_confirm', await player('checkout_fake', {paymentId}));
    await page.goto(origin + '/booking/' + requestId);
    await see(page, /You’ll get back ₹475 \(everything except the ₹24 service fee\)/);
    await see(page, 'View receipt');
    await shot(page, 'paid-1-cancel');
    await press(page, 'Cancel booking');
    await see(page, 'Booking cancelled');
    await see(page, /[Rr]efund/);
    await shot(page, 'paid-2-cancelled');
  });
}

await test(async () => {
  // Start clean, so an interrupted run never blocks the next one.
  sql("DELETE FROM reserved_slots; UPDATE coach_requests SET status='cancelled' WHERE status IN ('pending','accepted')");
  const [aman, kabir, zoya, mira, isha] = [await account('Aman'), await account('Kabir'), await account('Zoya'), await account('Mira'), await account('Isha')];
  const [a, k] = [await phone(), await phone()];
  const coachId = async (api, tag, kind) => (await api('browse', {kind, limit: 50})).coaches.find(c => c.tag === tag).id;
  const kabirId = await coachId(aman, 'Kabir', 'match_pack'), miraId = await coachId(aman, 'Mira', 'session'), ishaId = await coachId(aman, 'Isha', 'session');
  if ((await aman('me')).payments) return paid(aman, mira, miraId);
  const pack = await offerOf(kabir, {kind: 'match_pack', title: 'Two duo matches', game: 'bgmi', units: 2});
  const {slots} = await aman('detail', {coachId: kabirId});
  const later = slots.find(s => s > now() + 90000);
  const {id} = await aman('request', {coachId: kabirId, offerId: pack, slot: later});
  await signIn(a, 'Aman');
  await signIn(k, 'Kabir');

  await step('request, both sides', async () => {
    await a.goto(origin + '/bookings');
    await see(a, 'Waiting for reply');
    await press(a, /^Booking with Kabir/);
    await see(a, 'Free to cancel until Kabir accepts.');
    await shot(a, '01-pending-player');
    await k.goto(origin + '/bookings');
    await see(k, 'Wants to book you');
    await shot(k, '02-list-seller');
    await press(k, /^Booking with Aman/);
    await see(k, /New player|as a player/);
    await shot(k, '03-pending-seller');
    await press(k, 'Accept', {exact: true});
    await see(k, 'Confirmed');
  });
  await step('release a time and agree on another', async () => {
    await a.goto(origin + '/booking/' + id);
    await see(a, 'Matches 0 of 2');
    await shot(a, '04-confirmed');
    await press(a, 'Cancel time');
    await see(a, 'Choose a time together');
    await press(a, 'Propose a time');
    await see(a, 'Minutes past the hour');
    await a.getByRole('button', {name: /^\w{3},? \d+ \w+$/}).filter({visible: true}).nth(3).click();
    await press(a, '9:00 PM', {exact: true});
    await press(a, ':30', {exact: true});
    await shot(a, '05-pick-time');
    await press(a, 'Send this time');
    await see(a, 'Waiting for Kabir to accept your time');
    await k.reload();
    await see(k, 'Aman proposed a time');
    await shot(k, '06-proposal');
    await press(k, 'Decline time');
    await see(k, 'Choose a time together');
  });
  await step('a stale screen cannot act', async () => {
    const order = (await kabir('mine')).requests.find(r => r.id === id);
    await kabir('unit', {id, revision: order.revision, op: 'propose', slot: later});
    await assert.rejects(aman('unit', {id, revision: order.revision, op: 'dismiss'}), /changed/);
    await a.reload();
    await press(a, 'Accept time');
    await see(a, 'Confirmed');
  });
  await step('missed session gets a new time', async () => {
    pass(id);
    await a.reload();
    await see(a, 'Match 1 of 2');
    await shot(a, '07-missed');
    await press(a, 'Propose new time');
    await see(a, 'The time changes only if Kabir accepts.');
    await a.getByRole('button', {name: /^\w{3},? \d+ \w+$/}).filter({visible: true}).nth(4).click();
    await press(a, '10:00 PM', {exact: true});
    await press(a, 'Send this time');
    await see(a, /You proposed/);
    await k.reload();
    await see(k, /Accepting replaces the old time/);
    await press(k, 'Accept time');
    await see(k, 'Confirmed');
  });
  await step('both confirm every match', async () => {
    pass(id);
    await a.reload();
    await press(a, 'Match played');
    await see(a, 'Waiting for Kabir to confirm');
    await shot(a, '08-one-confirmed');
    await k.reload();
    await press(k, 'Match played');
    await see(k, 'Matches 1 of 2');
    await press(k, 'Propose a time');
    await k.getByRole('button', {name: /^\w{3},? \d+ \w+$/}).filter({visible: true}).nth(2).click();
    await press(k, '8:00 PM', {exact: true});
    await press(k, 'Send this time');
    await see(k, /You proposed/);
    await a.reload();
    await press(a, 'Accept time');
    await see(a, 'Confirmed');
    pass(id);
    await Promise.all([a.reload(), k.reload()]);
    await press(k, 'Match played');
    await see(k, 'Waiting for Aman to confirm');
    await press(a, 'Match played');
    await see(a, 'This booking just changed. Check it and try again.');
    await press(a, 'Match played');
    await see(a, 'Pack complete');
    await shot(a, '09-complete');
  });
  await step('reviews appear once both are in', async () => {
    await press(a, 'Submit review');
    await see(a, 'Choose a rating from 1 to 5 stars.');
    await a.getByRole('radio', {name: '4 stars'}).filter({visible: true}).click();
    await a.getByLabel('Comment (optional)').fill('Clear calls throughout both matches.');
    await shot(a, '10-rating');
    await press(a, 'Submit review');
    await see(a, /Your review is saved/);
    assert.equal((await kabir('mine')).requests.find(r => r.id === id).theirReview, null);
    await k.reload();
    await see(k, 'Rate Aman');
    await k.getByRole('radio', {name: '5 stars'}).filter({visible: true}).click();
    await press(k, 'Submit review');
    await see(k, 'Aman’s review');
    await a.reload();
    await see(a, 'Kabir’s review');
    await shot(a, '11-both-reviews');
  });
  await step('report a problem and answer it', async () => {
    await press(a, 'Report a problem');
    await see(a, 'What happened?');
    await press(a, 'Other', {exact: true});
    await press(a, 'Send report');
    await see(a, 'Add a note about what happened.');
    await press(a, 'Very late');
    await a.getByLabel('Note (optional)').fill('We started 35 minutes after our agreed time.');
    await shot(a, '12-problem');
    await press(a, 'Send report');
    await see(a, 'Problem reported');
    await k.reload();
    await see(k, 'Aman reported a problem: Very late');
    await press(k, 'Add your side');
    await k.getByLabel('Your side', {exact: true}).fill('My connection dropped. I told Aman in chat.');
    await shot(k, '13-your-side');
    await press(k, 'Send your side');
    await see(k, 'My connection dropped. I told Aman in chat.');
    await shot(k, '14-under-review');
    await k.goto(origin + '/bookings');
    await press(k, 'Past', {exact: true});
    await see(k, 'Completed');
  });

  const analysis = await offerOf(mira, {kind: 'gameplay_review', title: 'Replay analysis', game: 'valorant', format: 'solo', units: 2, turnaround_days: 2});
  const {id: vod} = await zoya('request', {coachId: miraId, offerId: analysis});
  await mira('respond', {id: vod, status: 'accepted'});
  const [z, m] = [await phone(), await phone()];
  await signIn(z, 'Zoya');
  await signIn(m, 'Mira');
  await step('gameplay review', async () => {
    await z.goto(origin + '/booking/' + vod);
    await z.getByLabel('Recording link', {exact: true}).fill('https://example.com/video');
    await press(z, 'Send recording');
    await see(z, 'Use an HTTPS YouTube, Twitch or Google Drive file link.');
    await shot(z, '15-bad-link');
    await z.getByLabel('Recording link', {exact: true}).fill('https://youtu.be/ReviewRoundEight');
    await press(z, 'Send recording');
    await see(z, 'Waiting for feedback from Mira');
    await m.goto(origin + '/booking/' + vod);
    await see(m, 'Recording ready to review');
    await shot(m, '16-recording');
    await press(m, 'Write feedback');
    await m.getByLabel('Written feedback', {exact: true}).fill('Your crosshair stayed at head height.\n\nNext time, call the flash first.');
    await shot(m, '17-feedback');
    await press(m, 'Deliver feedback');
    await see(m, /Waiting for Zoya to confirm/);
    await z.reload();
    await see(z, 'Your feedback is ready');
    await shot(z, '18-feedback-ready');
    await press(z, 'Confirm receipt');
    await see(z, 'Reviews 1 of 2');
    await press(z, 'Previous feedback');
    await see(z, /call the flash first/);
    await shot(z, '19-history');
  });
  await step('overdue review can be cancelled', async () => {
    await z.goto(origin + '/booking/' + vod);
    await z.getByLabel('Recording link', {exact: true}).fill('https://youtu.be/SecondRound');
    await press(z, 'Send recording');
    await see(z, 'Waiting for feedback from Mira');
    sql(`UPDATE coach_requests SET due=${now() - 60} WHERE id='${vod}'`);
    await z.reload();
    await see(z, 'Feedback is overdue');
    await press(z, 'Cancel overdue review');
    await see(z, 'Booking cancelled');
  });

  await step('coach profile: offer details and more reviews', async () => {
    // Older reviews need finished bookings, so add them to the disposable database.
    sql(`DELETE FROM reviews WHERE coach='${miraId}'`);
    sql(`WITH r AS (INSERT INTO coach_requests(id,coach_id,player_id,kind,price,status,created,offer_kind,title,units_total,units_done,valid_days,completed_at)
      SELECT gen_random_uuid()::text,c.id,p.id,'solo',475,'completed',${now()}-n*3600,'session','Aim',1,1,30,${now()}-n*3600
      FROM account_users c,account_users p,generate_series(1,13) n WHERE c.username='Mira' AND p.username='DemoPlayer' RETURNING id,coach_id,player_id,created)
      INSERT INTO reviews(request_id,coach,player,rating,text,created,revealed_at) SELECT id,coach_id,player_id,5,'Review from '||created,created,created FROM r`);
    sql(`UPDATE coach_profiles SET review_count=13,rating_sum=65 WHERE account_id='${miraId}'`);
    await z.goto(origin + '/coach/' + miraId);
    await press(z, 'Offer details');
    await see(z, 'Valid for');
    await shot(z, '20-offer-details');
    await z.goto(origin + '/coach/' + miraId);
    const cards = z.getByLabel('5 out of 5 stars');
    await cards.nth(9).waitFor();
    await shot(z, '21-coach');
    assert.equal(await cards.count(), 10);
    await press(z, 'More reviews');
    await cards.nth(12).waitFor();
    assert.equal(await cards.count(), 13);
    assert.equal(await z.getByRole('button', {name: 'More reviews'}).count(), 0);
  });
  await step('waitlist', async () => {
    await zoya('unblock', {targetId: ishaId});
    await isha('availability_save', {username: 'Isha', slots: []});
    await z.goto(origin + '/coach/' + ishaId);
    await press(z, 'Join waitlist');
    await see(z, 'You’re on the waitlist.');
    await shot(z, '22-waitlist');
    assert.equal((await zoya('detail', {coachId: ishaId})).waitlisted, true);
    await press(z, 'Leave waitlist');
    await see(z, /^Join the waitlist and/);
  });
  await step('own profile', async () => {
    await m.goto(origin + '/coach/' + miraId);
    await m.getByRole('button', {name: 'Edit availability'}).waitFor();
  });
  await step('report and block', async () => {
    await press(z, 'Report or block Isha');
    await press(z, 'Send report');
    await see(z, 'Choose a reason.');
    await press(z, 'No-show', {exact: true});
    await shot(z, '23-report');
    await press(z, 'Send report');
    await see(z, /Report sent|Already reported/);
    await press(z, 'Done', {exact: true});
    await press(z, 'Report or block Isha');
    await press(z, 'Block Isha');
    await see(z, 'You blocked Isha');
    await z.goto(origin + '/coach/' + ishaId);
    await see(z, 'That coach isn\'t available.');
  });
  await step('unknown booking and signed out', async () => {
    await z.goto(origin + '/booking/00000000-0000-4000-8000-000000000000');
    await see(z, 'Booking not found');
    const guest = await phone();
    await guest.goto(origin + '/booking/' + id);
    await see(guest, 'Sign in to see this booking');
  });
});
