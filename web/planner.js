// Pure, deterministic, game-neutral training planner. No DOM, no storage.

const pad = n => String(n).padStart(2, '0');
const parts = date => [date.getFullYear(), date.getMonth(), date.getDate()];
const key = (y, m, d) => {
  const date = new Date(y, m, d, 12);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

export const dayKey = (date = new Date()) => key(...parts(date));

// Stored plans use 24-hour HH:MM. Show them like every other time in the app.
export const clockLabel = time => new Date(2000, 0, 1, ...time.split(':').map(Number))
  .toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export function weekDays(date = new Date()) {
  const [y, m, d] = parts(date);
  const monday = d - ((date.getDay() + 6) % 7);
  return Array.from({ length: 7 }, (_, i) => key(y, m, monday + i));
}

export const weekKey = (date = new Date()) => weekDays(date)[0];

const STARTS = { morning: '08:00', afternoon: '14:00', evening: '19:00', night: '22:30', flexible: '18:00' };
const PACES = { casual: [30, 3], focused: [45, 4], competitive: [60, 5] };
const FOCUS = { teammates: 'teamwork', coach: 'mechanics', pro: 'decisions', teach: 'review' };

export function defaults(profile) {
  const p = profile ?? {};
  const [minutes, days] = PACES[p.pace] ?? [45, 4];
  return { start: STARTS[p.time] ?? '18:00', minutes, days, focus: FOCUS[p.goal] ?? 'teamwork' };
}

// Per-focus drill and practice variants; the day picks one of each.
const TRACKS = {
  mechanics: {
    title: 'Mechanics drill',
    drill: ['Precision: hit small targets or inputs cleanly', 'Speed: switch between targets or actions quickly', 'Movement: reposition smoothly without stopping', 'Combos: repeat one input sequence until clean'],
    practice: ['Play matches focusing on clean execution', 'Play matches, slow down when accuracy drops', 'Play matches using the drilled skill on purpose'],
    apply: 'Use the drilled skill in a tougher match',
  },
  teamwork: {
    title: 'Teamwork drill',
    drill: ['Callouts: short, clear calls for every key event', 'Support: stay close enough to back up a teammate', 'Role swap: play a role you rarely take', 'Comms check: confirm every plan out loud'],
    practice: ['Team match: lead one coordinated play', 'Team match: back up whoever is calling plays', 'Team match: share what you see before you act'],
    apply: 'Keep comms clear in a tougher team match',
  },
  decisions: {
    title: 'Decision drill',
    drill: ['Scenarios: pick your next move within 3 seconds', 'Planning: decide your resources ahead of the next phase', 'Reads: predict what your opponent does next', 'Risk check: name the safe and bold option first'],
    practice: ['Match: say your plan before each key moment', 'Match: act early based on what you know', 'Match: skip one risky fight on purpose'],
    apply: 'Make fast calls in a tougher match',
  },
  review: {
    title: 'Replay study',
    drill: ['Replay: find three moments you lost an advantage', 'Replay: compare your choices with a stronger player', 'Replay: watch one key moment at half speed', 'Replay: spot what the winning side did differently'],
    practice: ['Play matches fixing one habit you spotted', 'Play matches, pausing between them to self-check', 'Play matches testing one change at a time'],
    apply: 'Test your fix in a tougher match',
  },
};

const WARMUPS = ['Loosen up hands and settle in', 'Easy reps to get your timing back', 'Quick stretch, then light warm-up play'];
const REVIEWS = ['Note one win and one fix from today', 'Rate your focus 1-5 and why', 'Write the one habit to keep next time'];

const pick = (list, n) => list[n % list.length];
const clock = (start, offset) => {
  const [h, m] = String(start).split(':').map(Number);
  const t = ((((h || 0) * 60 + (m || 0) + offset) % 1440) + 1440) % 1440;
  return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
};

export function plan(settings, date = new Date()) {
  const s = settings ?? {};
  const total = Math.min(180, Math.max(10, Math.round(Number(s.minutes)) || 45));
  const focus = TRACKS[s.focus] ? s.focus : 'teamwork';
  const track = TRACKS[focus];
  const [y, m, d] = parts(date);
  const day = Date.UTC(y, m, d) / 864e5;
  const label = focus[0].toUpperCase() + focus.slice(1);

  const tasks = [
    { id: 'warmup', title: 'Warm-up', detail: pick(WARMUPS, day), weight: 0.15 },
    { id: 'drill', title: track.title, detail: pick(track.drill, day), weight: 0.3 },
    { id: 'practice', title: `${label} practice`, detail: pick(track.practice, day) },
    { id: 'apply', title: 'Apply under pressure', detail: track.apply, weight: 0.15 },
    { id: 'review', title: 'Session review', detail: pick(REVIEWS, day), weight: focus === 'review' ? 0.2 : 0.1 },
  ];
  // Short sessions keep the focused drill; it absorbs the remaining minutes.
  const drop = total < 30 ? ['practice', 'apply'] : total < 90 ? ['apply'] : [];
  const chosen = tasks.filter(t => !drop.includes(t.id));
  const main = chosen.find(t => t.id === 'practice') ?? chosen.find(t => t.id === 'drill');

  for (const t of chosen) if (t !== main) t.minutes = Math.max(1, Math.floor(total * t.weight));
  main.minutes = total - chosen.reduce((sum, t) => sum + (t === main ? 0 : t.minutes), 0);

  let offset = 0;
  return chosen.map(({ id, title, detail, minutes }) => {
    const start = clock(s.start ?? '18:00', offset);
    offset += minutes;
    return { id, title, detail, minutes, start };
  });
}

export function greeting(profile, date = new Date()) {
  const h = date.getHours();
  const part = h < 5 ? 'evening' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
  const name = String(profile?.handle ?? '').trim();
  return name ? `Good ${part}, ${name}!` : `Good ${part}!`;
}
