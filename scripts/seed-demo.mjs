// Fill a LOCAL development database with demo coaches, pros, players, reviews,
// bookings, teammate posts and chats, so every screen has something to show.
// Run through scripts/seed-demo.ps1 (it loads the local database settings and
// raises the local rate limits). Never point this at a real deployment.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdirSync, writeFileSync} from 'node:fs';

const base = process.env.AEGIS_SEED_BASE || 'http://127.0.0.1:4173';
assert.match(base, /^http:\/\/(127\.0\.0\.1|localhost):\d+$/, 'Seed only a local server.');
const url = new URL(process.env.DATABASE_URL);
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Seed only a local database.');
const psqlEnv = {...process.env, PGPASSWORD: decodeURIComponent(url.password)};
const psql = sql => execFileSync(process.env.ProgramFiles + '\\PostgreSQL\\18\\bin\\psql.exe',
  ['-h', url.hostname, '-p', url.port, '-U', decodeURIComponent(url.username), '-d', url.pathname.slice(1),
   '-v', 'ON_ERROR_STOP=1', '-tAc', sql], {stdio: 'pipe', encoding: 'utf8', env: psqlEnv}).trim();
const admin = (...args) => execFileSync('target/debug/aegis.exe', args, {stdio: 'pipe', encoding: 'utf8'});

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
async function account(username, password = randomUUID()) {
  const api = client();
  try { await api('register', {username, password, birthDate: '1996-05-05', acceptTerms: true}); }
  catch (e) {
    if (!/409/.test(e.message)) throw e;
    throw new Error(`${username} already exists. The demo data looks seeded already.`);
  }
  return api;
}

const DAY = 86400, HOUR = 3600;
const now = Math.floor(Date.now() / 1000);
// Evening slots (18:30-22:30 India time is 13:00-17:00 UTC) over the next five days.
const today = Math.floor(now / DAY) * DAY;
const evening = [];
for (let d = 1; d <= 5; d++) for (const h of [13, 14, 15, 16]) evening.push(today + d * DAY + h * HOUR);
const slots = n => evening.filter(s => s > now + HOUR).slice(0, n);

