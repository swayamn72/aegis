// Profile tab and account screens. Usage: node test/account.mjs <lane> [screenshot folder]
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {account, origin, passwords, phone, press, see, shot, signIn, step, test} from './kit.mjs';

const run = Date.now().toString(36), secret = () => randomBytes(24).toString('base64url');
const adult = {birthDate: '1995-05-05', acceptTerms: true};
async function call(action, input = {}, token, expected = 200) {
  const res = await fetch(origin + '/api/market', {method: 'POST', body: JSON.stringify({...input, action}),
    headers: {'content-type': 'application/json', 'x-aegis-client': 'native', ...(token && {authorization: 'Bearer ' + token})}});
  const data = await res.json();
  assert.equal(res.status, expected, `${action} ${data?.error ?? ''}`);
  return data;
}
async function fresh(prefix) {
  const username = prefix + run, password = secret();
  passwords[username] = password;
  return {username, password, ...await call('register', {username, password, email: username + '@example.com', ...adult})};
}
const hop = async path => (await fetch(new URL(path, origin), {redirect: 'manual'})).headers.get('location');
/** The Google round trip as the phone sees it, ending at the app's return link. */
async function google(purpose, sub, input = {}, token) {
  const binding = secret();
  const {url} = await call('google_start', {...input, purpose, binding}, token);
  const back = await hop(await hop(`${url}&fake_sub=${sub}`));
  assert.match(back, /^app\.aegis\.play:\/\/google\?ticket=/);
  return {binding, ticket: new URL(back).searchParams.get('ticket')};
}
/** Complete the Google popup in the browser. It can't open app links, so hand the return link back as the system sheet would. */
async function googlePopup(page, open, sub) {
  const waiting = page.waitForEvent('popup');
  await open();
  const popup = await waiting;
  await popup.waitForSelector('input[name=fake_sub]');
  const state = await popup.locator('input[name=state]').first().inputValue();
  const url = await hop(await hop(`/auth/google/fake?state=${state}&fake_sub=${sub}`));
  await popup.evaluate(link => opener.postMessage({url: link, expoSender: localStorage.getItem('ExpoWebBrowserRedirectHandle')}, location.origin), url).catch(() => {});
}
const open = async (page, path, text) => {await page.goto(origin + path); await see(page, text);};
const fill = (page, label, value) => page.getByLabel(label, {exact: true}).filter({visible: true}).last().fill(value);

