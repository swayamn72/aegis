// Staff access for the payment tests, on a disposable local database only.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync, statSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {origin, passwords} from './kit.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

export function makeStaff(username, payments = 'fake') {
  const {database} = JSON.parse(readFileSync(`${root}.aegis/app-test-${process.argv[2]}.json`, 'utf8'));
  assert.match(database, /^aegis_carbon_app_\d+$/);
  assert.ok(URL.canParse(process.env.DATABASE_URL || ''), 'Set DATABASE_URL. See the top of the test.');
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.host, '127.0.0.1:55483');
  url.pathname = '/' + database;
  const built = ['debug', 'app-test/debug'].map(d => `${root}target/${d}/aegis.exe`).filter(f => statSync(f, {throwIfNoEntry: false}))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  try {execFileSync(built, ['staff-add', username], {stdio: 'pipe', cwd: root, env: {...process.env, DATABASE_URL: url.href, AEGIS_AUTO_MIGRATE: '0', AEGIS_PAYMENTS: payments}});}
  catch (error) {throw new Error('staff-add failed: ' + String(error.stderr).slice(0, 200));}
}
/** Run SQL on this lane's disposable database. */
export function sql(query) {
  const {database} = JSON.parse(readFileSync(`${root}.aegis/app-test-${process.argv[2]}.json`, 'utf8'));
  assert.match(database, /^aegis_carbon_app_\d+$/);
  return execFileSync(process.env.ProgramFiles + '\\PostgreSQL\\18\\bin\\psql.exe', ['-X', '-h', '127.0.0.1', '-p', '55483', '-U', 'aegis_dev', '-d', database, '-v', 'ON_ERROR_STOP=1', '-w', '-qtAc', query], {encoding: 'utf8', windowsHide: true, env: {...process.env, PGPASSWORD: new URL(process.env.DATABASE_URL).password}}).trim();
}
/** Staff tools refuse the app, so sign in like a browser. */
export async function staff(user) {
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