const sellers = [
  {name: 'NovaAim', game: 'Tactical FPS', slug: 'tactical-fps', lang: 'English, Hindi', verified: true, pro: true,
   specialty: 'Aim & crosshair placement', achievement: 'Regional finalist 2025',
   bio: 'Six years of competitive FPS. I fix crosshair habits, peeks and pre-aim with clear drills you can repeat alone.',
   offers: [['session', 'Solo aim session', 'solo', 1, 450, ['aim', 'positioning'], '60 min live, recorded drills after.'],
            ['weekly_plan', 'Aim bootcamp week', 'solo', 3, 1200, ['aim'], '3 sessions in one week plus daily homework.'],
            ['match_pack', 'Duo ranked · 5 matches', 'duo', 5, 700, ['game_sense'], 'We queue together on our own accounts. I call the plays.']]},
  {name: 'RexaDuel', game: 'Tactical FPS', slug: 'tactical-fps', lang: 'English', verified: false, pro: true,
   specialty: 'Entry fragging & IGL', achievement: 'Top 100 ladder',
   bio: 'Entry and in-game leader. I play with you and explain every call so you learn to lead your own team.',
   offers: [['match_pack', 'One ranked match together', 'duo', 1, 150, ['game_sense'], 'A single match with live comms.'],
            ['match_pack', 'Ranked push · 10 matches', 'duo', 10, 1300, ['communication', 'game_sense'], 'Ten matches across the week.']]},
  {name: 'MiraMacro', game: 'MOBA', slug: 'moba', lang: 'English, Tamil', verified: true, pro: false,
   specialty: 'Macro, rotations & drafting', achievement: 'National league analyst',
   bio: 'Former team analyst. I teach map awareness, objective timing and drafting that wins before minute one.',
   offers: [['session', 'Macro fundamentals', 'solo', 1, 400, ['game_sense'], 'One hour on rotations and objectives.'],
            ['monthly_plan', 'Monthly climb plan', 'solo', 8, 3200, ['game_sense', 'mindset'], '8 sessions over 4 weeks with a progress check.'],
            ['gameplay_review', 'Full match review', 'solo', 1, 250, ['vod_review'], 'Send a recording link. Written notes in 3 days.', 3]]},
  {name: 'KiroBR', game: 'Battle royale', slug: 'battle-royale', lang: 'Hindi, English', verified: false, pro: true,
   specialty: 'Rotations & endgame circles', achievement: 'Scrim winner 2025',
   bio: 'Battle royale IGL. Landing spots, rotations and endgame positioning for squads.',
   offers: [['session', 'Squad strategy session', 'squad', 1, 600, ['positioning', 'communication'], 'Bring your squad, we review and drill.'],
            ['match_pack', 'Squad up · 3 matches', 'squad', 3, 450, ['positioning'], 'I join your squad for three matches.']]},
  {name: 'JunoFight', game: 'Fighting', slug: 'fighting', lang: 'English', verified: true, pro: false,
   specialty: 'Neutral game & punishes', achievement: 'Major top 32',
   bio: 'Fighting game coach. Footsies, whiff punishes and a lab routine that sticks.',
   offers: [['session', 'Lab and neutral session', 'solo', 1, 350, ['mindset', 'aim'], 'Footsies, punishes and a lab plan.'],
            ['gameplay_review', 'Replay breakdown', 'solo', 1, 200, ['vod_review'], 'Send a replay link, get timestamped notes.', 2]]},
  {name: 'SoraSports', game: 'Sports', slug: 'sports', lang: 'English, Bengali', verified: false, pro: false,
   specialty: 'Attacking build-up', achievement: 'Online cup semifinalist',
   bio: 'Football game coach focused on build-up play, defensive shape and staying calm in close games.',
   offers: [['session', 'Build-up play session', 'solo', 1, 300, ['game_sense'], 'Patterns that create clear chances.'],
            ['weekly_plan', 'Weekend league prep', 'solo', 2, 550, ['mindset'], 'Two sessions before your weekend league.']]},
];
const reviewers = ['AstraPlays', 'VexHunter', 'LumaSupport', 'TaroFlex', 'ZenRanked', 'PixelPeek'];
const reviewTexts = [
  [5, 'Clear drills and really patient. My crosshair placement is way better.'],
  [5, 'Explained every decision. Best session I have booked.'],
  [4, 'Great tips, a bit fast at the start but very useful.'],
  [5, 'Gave me a simple routine I actually follow now.'],
  [4, 'Good energy and honest feedback.'],
];

// Remove demo accounts from an earlier run so the script can be repeated.
const demoNames = [...sellers.map(s => s.name), ...reviewers, 'DemoPlayer'];
const list = demoNames.map(n => `'${n.toLowerCase()}'`).join(',');
psql(`DO $$ DECLARE ids TEXT[] := ARRAY(SELECT id FROM account_users WHERE username_key IN (${list}));
BEGIN
  DELETE FROM session_messages WHERE sender = ANY(ids) OR room IN (SELECT id FROM coach_requests WHERE coach_id = ANY(ids) OR player_id = ANY(ids));
  DELETE FROM player_reviews WHERE player = ANY(ids) OR seller = ANY(ids);
  DELETE FROM reviews WHERE player = ANY(ids) OR coach = ANY(ids);
  DELETE FROM reports WHERE reporter = ANY(ids) OR target = ANY(ids);
  DELETE FROM coach_requests WHERE coach_id = ANY(ids) OR player_id = ANY(ids);
  DELETE FROM verification_log WHERE account_id = ANY(ids);
  DELETE FROM account_users WHERE id = ANY(ids);
END $$;`);

const accounts = {};
// A few accounts get passwords written to .aegis/demo-accounts.txt so you can sign in as them.
const signIn = {DemoPlayer: 'player, with bookings and chats', NovaAim: 'verified pro coach, seller tools',
  MiraMacro: 'verified coach, a pending request to answer', AstraPlays: 'teammate player, recruitment post'};
