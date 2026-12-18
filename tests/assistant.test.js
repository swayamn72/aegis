import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localReply, classify, extract } from '../web/assistant.js';

const context = {
  settings: { minutes: 30, start: '18:00', focus: 'mechanics', days: 4 },
  tasks: [
    { title: 'Warm-up', detail: 'Easy reps to get loose.', minutes: 5, start: '18:00', done: true },
    { title: 'Core drill', detail: 'Focus on accuracy.', minutes: 20, start: '18:05', done: false },
  ],
  weekCount: 2,
  homework: [
    { title: 'Essay', due: '2026-12-22', minutes: 40, done: false },
    { title: 'Maths sheet', due: '2026-12-20', minutes: 25, done: false },
    { title: 'Reading', due: '2026-12-19', minutes: 15, done: true },
  ],
};
const said = (content) => [{ role: 'user', content: 'hi' }, { role: 'assistant', content }];

test('classifier picks the right intent with confidence', () => {
  for (const [text, intent] of [
    ['What should I do next?', 'next'], ['What is my weekly progress?', 'progress'],
    ['What homework is due?', 'homework'], ['Suggest a drill', 'drill'], ['shorter please', 'shorter'], ['hello', 'help'],
  ]) {
    const result = classify(text);
    assert.equal(result.intent, intent, text);
    assert.ok(result.confidence >= 0.5, `${text}: ${result.confidence}`);
  }
  assert.equal(classify('qwerty zxcv').intent, 'unknown');
});

test('suggests a duration without applying it', () => {
  const reply = localReply('I only have 20 minutes', context);
  assert.deepEqual(reply.change, { minutes: 20 });
  assert.match(reply.text, /suggest 20-minute sessions.*apply it\?/);
  assert.equal(context.settings.minutes, 30, 'context is never mutated');
});

test('parses time, focus and days', () => {
  assert.deepEqual(localReply('Move practice to 8 pm', context).change, { start: '20:00' });
  assert.deepEqual(localReply('change focus to teamwork', context).change, { focus: 'teamwork' });
  assert.deepEqual(localReply('practice 5 days a week', context).change, { days: 5 });
  assert.deepEqual(localReply('train every day', context).change, { days: 7 });
});

