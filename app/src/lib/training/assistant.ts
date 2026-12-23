// Offline Aegis assistant: Naive Bayes intent classifier + explicit time/duration parsing.
// Pure functions only. Changes are returned as suggestions; the UI decides whether to apply them.

import type {Focus, Settings} from './planner';

export type Change = Partial<Settings>;
export type Reply = {text: string; change?: Change};
export type Turn = {role: string; content: string};
type Work = {title: string; due?: string; minutes?: number; done?: boolean};
type Todo = {title: string; detail?: string; minutes?: number; start?: string; done?: boolean};
export type Context = {settings?: Change; tasks?: Todo[]; homework?: Work[]; weekCount?: number};
type Ready = {settings: Change; tasks: Todo[]; homework: Work[]; weekCount?: number};
type Clock = {h: number; m: number};
type Found = {minutes?: number; start?: string; days?: number; number?: number; focus?: Focus; meridiem?: string; badTime?: boolean; ambiguous?: Clock};
type Range = [number, number];

const LIMITS: {minutes: Range; days: Range} = { minutes: [10, 180], days: [1, 7] };
const FOCUS: Record<Focus, RegExp> = {
  mechanics: /\b(mechanic\w*|aim\w*|technique|execution)\b/,
  teamwork: /\b(teamwork|team|comms?|communication|callouts?)\b/,
  decisions: /\b(decisions?|decision-making|strategy|game sense)\b/,
  review: /\b(review\w*|vods?|replays?)\b/,
};
const DRILLS: Record<Focus, string> = {
  mechanics: 'Precision reps: slow, accurate repetitions of one core skill, then speed up each round.',
  teamwork: 'Callout loop: replay one situation and practise short, clear callouts with a teammate.',
  decisions: 'Pause and predict: pause a clip at key moments, say your next move, then check it.',
  review: 'Mistake log: watch one recent match and note 3 mistakes with one fix each.',
};
const TRAIN: Record<string, string[]> = {
  minutes: ['i only have num minutes', 'i am free for num', 'set session length to num minutes', 'practice for num min', 'change duration', 'how long should sessions be', 'make it num minutes'],
  shorter: ['shorter please', 'make it shorter', 'less time', 'too long', 'cut it down', 'quicker session', 'shorten practice', 'reduce the time'],
  longer: ['longer please', 'make it longer', 'more time', 'extend the session', 'too short', 'add more minutes', 'lengthen practice'],
  start: ['move practice to num pm', 'start at num', 'change start time', 'reschedule practice later', 'practice earlier', 'move session to tonight'],
  focus: ['change focus to teamwork', 'work on mechanics', 'focus on decisions', 'switch to review', 'improve my aim', 'change my focus'],
  days: ['practice num days a week', 'change days per week', 'train every day', 'fewer days', 'more days per week', 'num times a week'],
  next: ['what should i do next', 'what is next', 'what now', 'next task', 'what is my plan today', 'what is on today'],
  progress: ['what is my weekly progress', 'how am i doing this week', 'show my stats', 'how many sessions completed', 'progress report', 'am i on track', 'how did i do over the last few days'],
  homework: ['what homework is due', 'assignments due', 'school work deadlines', 'do i have homework', 'any homework', 'what is due soon'],
  drill: ['suggest a drill', 'give me an exercise', 'practice idea', 'warm up routine', 'what drill should i try', 'training exercise'],
  help: ['hi', 'hello', 'help', 'what can you do', 'thanks', 'thank you', 'hey there'],
};
const STOP = new Set(['a', 'an', 'the', 'to', 'my', 'me', 'i', 'is', 'it', 'of', 'for', 'on', 'and', 'please', 'can', 'you', 'be']);
const PROMPTS: Record<string, [string, keyof Settings, string?]> = {
  focus: ['Which focus: mechanics, teamwork, decisions or review?', 'focus'],
  minutes: ['How many minutes? Sessions can be 10–180.', 'minutes', ' minutes'],
  start: ["What time should practice start? For example '7 pm' or '19:30'.", 'start'],
  days: ['How many days a week (1–7)?', 'days', ' days'],
};
const ASKED = /apply it\?|did you mean/i;
const HELP = 'I can suggest session length (10–180 min), start time, focus (mechanics, teamwork, decisions, review) or days per week (1–7), and tell you what is next, your weekly progress or homework due.';

const tokens = (s: string) => s.toLowerCase().replace(/\d+/g, ' num ').split(/[^a-z]+/).filter((t) => t && !STOP.has(t));
const clamp = (n: number, [lo, hi]: Range) => Math.min(hi, Math.max(lo, n));
const hhmm = (h: number, m: number) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;

