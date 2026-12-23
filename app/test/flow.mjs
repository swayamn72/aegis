// Drives the browser build against the disposable server from test/start.ps1.
// Usage: node test/flow.mjs <origin> <accounts file> <screenshot folder>
import assert from 'node:assert/strict';
import {mkdirSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const {chromium} = createRequire(new URL('../../package.json', import.meta.url))('playwright');

const [origin, file, shots] = process.argv.slice(2);
mkdirSync(shots, {recursive: true});
const words = readFileSync(file, 'utf8').split(/\r?\n/).map(l => l.trim().split(/\s+/)).filter(l => l.length === 2);
const passwords = Object.fromEntries(words);
const browser = await chromium.launch({channel: 'msedge'});
const errors = [];
async function phone() {
  const context = await browser.newContext({viewport: {width: 393, height: 852}, deviceScaleFactor: 2, hasTouch: true, isMobile: true, timezoneId: 'Asia/Kolkata'});
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 300));});
  return page;
}
const shot = (page, name) => page.waitForTimeout(500).then(() => page.screenshot({path: `${shots}/${name}.png`}));
const press = (page, name, options = {}) => page.getByRole('button', {name, ...options}).filter({visible: true}).last().click();
const see = (page, text) => page.getByText(text).filter({visible: true}).last().waitFor();
async function signIn(page, user) {
  await page.goto(origin + '/sign-in');
  await page.getByLabel('Email or username').fill(user);
  await page.getByLabel('Password', {exact: true}).fill(passwords[user]);
  await press(page, 'Sign in', {exact: true});
  await see(page, '@' + user);
}
const step = async (name, run) => {await run(); console.log('ok', name);};
try {
  const player = await phone(), pro = await phone();
  await step('guest explores', async () => {
    await player.goto(origin);
    await see(player, 'Mira');
    await see(player, /Rift/);
    await shot(player, '1-explore');
  });
  await step('wrong password is explained', async () => {
    await player.goto(origin + '/sign-in');
    await player.getByLabel('Email or username').fill('DemoPlayer');
    await player.getByLabel('Password', {exact: true}).fill('not the password');
    await press(player, 'Sign in', {exact: true});
    await see(player, 'Check your email or username and password.');
    await shot(player, '2-sign-in');
  });
  await step('player and pro sign in', () => Promise.all([signIn(player, 'DemoPlayer'), signIn(pro, 'Rift')]));
  await step('session survives a restart', async () => {
    await player.reload();
    await see(player, '@DemoPlayer');
  });
  await step('coach profile', async () => {
    await press(player, /^Book ₹/);
    await see(player, 'One match together');
    await shot(player, '3-coach');
  });
  await step('booking', async () => {
    await press(player, 'Choose a time');
    await see(player, 'Available times');
    await player.getByRole('button', {name: /^\d+:\d\d [AP]M$/}).filter({visible: true}).last().click();
    await shot(player, '4-book');
    await press(player, 'Request booking');
    await see(player, 'Request sent');
    await shot(player, '5-sent');
    await press(player, 'View my bookings');
    await see(player, 'Waiting for reply');
  });
  await step('pro accepts', async () => {
    await pro.goto(origin + '/bookings');
    await press(pro, 'Accept');
    await see(pro, 'Confirmed');
  });
  await step('live chat both ways', async () => {
    await player.reload();
    await shot(player, '6-bookings');
    await press(player, 'Open chat');
    await press(pro, 'Open chat');
    await see(player, 'Say hello');
    await player.waitForTimeout(1500);
    await player.getByLabel('Message Rift').fill('Hey! Which server?');
    const sent = Date.now();
    await press(player, 'Send');
    await see(pro, 'Hey! Which server?');
    const took = Date.now() - sent;
    console.log('   delivered in', took, 'ms');
    assert.ok(took < 3000, 'The socket, not the 5 s fallback, must deliver.');
    await pro.getByLabel('Message DemoPlayer').fill('Mumbai. See you tonight!');
    await press(pro, 'Send');
    await see(player, 'Mumbai. See you tonight!');
    await shot(player, '7-chat');
  });
  await step('inbox, profile, sign out', async () => {
    await player.goto(origin + '/inbox');
    await see(player, 'Rift');
    await player.goto(origin + '/profile');
    await shot(player, '8-profile');
    await press(player, 'Sign out');
    await see(player, 'Join Aegis');
    await player.reload();
    await see(player, 'Join Aegis');
  });
  await step('directory with game filter', async () => {
    await player.goto(origin + '/coaches?kind=session');
    await see(player, 'Mira');
    await press(player, 'BGMI', {exact: true});
    await player.getByText('Mira').filter({visible: true}).waitFor({state: 'detached'});
    await see(player, 'Rishi');
    await shot(player, '9-coaches');
  });
  assert.deepEqual([...new Set(errors)], [], 'browser errors');
  console.log('PASSED');
} catch (error) {
  for (const [c, context] of browser.contexts().entries()) await context.pages()[0]?.screenshot({path: `${shots}/fail-${c}.png`});
  console.error([...new Set(errors)].join('\n'));
  throw error;
} finally {await browser.close();}
