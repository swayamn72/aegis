// Fill a NEW, empty local preview database with the demo listings for the Explore screen.
// The server at AEGIS_SEED_BASE must use the same DATABASE_URL and be started with
// AEGIS_REGISTER_PER_HOUR=20 or more. Nothing is deleted, and only rows made here are re-dated.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdirSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const base = process.env.AEGIS_SEED_BASE || 'http://127.0.0.1:4173';
assert.match(base, /^http:\/\/(127\.0\.0\.1|localhost):\d+$/, 'Seed only a local server.');
// Check before parsing: an invalid URL error would print the password.
assert.ok(URL.canParse(process.env.DATABASE_URL || ''), 'Set a valid DATABASE_URL.');
const url = new URL(process.env.DATABASE_URL);
const dbName = url.pathname.slice(1);
assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname) && url.port === '55483',
  'Seed only the local preview database on port 55483.');
assert.match(dbName, /^aegis_carbon_[A-Za-z0-9_]+$/, 'The database name must start with aegis_carbon_.');
assert.ok(['','?sslmode=disable'].includes(url.search) && !url.hash, 'Unsupported DATABASE_URL options.');

// Drop inherited PG* settings, since PGHOSTADDR could redirect the connection.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^PG/i.test(k)));
const run = (exe, args, extra) => execFileSync(exe, args, {stdio: 'pipe', encoding: 'utf8', env: {...env, ...extra}}).trim();
const psql = sql => run(process.env.ProgramFiles + '\\PostgreSQL\\18\\bin\\psql.exe',
  ['-X', '-w', '-h', url.hostname, '-p', url.port, '-U', decodeURIComponent(url.username), '-d', dbName,
   '-v', 'ON_ERROR_STOP=1', '-tAc', sql], {PGPASSWORD: decodeURIComponent(url.password)});
const admin = (...args) => run(process.env.AEGIS_PREVIEW_EXE || 'target/debug/aegis.exe', args, {AEGIS_AUTO_MIGRATE: '0'});
const secret = () => randomBytes(18).toString('base64url');

function client() {
  let cookie = '';
  return async (action, params = {}) => {
    const res = await fetch(base + '/api/market', {method: 'POST',
      headers: {'content-type': 'application/json', ...(cookie && {cookie})},
      body: JSON.stringify({action, ...params})});
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const body = await res.json();
    if (res.status !== 200) throw new Error(action + ' ' + res.status + ' ' + (body?.error || ''));
    return body;
  };
}

const games = {valorant: 'VALORANT', bgmi: 'BGMI', 'counter-strike-2': 'Counter-Strike 2',
  'mobile-legends': 'Mobile Legends', 'free-fire-max': 'Free Fire MAX'};
// Newest first. Prices exclude the 5% player fee: 475 shows as 499, 332 as 349 and 761 as 799.
const sellers = [
  {name: 'Mira', game: 'valorant', lang: 'English, Hindi', verified: true, specialty: 'Aim & mechanics',
   achievement: 'Immortal 3 peak', bio: 'I fix crosshair placement, peeks and recoil with drills you can repeat alone.',
   offers: [['session', 'Aim & mechanics', 'solo', 1, 475, ['aim'], '60 minutes live, then a practice plan.']]},
  {name: 'Rishi', game: 'bgmi', lang: 'Hindi, English', verified: true, specialty: 'Game sense',
   achievement: 'Conqueror, 4 seasons', bio: 'Rotations, zone reads and calm endgames for solo and squad players.',
   offers: [['session', 'Game sense', 'solo', 1, 332, ['game_sense', 'positioning'], '60 minutes on rotations and endgame choices.']]},
  {name: 'Rift', game: 'valorant', lang: 'English, Hindi', verified: true, pro: true, specialty: 'Duelist & entry',
   achievement: 'Radiant, regional finalist', bio: 'I queue with you, call the plays and explain every decision.',
   offers: [['match_pack', 'One match together', 'duo', 1, 761, ['game_sense', 'communication'], 'One match with live comms on our own accounts.'],
            ['monthly_plan', 'Monthly climb plan', 'solo', 8, 3800, ['aim', 'game_sense'], '8 sessions over 4 weeks with a progress check.']]},
  {name: 'Kabir', game: 'bgmi', lang: 'Hindi, English', verified: true, pro: true, specialty: 'Squad IGL',
   achievement: 'Scrim league winner', bio: 'I join your squad and lead drops, rotations and final circles.',
   offers: [['match_pack', 'Squad up for 3 matches', 'squad', 3, 570, ['positioning', 'communication'], 'Three matches with your squad.']]},
  {name: 'Dev', game: 'counter-strike-2', lang: 'English', verified: true, specialty: 'Utility & positioning',
   achievement: 'Faceit level 10', bio: 'Simple utility and better positions for every map you play.',
   offers: [['session', 'Utility & positioning', 'solo', 1, 428, ['positioning'], '60 minutes on one map of your choice.']]},
  {name: 'Isha', game: 'mobile-legends', lang: 'English, Hindi', verified: true, specialty: 'Macro & rotations',
   achievement: 'Mythical Glory', bio: 'Learn when to rotate, take objectives and group up.',
   offers: [['session', 'Macro & rotations', 'solo', 1, 380, ['game_sense'], '60 minutes on map awareness and objectives.']]},
  {name: 'Neel', game: 'free-fire-max', lang: 'Hindi', verified: false, specialty: 'Close-range fights',
   achievement: 'Grandmaster', bio: 'Close-range fights, cover and movement for ranked players.',
   offers: [['session', 'Close-range fights', 'solo', 1, 285, ['aim'], '60 minutes of fights and movement drills.']]},
];
const names = [...sellers.map(s => s.name), 'Aman', 'Zoya', 'DemoPlayer'];