const model = (() => {
  const counts: Record<string, Record<string, number>> = {}, totals: Record<string, number> = {}, vocab = new Set<string>();
  for (const [intent, rows] of Object.entries(TRAIN)) {
    counts[intent] = {}; totals[intent] = 0;
    for (const t of rows.flatMap(tokens)) { counts[intent][t] = (counts[intent][t] || 0) + 1; totals[intent]++; vocab.add(t); }
  }
  return { counts, totals, vocab };
})();

export function classify(text?: string | null) {
  const toks = tokens(String(text || '')).filter((t) => model.vocab.has(t));
  if (!toks.length) return { intent: 'unknown', confidence: 0 };
  // Small additive smoothing keeps confidence meaningful with many intents and few examples.
  const alpha = 0.05, V = model.vocab.size;
  const scores = Object.keys(TRAIN).map((intent): [string, number] => [intent, toks.reduce((sum, t) =>
    sum + Math.log(((model.counts[intent][t] || 0) + alpha) / (model.totals[intent] + alpha * V)), 0)]);
  const best = Math.max(...scores.map(([, s]) => s));
  const total = scores.reduce((sum, [, s]) => sum + Math.exp(s - best), 0);
  const [intent] = scores.find(([, s]) => s === best)!;
  return { intent, confidence: 1 / total };
}

// Pulls explicit values out of the text, removing each match so numbers are never read twice.
export function extract(raw?: string | null): Found {
  let s = ` ${String(raw || '').toLowerCase().replace(/[’`]/g, "'")} `
    .replace(/\b([ap])\.m\.?/g, '$1m').replace(/\s*o'?clock\b/g, '')
    .replace(/\bhalf an? hour\b/g, '30 minutes').replace(/\ban? hour\b/g, '1 hour');
  const e: Found = {};
  const take = (re: RegExp, fn: (m: string[]) => void) => { s = s.replace(re, (...m) => { fn(m); return ' '; }); };
  const clock = (h: number, m: number, padded: boolean) => {
    if (h > 23 || m > 59) e.badTime = true;
    else if (h >= 13 || h === 0 || padded) e.start = hhmm(h, m);
    else e.ambiguous = { h, m };
  };
  take(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/, (m) => {
    const h = +m[1], min = +(m[2] || 0);
    if (h < 1 || h > 12 || min > 59) e.badTime = true;
    else e.start = hhmm((h % 12) + (m[3] === 'pm' ? 12 : 0), min);
  });
  take(/\bnoon\b/, () => { e.start = '12:00'; });
  take(/\b(\d{1,2}):(\d{2})\b/, (m) => clock(+m[1], +m[2], m[1].length === 2 && m[1][0] === '0'));
  take(/\b(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\b(?:\s*(?:and\s*)?(\d+)\s*(?:minutes?|mins?)\b)?/, (m) => { e.minutes = Math.round(+m[1] * 60 + +(m[2] || 0)); });
  take(/\b(\d+)\s*(?:minutes?|mins?|m)\b/, (m) => { e.minutes = +m[1]; });
  // Time spans ("due in 2 days", "last 3 days") are questions, not days-per-week settings.
  take(/\b(?:in|within|next|last|past)\s+\d+\s*(?:days?|weeks?)\b|\b\d+\s*days?\s+(?:ago|left)\b/, () => {});
  take(/\b(\d+)\s*(?:days?|times|x)\b(?:\s*(?:a|per|each)\s*week)?/, (m) => { e.days = +m[1]; });
  take(/\b(every ?day|daily)\b/, () => { e.days = 7; });
  take(/\bat\s+(\d{1,2})\b/, (m) => clock(+m[1], 0, false));
  const bare = s.match(/\b(\d{1,4})\b/);
  if (bare) e.number = +bare[1];
  e.focus = (Object.keys(FOCUS) as Focus[]).find((f) => FOCUS[f].test(s));
  // "am" is also a word ("I am free"), so it only counts alone; day-part words count anywhere.
  e.meridiem = s.match(/\b(morning|evening|tonight)\b/)?.[1] || s.trim().match(/^(am|pm)$/)?.[1];
  return e;
}

// Which setting a message is about, by earliest keyword.
function topicOf(s: string) {
  const found = ([
    ['start', /\b(start\w*|time|move|earlier|later|tonight|morning|evening)\b|\d\s*[ap]m\b/],
    ['days', /\b(days?|per week|a week)\b/],
    ['minutes', /\b(minutes?|mins?|long|longer|shorter|length|duration|-minute)\b/],
  ] as [string, RegExp][]).map(([t, re]): [string, number] => [t, s.toLowerCase().search(re)]).filter(([, i]) => i >= 0).sort((a, b) => a[1] - b[1]);
  return found[0]?.[0];
}

function propose(want: Change, s: Change): Reply {
  const change: Change = {}, notes: string[] = [], same: string[] = [];
  for (const key of ['minutes', 'days'] as const) {
    const asked = want[key];
    if (asked == null) continue;
    const v = clamp(Math.round(asked), LIMITS[key]);
    if (v !== asked) notes.push(`${key === 'days' ? 'Days per week' : 'Sessions'} must be ${LIMITS[key].join('–')}, so ${v} is the closest.`);
    if (v === s[key]) same.push(key === 'days' ? `${v} days a week` : `${v}-minute sessions`); else change[key] = v;
  }
  for (const key of ['start', 'focus'] as const) {
    if (!want[key]) continue;
    if (want[key] === s[key]) same.push(key === 'start' ? `a ${want[key]} start` : `a ${want[key]} focus`); else Object.assign(change, {[key]: want[key]});
  }
  const parts = [];
  if (change.minutes) parts.push(`${change.minutes}-minute sessions`);
  if (change.start) parts.push(`starting at ${change.start}`);
  if (change.focus) parts.push(`a ${change.focus} focus`);
  if (change.days) parts.push(`${change.days} days a week`);
  const kept = same.length ? ` Your plan already has ${same.join(' and ')}.` : '';
  if (!parts.length) return { text: `${notes.join(' ')}${kept} No change needed.`.trim() };
  return { text: `${notes.join(' ')} I'd suggest ${parts.join(', ')}.${kept} Want me to apply it?`.trim(), change };
}