await test(async () => {
  const mira = await account('Mira');
  const page = await phone();
  await page.addInitScript(() => {navigator.share = async data => {(window.shared ??= []).push(data);};});
  const a = await fresh('Acc');

  await step('google sign-up at API level, with recovery codes', async () => {
    const sub = 'api-' + run, proof = await google('signin', sub), username = 'Gapi' + run;
    assert.deepEqual(await call('google_finish', proof), {needsAccount: true});
    await call('google_register', {...proof, username, ...adult, acceptTerms: false}, '', 400);
    await call('google_register', {...proof, binding: secret(), username, ...adult}, '', 400);
    const made = await call('google_register', {...proof, username, ...adult});
    assert.equal(made.recoveryCodes.length, 8);
    assert.deepEqual((await call('recovery_status', {}, made.token)).google, {linked: true, passwordSet: false});
    assert.equal((await call('google_finish', await google('signin', sub))).username, username);
    const password = secret();
    await call('recover', {username, code: made.recoveryCodes[0], password});
    await call('recover', {username, code: made.recoveryCodes[0], password}, '', 401);
    assert.equal((await call('login', {username, password})).username, username);
  });

  await step('profile menu', async () => {
    await page.goto(origin + '/profile');
    await see(page, 'Join Aegis');
    await shot(page, '01-signed-out');
    await signIn(page, a.username);
    await open(page, '/profile', '@' + a.username);
    await see(page, 'My player card');
    assert.equal(await page.getByText('Payments', {exact: true}).count(), 0);
    await shot(page, '02-profile');
  });
  await step('player profile', async () => {
    await press(page, /Edit player profile/);
    await see(page, 'Choose your mascot');
    await page.getByRole('radio', {name: 'Orange'}).click();
    await press(page, 'Add game');
    await press(page, 'VALORANT');
    await see(page, 'Your rank in VALORANT');
    await shot(page, '03-rank');
    await press(page, 'Diamond 2');
    await see(page, 'Diamond 2');
    await shot(page, '04-player-profile');
    await press(page, 'Save profile');
    await see(page, 'My player card');
    const {token} = await call('login', a);
    const saved = await call('player_profile', {}, token);
    assert.equal(saved.mascot, 'orange');
    assert.deepEqual(saved.games, [{slug: 'valorant', rank: 'Diamond 2'}]);
  });
  await step('recovery codes', async () => {
    await press(page, 'Security and privacy');
    await see(page, '8 left');
    await shot(page, '05-security');
    await press(page, /^Recovery codes/);
    await see(page, '8 codes left');
    await fill(page, 'Current password', 'not my password');
    await press(page, 'Create new codes');
    await see(page, 'Incorrect current password.');
    await shot(page, '06-recovery');
    await fill(page, 'Current password', a.password);
    await press(page, 'Create new codes');
    await see(page, 'Save these codes');
    await shot(page, '07-codes');
    await press(page, 'Save or share');
    const text = await page.evaluate(() => window.shared.at(-1).text);
    a.codes = text.match(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/gm);
    assert.equal(a.codes.length, 8);
    await press(page, 'I’ve saved them');
    await see(page, 'Signed-in devices');
  });
  await step('link and remove Google in the browser', async () => {
    await press(page, /^Google sign-in/);
    await see(page, 'Not linked');
    await fill(page, 'Current password', a.password);
    await googlePopup(page, () => press(page, 'Link Google account'), 'link-' + run);
    await see(page, 'You can sign in with Google or your password.');
    await shot(page, '08-google');
    assert.equal((await call('google_finish', await google('signin', 'link-' + run))).username, a.username);
    await fill(page, 'Current password', a.password);
    await press(page, 'Remove Google sign-in');
    await see(page, 'Not linked');
  });
  await step('devices', async () => {
    const other = await call('login', {...a, label: 'Android phone'});
    await open(page, '/account/devices', 'This device');
    await see(page, 'Android phone');
    await shot(page, '09-devices');
    await press(page, 'Sign out Android phone', {exact: true});
    await page.waitForTimeout(800);
    assert.equal(await call('me', {}, other.token), null);
    await see(page, 'This device');
  });
  await step('change password with a code', async () => {
    await open(page, '/account/security', '8 left');
    await press(page, /^Change password/);
    await see(page, 'Use one of your saved recovery codes.');
    await fill(page, 'Recovery code', a.codes[0]);
    a.password = passwords[a.username] = secret();
    await fill(page, 'New password', a.password);
    await shot(page, '10-change-password');
    await press(page, 'Change password', {exact: true});
    await see(page, 'My player card');
    a.token = (await call('login', a)).token;
    assert.equal((await call('recovery_status', {}, a.token)).remaining, 7);
  });
  await step('report, block and unblock', async () => {
    await open(page, '/account/report?name=Zoya', 'What happened?');
    await press(page, 'Harassment');
    await fill(page, 'Note (optional)', 'Test note');
    await shot(page, '11-report');
    await press(page, 'Send report');
    await see(page, 'Report sent');
    await press(page, 'Block Zoya too');
    await see(page, 'Zoya is blocked');
    await open(page, '/account/blocked', '@Zoya');
    await shot(page, '12-blocked');
    await press(page, 'Unblock');
    await see(page, 'No one is blocked');
    assert.deepEqual((await call('blocks', {}, a.token)).blocks, []);
  });
  await step('a waitlist notice opens the coach', async () => {
    const coach = (await call('browse', {kind: 'session', limit: 20})).coaches.find(c => c.tag === 'Mira');
    const {slots} = await call('detail', {coachId: coach.id});
    await mira('availability_save', {username: 'Mira', slots: []});
    await call('waitlist_join', {coach: coach.id}, a.token);
    const later = (Math.floor(Date.now() / 3600000) + 24 * 20) * 3600;
    await mira('availability_save', {username: 'Mira', slots: slots.length ? slots : [later, later + 3600]});
    await page.goto(origin + '/profile');
    await page.getByRole('button', {name: 'Notifications, 1 new'}).waitFor();
    await shot(page, '13-badge');
    await press(page, 'Notifications, 1 new');
    await see(page, 'A time opened with @Mira');
    await shot(page, '14-notifications');
    await page.waitForTimeout(500);
    assert.equal((await call('notices', {}, a.token)).unseen, 0);
    await press(page, /A time opened/);
    await see(page, /^Book ₹|Choose a time/);
  });
  await step('help and decisions', async () => {
    await open(page, '/account/help', 'Policies');
    await shot(page, '15-help');
    await press(page, 'Decisions and appeals');
    await see(page, 'No decisions yet');
    // Staff decisions need a staff account, so only their display is checked, with a sample reply.
    await page.route('**/api/market', route => route.request().postDataJSON()?.action === 'support_decisions'
      ? route.fulfill({json: {decisions: [{id: 4, at: 1798000000, kind: 'report_upheld', role: 'reporter', reason: 'booking'}, {id: 2, at: 1797000000, kind: 'pro_rejected', role: 'owner', reason: 'new-code'}], next: null}}) : route.continue());
    await open(page, '/account/decisions', 'Your report was upheld');
    await see(page, 'We can’t share further details about this decision.');
    await shot(page, '16-decisions');
    await page.unroute('**/api/market');
  });
  await step('data export', async () => {
    await open(page, '/account/data', 'Get a copy');
    let failed = false;
    await page.route('**/api/market', route => {
      if (failed || route.request().postDataJSON()?.action !== 'export') return route.continue();
      failed = true;
      return route.fulfill({status: 429, json: {error: 'Too many requests. Please try again later.'}});
    });
    await press(page, 'Get a copy of my data');
    await see(page, 'Too many requests. Please try again later.');
    await press(page, 'Try again');
    await see(page, 'All done. Keep your copy private.');
    await shot(page, '17-data');
    const copy = JSON.parse(await page.evaluate(() => window.shared.at(-1).text));
    assert.equal(copy.account.username, a.username);
    assert.equal(copy.player_profile.mascot, 'orange');
    assert.equal(copy.notices.length, 1);
  });
  await step('delete account', async () => {
    await press(page, 'Delete account');
    await see(page, 'This can’t be undone');
    await fill(page, 'Current password', a.password);
    assert.ok(await page.getByRole('button', {name: 'Delete my account'}).filter({visible: true}).isDisabled());
    await fill(page, 'Type DELETE to confirm', 'DELETE');
    await shot(page, '18-delete');
    await press(page, 'Delete my account');
    await see(page, 'Account deleted');
    await shot(page, '19-deleted');
    await call('login', a, '', 401);
    await press(page, 'Done');
    await open(page, '/profile', 'Join Aegis');
  });

  const g = 'Goo' + run;
  await step('google sign-up in the browser', async () => {
    await page.goto(origin + '/sign-in');
    await googlePopup(page, () => press(page, 'Continue with Google'), 'ui-' + run);
    await see(page, 'Pick a username');
    await fill(page, 'Username', g);
    await fill(page, 'Date of birth (18 or over)', '05/05/1995');
    await page.getByRole('checkbox').click();
    await shot(page, '20-google-username');
    await press(page, 'Create account', {exact: true});
    await see(page, 'Save these codes');
    await press(page, 'I’ve saved them');
    await see(page, 'Choose your mascot');
    await shot(page, '21-setup');
    await press(page, 'Skip for now');
    await open(page, '/profile', '@' + g);
  });
  await step('google-only account confirms with Google', async () => {
    await open(page, '/account/recovery', 'You sign in with Google, so confirm with the same Google account.');
    await googlePopup(page, () => press(page, 'Confirm with Google'), 'wrong-' + run);
    await see(page, 'Use the Google account linked to this Aegis account.');
    await googlePopup(page, () => press(page, 'Confirm with Google'), 'ui-' + run);
    await see(page, 'Save these codes');
    await open(page, '/account/delete', 'This can’t be undone');
    await fill(page, 'Type DELETE to confirm', 'DELETE');
    await googlePopup(page, () => press(page, 'Confirm with Google'), 'ui-' + run);
    await see(page, 'Account deleted');
  });
  await step('sign out everywhere', async () => {
    const b = await fresh('Out');
    await page.goto(origin + '/profile');
    await signIn(page, b.username);
    await open(page, '/account/devices', 'This device');
    await press(page, 'Sign out of all devices');
    await see(page, 'Join Aegis');
    assert.equal(await call('me', {}, b.token), null);
    await open(page, '/account/security', 'You’re signed out');
  });
});