assert.equal(psql('SELECT count(*) FROM account_users'), '0', 'The database already has accounts. Use a new one.');
// A failed sign-in leaves a short-lived throttle row, which proves the server uses this database.
const probe = 'probe_' + randomBytes(6).toString('hex');
await assert.rejects(client()('login', {username: probe, password: secret()}), /^Error: login 401/);
assert.equal(psql(`SELECT count(*) FROM account_login_failures WHERE username_key='${probe}'`), '1',
  'The server uses a different database.');

for (const [slug, name] of Object.entries(games)) {
  const found = psql(`SELECT name||'|'||active::text FROM games WHERE slug='${slug}'`);
  if (!found) admin('game-add', slug, name);
  else assert.equal(found, name + '|true', `Game ${slug} exists with different details.`);
}

// Save the sign-in details first so a failed run never leaves accounts nobody can open.
const passwords = Object.fromEntries(names.map(n => [n, secret()]));
const file = `.aegis/${dbName}-accounts.txt`;
mkdirSync('.aegis', {recursive: true});
writeFileSync(file, `Local demo accounts for ${dbName}. Sign in on ${base}\n\n` +
  names.map(n => `${n.padEnd(12)} ${passwords[n]}`).join('\n') + '\n', {flag: 'wx', mode: 0o600});

const accounts = {};
for (const name of names) {
  accounts[name] = client();
  await accounts[name]('register', {username: name, password: passwords[name], birthDate: '1996-05-05', acceptTerms: true});
}

const DAY = 86400, HOUR = 3600;
const now = Math.floor(Date.now() / 1000);
const today = Math.floor(now / DAY) * DAY;
for (const [i, s] of sellers.entries()) {
  const api = accounts[s.name];
  // The demo pro has ten starts per day for twelve days, plus this evening.
  // Leave other profiles at two starts per evening for a quieter schedule.
  const slots = [];
  const busy = s.name === 'Rift';
  const hours = Array.from({length: 10}, (_, hour) => 6 + hour);
  for (let d = 0; d <= (busy ? 12 : 6); d++) {
    for (const h of (busy && d ? hours : [13, 15])) {
      const slot = today + d * DAY + (h + i % 2) * HOUR;
      if (slot > now + HOUR && (busy || slots.length < 12)) slots.push(slot);
    }
  }
  await api('apply', {game: games[s.game], language: s.lang, specialty: s.specialty, bio: s.bio,
    achievement: s.achievement, evidence: 'Local demo profile.', slots, solo: 0, team: 0});
  if (s.verified) admin('verify', s.name);
  if (s.pro) { await api('pro_apply', {proof: 'Local demo profile.'}); admin('pro-approve', s.name); }
  for (const [kind, title, format, units, price, focus, description] of s.offers) {
    await api('offer', {kind, title, game: s.game, format, units, price, focus, description});
  }
}
// Browse shows the latest update first, so space the new profiles a minute apart.
const order = sellers.map((s, i) => `('${s.name.toLowerCase()}',${i})`).join(',');
psql(`UPDATE coach_profiles p SET updated=${now}-v.n*60 FROM (VALUES ${order}) v(tag,n)
  JOIN account_users u ON u.username_key=v.tag WHERE p.account_id=u.id`);

const earlier = await accounts.Aman('team_post_create', {public: true, kind: 'need_player', game: 'bgmi',
  roles: ['entry'], rankBand: 'high', times: 4, note: 'Crown+ · Sat 8 PM IST'});
psql(`UPDATE team_posts SET created=created-3600,expires=expires-3600 WHERE id='${earlier.id}'`);
await accounts.Zoya('team_post_create', {public: true, kind: 'need_player', game: 'valorant',
  roles: ['support'], rankBand: 'high', times: 4, note: 'Diamond+ · Sun 9 PM IST'});

// Check what a signed-out visitor sees.
const top = async (kind, n) => (await client()('browse', {kind})).coaches.slice(0, n).map(c => {
  assert.ok(c.verified && c.slots.length, `${c.tag} must be verified with open times.`);
  return [c.tag, c.price + Math.floor((c.price * 5 + 50) / 100)];
});
assert.deepEqual(await top('match_pack', 1), [['Rift', 799]]);
assert.deepEqual(await top('session', 2), [['Mira', 499], ['Rishi', 349]]);
assert.deepEqual((await client()('explore_posts')).posts.map(p => p.tag), ['Zoya', 'Aman']);
console.log(`Seeded ${sellers.length} sellers, 2 recruitment posts and DemoPlayer. Sign-in details: ${file}`);