const clarifyTime = ({ h, m }: Clock): Reply => ({ text: `Did you mean ${h}:${String(m).padStart(2, '0')} am or ${h}:${String(m).padStart(2, '0')} pm?` });

function nextTask(ctx: Ready): Reply {
  const todo = ctx.tasks.filter((t) => !t.done);
  if (todo.length) {
    const t = todo[0];
    const when = [t.minutes && `${t.minutes} min`, t.start && `at ${t.start}`].filter(Boolean).join(' ');
    return { text: `Next up: "${t.title}"${when ? ` (${when})` : ''}.${t.detail ? ` ${t.detail}` : ''}${todo.length > 1 ? ` ${todo.length - 1} more after that.` : ''}` };
  }
  if (ctx.tasks.length) return { text: `All ${ctx.tasks.length} tasks are done for today. Nice work — ask for a drill if you want extra practice.` };
  return { text: 'You have no tasks listed for today. Ask me for a drill to get started.' };
}

function progress(ctx: Ready): Reply {
  const done = ctx.tasks.filter((t) => t.done).length;
  const today = ctx.tasks.length ? ` Today: ${done} of ${ctx.tasks.length} tasks done.` : '';
  if (typeof ctx.weekCount !== 'number') return { text: `I don't have this week's session count yet.${today}` };
  const goal = ctx.settings.days;
  if (typeof goal !== 'number') return { text: `This week: ${ctx.weekCount} sessions.${today}` };
  const left = goal - ctx.weekCount;
  return { text: `This week: ${ctx.weekCount} of ${goal} planned sessions${left > 0 ? `, ${left} to go` : ' — goal reached'}.${today}` };
}

function homework(ctx: Ready): Reply {
  const open = ctx.homework.filter((h) => !h.done).sort((a, b) => String(a.due || '~').localeCompare(String(b.due || '~')));
  if (!open.length) return { text: 'No open homework on your list.' };
  const list = open.slice(0, 3).map((h) => {
    const meta = [h.due && `due ${h.due}`, h.minutes && `~${h.minutes} min`].filter(Boolean).join(', ');
    return `${h.title}${meta ? ` (${meta})` : ''}`;
  });
  return { text: `Open homework: ${list.join('; ')}.${open.length > 3 ? ` Plus ${open.length - 3} more.` : ''} Consider finishing ${open[0].title} before practice.` };
}

function drill(ctx: Ready, e: Found): Reply {
  const focus = e.focus || ctx.settings.focus || 'mechanics';
  const total = e.minutes ? clamp(e.minutes, LIMITS.minutes) : ctx.settings.minutes;
  if (typeof total !== 'number') return { text: `Try this ${focus} drill — ${DRILLS[focus]}` };
  const warm = Math.round(total * 0.2), recap = Math.round(total * 0.15);
  return { text: `Try this ${focus} drill — ${DRILLS[focus]} For ${total} minutes: ${warm} min warm-up, ${total - warm - recap} min drill, ${recap} min recap.` };
}