const passwords = Object.fromEntries(Object.keys(signIn).map(n => [n, randomUUID().slice(0, 18)]));
for (const name of reviewers) accounts[name] = await account(name, passwords[name]);
accounts.DemoPlayer = await account('DemoPlayer', passwords.DemoPlayer);

const offerIds = {};
for (const [i, s] of sellers.entries()) {
  const api = accounts[s.name] = await account(s.name, passwords[s.name]);
  const own = slots(12);
  await api('apply', {game: s.game, language: s.lang, specialty: s.specialty, bio: s.bio,
    achievement: s.achievement, evidence: 'Profile links shared with staff.', slots: own, solo: 0, team: 0});
  if (s.verified) admin('verify', s.name);
  if (s.pro) { await api('pro_apply', {proof: s.achievement + '. Ranked profile shared with staff.'}); admin('pro-approve', s.name); }
  offerIds[s.name] = [];
  for (const [kind, title, format, units, price, focus, description, turnaround] of s.offers) {
    const o = await api('offer', {kind, title, game: s.slug, format, units, price, focus, description,
      ...(turnaround && {turnaround_days: turnaround})});
    offerIds[s.name].push({...o, kind, units});
  }
  s.own = own;
  s.index = i;
}

// Completed sessions with reviews, so ratings show. Book, accept, move the hour into
// the past (as the offers test does), confirm on both sides, then review.
let used = 0;
for (const s of sellers) {
  const single = offerIds[s.name].find(o => o.units === 1 && o.kind !== 'gameplay_review');
  const count = 1 + (s.index % 3);
  for (let r = 0; r < count; r++) {
    const player = accounts[reviewers[(s.index + r) % reviewers.length]];
    const slot = s.own.pop();
    const {id} = await player('request', {coachId: (await accounts[s.name]('mine')).application.id, offerId: single.id, slot});
    await accounts[s.name]('respond', {id, status: 'accepted'});
    psql(`UPDATE coach_requests SET slot=${Math.floor(now / HOUR) * HOUR - (2 + r) * DAY} WHERE id='${id}'`);
    await player('unit', {id, op: 'done'});
    await accounts[s.name]('unit', {id, op: 'done'});
    const [rating, text] = reviewTexts[(used++) % reviewTexts.length];
    await player('review', {id, rating, text});
    await accounts[s.name]('review', {id, rating: 5});
  }
}

// The demo player's own bookings: one pack in progress with chat, one pending request.
const demo = accounts.DemoPlayer;
const nova = sellers[0], mira = sellers[2];
const novaId = (await accounts.NovaAim('mine')).application.id;
const pack = offerIds.NovaAim.find(o => o.kind === 'match_pack');
const active = await demo('request', {coachId: novaId, offerId: pack.id, slot: nova.own.pop()});
await accounts.NovaAim('respond', {id: active.id, status: 'accepted'});
psql(`UPDATE coach_requests SET units_done=2 WHERE id='${active.id}'`);
for (const [who, text] of [[demo, 'Hey! Free tonight for match 3?'], [accounts.NovaAim, 'Yes, 8:30 works. Warm up with 10 min deathmatch first.'],
  [demo, 'Perfect, see you then.'], [accounts.NovaAim, 'GG on the last two, your trades are getting cleaner.']]) {
  await who('post', {id: active.id, text});
}
const miraId = (await accounts.MiraMacro('mine')).application.id;
await demo('request', {coachId: miraId, offerId: offerIds.MiraMacro[0].id, slot: mira.own.pop()});
// A finished session where the coach already reviewed the player: the player sees the blind-review state.
{
  const juno = sellers.find(s => s.name === 'JunoFight');
  const junoId = (await accounts.JunoFight('mine')).application.id;
  const session = offerIds.JunoFight.find(o => o.kind === 'session');
  const {id} = await demo('request', {coachId: junoId, offerId: session.id, slot: juno.own.pop()});
  await accounts.JunoFight('respond', {id, status: 'accepted'});
  psql(`UPDATE coach_requests SET slot=${Math.floor(now / HOUR) * HOUR - DAY} WHERE id='${id}'`);
  await demo('unit', {id, op: 'done'});
  await accounts.JunoFight('unit', {id, op: 'done'});
  await accounts.JunoFight('review', {id, rating: 5, text: 'Focused and quick to apply feedback. Great student.'});
}