test('number/time ambiguity regressions', () => {
  assert.deepEqual(extract('20 minutes at 8 pm'), { ...extract(''), minutes: 20, start: '20:00' });
  assert.deepEqual(localReply('30 minutes 3 days a week', context).change, { days: 3 });
  assert.deepEqual(localReply('Move to 7pm on 5 days', context).change, { start: '19:00', days: 5 });
  assert.equal(extract('1.5 hours').minutes, 90);
  assert.equal(extract('half an hour').minutes, 30);
  assert.equal(extract('1 hour 15 min').minutes, 75);
  assert.equal(extract('19:30').start, '19:30');
  assert.equal(extract('08:30').start, '08:30');
  assert.equal(extract('12 am').start, '00:00');
  assert.equal(extract('12 pm').start, '12:00');
  assert.equal(extract('7 a.m.').start, '07:00');
  // Hours 1-12 without am/pm must not be guessed.
  for (const text of ['Move practice to 8', 'start at 8', 'start at 8:30']) {
    const reply = localReply(text, context);
    assert.equal(reply.change, undefined, text);
    assert.match(reply.text, /am or .* pm\?/, text);
  }
  // "am" as a word is not a time; day-part words settle 1-12 hours.
  assert.deepEqual(localReply('I am free for 20', context).change, { minutes: 20 });
  assert.deepEqual(localReply('start at 8 tonight', context).change, { start: '20:00' });
  assert.deepEqual(localReply('Move practice to 8 tonight', context).change, { start: '20:00' });
  // Time spans in questions are not days-per-week settings.
  const due = localReply('What homework is due in 2 days?', context);
  assert.equal(due.change, undefined);
  assert.match(due.text, /Open homework/);
  const past = localReply('How did I do over the last 3 days?', context);
  assert.equal(past.change, undefined);
  assert.match(past.text, /This week/);
  assert.match(localReply('13 pm', context).text, /couldn't read/);
  assert.match(localReply('25:00', context).text, /couldn't read/);
});

test('clarified am/pm follow-up', () => {
  const ask = localReply('Move practice to 8', context).text;
  assert.deepEqual(localReply('pm', context, said(ask)).change, { start: '20:00' });
  assert.deepEqual(localReply('morning', context, said(ask)).change, { start: '08:00' });
  assert.equal(localReply('I am not sure', context, said(ask)).change, undefined);
  assert.deepEqual(localReply('9', context, said(ask)).change, undefined, 'still asks am/pm');
});

test('keeps suggestions in range', () => {
  const low = localReply('I only have 5 minutes', context);
  assert.deepEqual(low.change, { minutes: 10 });
  assert.match(low.text, /10–180/);
  assert.deepEqual(localReply('4 hours', context).change, { minutes: 180 });
  assert.deepEqual(localReply('8 days a week', context).change, { days: 7 });
  assert.match(localReply('shorter please', { settings: { minutes: 10 } }).text, /already the shortest/);
  assert.equal(localReply('longer please', { settings: { minutes: 180 } }).change, undefined);
});

test('does not suggest what is already set', () => {
  const reply = localReply('30 minutes please', context);
  assert.equal(reply.change, undefined);
  assert.match(reply.text, /already has 30-minute sessions/);
  assert.doesNotMatch(reply.text, /apply/);
});

test('relative and follow-up changes', () => {
  assert.deepEqual(localReply('shorter please', context).change, { minutes: 20 });
  assert.deepEqual(localReply('make it longer', context).change, { minutes: 45 });
  const first = localReply('I only have 20 minutes', context).text;
  assert.deepEqual(localReply('How about 30 instead?', { settings: { minutes: 60 } }, said(first)).change, { minutes: 30 });
  assert.deepEqual(localReply('shorter please', context, said(first)).change, { minutes: 15 });
  const time = localReply('Move practice to 8 pm', context).text;
  assert.deepEqual(localReply('How about 9 instead?', context, said(time)).change, { start: '21:00' });
  const days = localReply('practice 5 days a week', context).text;
  assert.deepEqual(localReply('how about 3?', context, said(days)).change, { days: 3 });
});

test('answers from context only', () => {
  assert.match(localReply('What should I do next?', context).text, /Core drill.*20 min.*18:05/);
  const progress = localReply('What is my weekly progress?', context).text;
  assert.match(progress, /2 of 4.*2 to go.*1 of 2 tasks/);
  assert.match(localReply('What is my weekly progress?', { settings: {} }).text, /don't have/);
  const hw = localReply('What homework is due?', context).text;
  assert.ok(hw.indexOf('Maths sheet') < hw.indexOf('Essay'));
  assert.doesNotMatch(hw, /Reading/);
  assert.match(localReply('What homework is due?', {}).text, /No open homework/);
  const done = { ...context, tasks: context.tasks.map((t) => ({ ...t, done: true })) };
  assert.match(localReply('what next', done).text, /All 2 tasks are done/);
});

test('drills follow focus and time without suggesting changes', () => {
  const reply = localReply('Suggest a drill', context);
  assert.equal(reply.change, undefined);
  assert.match(reply.text, /mechanics drill.*30 minutes: 6 min warm-up, 19 min drill, 5 min recap/);
  assert.match(localReply('suggest a drill for teamwork', context).text, /teamwork drill/);
});

test('unknown input gets short scoped help', () => {
  const reply = localReply('tell me a joke', context);
  assert.equal(reply.change, undefined);
  assert.match(reply.text, /practice plan/);
  assert.equal(localReply('', null).change, undefined);
});
