// Shared browser helpers for the app tests. Usage: node test/<name>.mjs <lane> [screenshot folder]
import assert from 'node:assert/strict';
import {mkdirSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const {chromium} = createRequire(new URL('../../package.json', import.meta.url))('playwright');

const lane = Number(process.argv[2] || 0);
export const shots = process.argv[3];
if (shots) mkdirSync(shots, {recursive: true});
export const origin = `http://localhost:${8099 + lane}`;
const state = JSON.parse(readFileSync(new URL(`../../.aegis/app-test${lane ? '-' + lane : ''}.json`, import.meta.url), 'utf8'));
export const passwords = Object.fromEntries(readFileSync(state.accounts, 'utf8').split(/\r?\n/).map(l => l.trim().split(/\s+/)).filter(l => l.length === 2));
export const errors = [];
let browser;

/** Pass `fresh: true` for a genuine first launch, which opens the onboarding. */
export async function phone({fresh = false, ...options} = {}) {
  const context = await browser.newContext({viewport: {width: 393, height: 852}, deviceScaleFactor: 2, hasTouch: true, isMobile: true, timezoneId: 'Asia/Kolkata', ...options});
  if (!fresh) await context.addInitScript(() => localStorage.getItem('aegis.onboarding') ?? localStorage.setItem('aegis.onboarding', '{"done":true,"guest":true}'));
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 300));});
  return page;
}
export const shot = async (page, name) => {
  if (!shots) return;
  await page.waitForTimeout(500);
  await page.screenshot({path: `${shots}/${name}.png`});
};
/** Screens below the current one stay mounted, so always take the visible, topmost match. */
export const press = (page, name, options = {}) => page.getByRole('button', {name, ...options}).filter({visible: true}).last().click();
export const see = (page, text) => page.getByText(text).filter({visible: true}).last().waitFor();
export async function signIn(page, user) {
  await page.goto(origin + '/sign-in');
  await page.getByLabel('Email or username').fill(user);
  await page.getByLabel('Password', {exact: true}).fill(passwords[user]);
  await press(page, 'Sign in', {exact: true});
  await see(page, '@' + user);
}
export const step = async (name, run) => {await run(); console.log('ok', name);};
/** Call the API directly as a seeded account, for setting up the other side of a test. */
export async function account(user) {
  const send = async (action, input, token) => {
    const res = await fetch(origin + '/api/market', {method: 'POST', headers: {'content-type': 'application/json', 'x-aegis-client': 'native', ...(token && {authorization: 'Bearer ' + token})},
      body: JSON.stringify({...input, action})});
    const data = await res.json();
    if (!res.ok) throw new Error(`${action} ${res.status} ${data?.error}`);
    return data;
  };
  const {token} = await send('login', {username: user, password: passwords[user], label: 'test'});
  return (action, input = {}) => send(action, input, token);
}
export async function test(run) {
  browser = await chromium.launch({channel: 'msedge'});
  try {
    await run();
    assert.deepEqual([...new Set(errors)], [], 'browser errors');
    console.log('PASSED');
  } catch (error) {
    if (shots) for (const [n, context] of browser.contexts().entries()) await context.pages()[0]?.screenshot({path: `${shots}/fail-${n}.png`}).catch(() => {});
    console.error([...new Set(errors)].join('\n'));
    console.error(error.message);
    process.exitCode = 1;
  } finally {await browser.close();}
}