// Resolves a unit-less number using the topic of this message or the last suggestion.
function fromNumber(e: Found, topic: string | undefined, followUp: string, s: Change): Reply {
  const n = e.number ?? 0;
  if (topic === 'start') {
    if (n > 23) return { text: "I couldn't read that time. Try something like '7 pm' or '19:30'." };
    if (n >= 13 || n === 0) return propose({ start: hhmm(n, 0) }, s);
    const lastHour = followUp.match(/starting at (\d{2}):/)?.[1];
    if (lastHour == null && !e.meridiem) return clarifyTime({ h: n, m: 0 });
    const pm = e.meridiem ? !/am|morning/.test(e.meridiem) : +(lastHour ?? 0) >= 12;
    return propose({ start: hhmm((n % 12) + (pm ? 12 : 0), 0) }, s);
  }
  if (topic === 'days') return propose({ days: n }, s);
  if (topic === 'minutes' || n > 7) return propose({ minutes: n }, s);
  return { text: `Did you mean ${n} days a week, or a time like ${n} pm? Sessions must be at least 10 minutes.` };
}

export function localReply(text: string | null | undefined, given?: Context | null, history: Turn[] = []): Reply {
  const context = given || {};
  const msg = String(text || '');
  const ctx: Ready = { settings: context.settings || {}, tasks: context.tasks || [], homework: context.homework || [], weekCount: context.weekCount };
  const s = ctx.settings;
  const e = extract(msg);
  const { intent, confidence } = classify(msg);
  const sure = confidence >= 0.5;
  const last = [...(Array.isArray(history) ? history : [])].reverse().find((m) => m && m.role === 'assistant')?.content || '';
  const followUp = ASKED.test(last) ? last : '';

  if (e.badTime) return { text: "I couldn't read that time. Try something like '7 pm' or '19:30'." };
  if (sure && intent === 'drill') return drill(ctx, e);
  const focusMeant = e.focus && (intent === 'focus' || /\b(focus|switch|change|work on)\b/i.test(msg));
  if (e.ambiguous && e.start == null) {
    if (!e.meridiem) return clarifyTime(e.ambiguous);
    e.start = hhmm((e.ambiguous.h % 12) + (/morning|am/.test(e.meridiem) ? 0 : 12), e.ambiguous.m);
  }
  if (e.minutes != null || e.start || e.days != null || focusMeant) {
    return propose({ minutes: e.minutes, start: e.start, days: e.days, focus: focusMeant ? e.focus : undefined }, s);
  }
  // A bare number with a clear topic ("Move practice to 9", "How about 30 instead?") is a follow-up.
  const topic = e.number != null ? topicOf(msg) || topicOf(followUp) : undefined;
  if (topic) return fromNumber(e, topic, followUp, s);
  if (sure && intent === 'next') return nextTask(ctx);
  if (sure && intent === 'progress') return progress(ctx);
  if (sure && intent === 'homework') return homework(ctx);

  // "pm" after "Did you mean 8:00 am or 8:00 pm?"
  const asked = followUp.match(/(\d{1,2}):(\d{2}) am or/);
  if (asked && e.meridiem && e.number == null) {
    const pm = e.meridiem !== 'am' && e.meridiem !== 'morning';
    return propose({ start: hhmm((+asked[1] % 12) + (pm ? 12 : 0), +asked[2]) }, s);
  }
  if (sure && (intent === 'shorter' || intent === 'longer')) {
    const base = +(followUp.match(/(\d+)-minute sessions/)?.[1] || s.minutes || 0);
    if (!base) return { text: 'How many minutes do you have? Sessions can be 10–180.' };
    const [lo, hi] = LIMITS.minutes;
    if (intent === 'shorter' && base <= lo) return { text: `${lo} minutes is already the shortest session.` };
    if (intent === 'longer' && base >= hi) return { text: `${hi} minutes is already the longest session.` };
    const step = Math.round((base * (intent === 'shorter' ? 2 / 3 : 1.5)) / 5) * 5;
    const v = intent === 'shorter' ? Math.min(step, base - 5) : Math.max(step, base + 5);
    return propose({ minutes: clamp(v, LIMITS.minutes) }, s);
  }
  if (e.number != null) return fromNumber(e, topic, followUp, s);
  if (sure && PROMPTS[intent]) {
    const [ask, key, unit = ''] = PROMPTS[intent];
    return { text: `${ask}${s[key] != null && s[key] !== '' ? ` Right now: ${s[key]}${unit}.` : ''}` };
  }
  if (sure && intent === 'help') return { text: `Hi! ${HELP}` };
  return { text: `Sorry, I can only help with your practice plan. ${HELP}` };
}