// Teammates: visible cards, recruitment posts, an accepted chat and a waiting request.
const cards = [
  ['DemoPlayer', 'tactical-fps', 'support', 'mid', 12, 'focused', 'blue', ['Weekly cup winner'], {youtube: 'https://youtube.com/@DemoPlayer'}],
  ['AstraPlays', 'tactical-fps', 'entry', 'high', 12, 'competitive', 'red', ['Top 500 ladder', 'Captain of Nova Five'], {instagram: 'https://instagram.com/astra.plays', twitch: 'https://twitch.tv/astraplays'}],
  ['VexHunter', 'tactical-fps', 'flex', 'mid', 8, 'focused', 'yellow', [], {}],
  ['LumaSupport', 'moba', 'support', 'high', 6, 'casual', 'orange', ['Community league MVP'], {x: 'https://x.com/lumasupport'}],
  ['TaroFlex', 'battle-royale', 'flex', 'mid', 14, 'competitive', 'blue', ['Scrim finalist'], {}],
  ['ZenRanked', 'tactical-fps', 'shotcaller', 'high', 4, 'focused', 'orange', [], {}],
  ['PixelPeek', 'tactical-fps', 'entry', 'new', 12, 'casual', 'yellow', [], {}],
];
for (const [name, game, role, rankBand, times, vibe, mascot, achievements, links] of cards) {
  await accounts[name]('team_card_save', {game, role, rankBand, times, vibe, voice: true, mascot, visible: true, achievements, links});
}
await accounts.AstraPlays('team_post_create', {kind: 'need_player', game: 'tactical-fps', roles: ['support', 'flex'], rankBand: 'high', times: 12,
  note: 'Nova Five needs a calm support for evening ranked. Voice on, 4 nights a week.'});
await accounts.ZenRanked('team_post_create', {kind: 'need_player', game: 'tactical-fps', roles: ['entry'], rankBand: 'high', times: 4,
  note: 'Looking for an entry for weekend scrims.'});
await accounts.TaroFlex('team_post_create', {kind: 'need_team', game: 'battle-royale', roles: ['flex'], rankBand: 'mid', times: 14,
  note: 'Flex player looking for a squad for evening customs.'});
await accounts.LumaSupport('team_post_create', {kind: 'need_team', game: 'moba', roles: ['support'], rankBand: 'high', times: 6,
  note: 'Support main, looking for a team for the community league.'});
await accounts.AstraPlays('team_invite', {recipient: 'DemoPlayer', note: 'Saw your card, duo tonight?'});
const incoming = (await demo('team_invites')).incoming.find(i => i.tag === 'AstraPlays');
await demo('team_respond', {id: incoming.id, status: 'accepted'});
await accounts.AstraPlays('team_post', {id: incoming.id, text: '9 PM works? I will bring Vex for a trio.'});
await accounts.PixelPeek('team_invite', {recipient: 'DemoPlayer', note: 'New to ranked, want to learn support with you!'});

mkdirSync('.aegis', {recursive: true});
writeFileSync('.aegis/demo-accounts.txt',
  `Local demo accounts (development database only). Sign in on ${base}\n\n` +
  Object.entries(signIn).map(([n, what]) => `${n.padEnd(12)} ${passwords[n]}   (${what})`).join('\n') +
  `\n\nOther demo accounts have random passwords and are only for display.\n`);
console.log(`Seeded ${sellers.length} coaches and pros, ${reviewers.length + 1} players, reviews, bookings, posts and chats.`);
console.log('Demo sign-in details: .aegis/demo-accounts.txt');
