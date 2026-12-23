// The app's training logic must answer exactly like the web modules. Usage: node --test test/training.unit.test.mjs
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

registerHooks({resolve(name, context, next) {
  const url = name.startsWith('.') && context.parentURL ? new URL(name + '.ts', context.parentURL) : null;
  return next(url?.protocol === 'file:' && existsSync(fileURLToPath(url)) ? url.href : name, context);
}});
const load = async name => [await import(`../../web/${name}.js`), await import(`../src/lib/training/${name}.ts`)];
const [webPlan, appPlan] = await load('planner');
const [webHelp, appHelp] = await load('assistant');
const [webWork, appWork] = await load('homework');
const [webTrain, appTrain] = await load('training');
const [webHome, appHome] = await load('home');
const {readProfile, steps} = await import('../src/lib/training/profile.ts');
const timer = await import('../src/lib/training/timer.ts');

const run = f => {try {return {value: f()};} catch (e) {return {name: e.name, message: e.message};}};
const same = (a, b, note) => {const want = run(a); assert.deepEqual(run(b), want, note); return want;};
const copy = value => JSON.parse(JSON.stringify(value));
const day = (offset, hour = 12) => new Date(2026, 11, 24 + offset, hour, 30);
const goals = ['teammates', 'coach', 'pro', 'teach', undefined], paces = ['casual', 'focused', 'competitive', undefined];
const times = ['morning', 'afternoon', 'evening', 'night', 'flexible', undefined];

test('plans, defaults, weeks and greetings match', () => {
  for (const goal of goals) for (const pace of paces) for (const time of times) {
    same(() => webPlan.defaults({goal, pace, time}), () => appPlan.defaults({goal, pace, time}));
  }
  same(() => webPlan.defaults(null), () => appPlan.defaults(null));
  for (const focus of ['mechanics', 'teamwork', 'decisions', 'review', 'other']) for (const minutes of [0, 10, 11, 29, 30, 45, 60, 89, 90, 180, 500]) {
    for (let d = 0; d < 13; d++) {
      const s = {start: d % 2 ? '23:50' : '18:00', minutes, focus, days: 4};
      same(() => webPlan.plan(s, day(d)), () => appPlan.plan(s, day(d)));
    }
  }
  for (let d = -400; d < 400; d += 3) {
    same(() => webPlan.weekDays(day(d)), () => appPlan.weekDays(day(d)));
    same(() => webPlan.dayKey(day(d, 0)), () => appPlan.dayKey(day(d, 0)));
  }
  for (let h = 0; h < 24; h++) for (const p of [null, {handle: ' Sky '}]) same(() => webPlan.greeting(p, day(0, h)), () => appPlan.greeting(p, day(0, h)));
  for (const t of ['00:00', '08:05', '12:00', '23:59']) same(() => webPlan.clockLabel(t), () => appPlan.clockLabel(t));
});

const context = {
  settings: {minutes: 30, start: '18:00', focus: 'mechanics', days: 4}, weekCount: 2,
  tasks: [{title: 'Warm-up', detail: 'Easy reps.', minutes: 5, start: '18:00', done: true}, {title: 'Core drill', detail: 'Accuracy.', minutes: 20, start: '18:05', done: false}],
  homework: [{title: 'Essay', due: '2026-12-22', minutes: 40, done: false}, {title: 'Sheet', due: '2026-12-20', minutes: 25, done: false}, {title: 'Reading', due: '2026-12-19', minutes: 15, done: true}],
};
const lines = ['What’s next?', 'I only have 20 minutes', 'Suggest a drill', 'Weekly progress', 'What homework is due in 2 days?', 'shorter please', 'make it longer', 'longer', 'hello',
  'Move practice to 8', 'pm', 'morning', '9', 'How about 30 instead?', 'how about 3?', 'move practice to 7:15 pm', 'start at 8 tonight', '19:30', '25:00', '13 pm', '12 am', 'noon',
  'change focus to teamwork', 'improve my aim', 'suggest a drill for decisions for 1 hour 15 min', '1.5 hours', 'half an hour', '4 hours', '5 minutes', '8 days a week', 'train every day',
  '30 minutes 3 days a week', 'Move to 7pm on 5 days', '30 minutes please', 'change start time', 'days per week', 'change duration', 'change my focus', 'am', '7', '45', 'tell me a joke', '', null, 'qwerty zxcv', '🎯'];
test('the offline guide gives the same answer to every message and follow-up', () => {
  const spare = [context, null, {settings: {}}, {settings: {minutes: 10}}, {settings: {minutes: 180, days: 7}, tasks: context.tasks.map(t => ({...t, done: true}))}];
  for (const line of lines) {
    same(() => webHelp.extract(line), () => appHelp.extract(line), line);
    same(() => webHelp.classify(line), () => appHelp.classify(line), line);
    for (const c of spare) {
      same(() => webHelp.localReply(line, c), () => appHelp.localReply(line, c), line);
      for (const before of lines) {
        const history = [{role: 'user', content: 'hi'}, {role: 'assistant', content: webHelp.localReply(before, c).text}];
        same(() => webHelp.localReply(line, c, history), () => appHelp.localReply(line, c, history), before + ' > ' + line);
      }
    }
  }
});

const valid = {id: '0f8fad5b-d9cb-469f-a165-70867728950e', coach: 'Coach_Ana', title: 'Aim drills', due: '2026-12-31', minutes: 30, notes: 'Warm up first.'};
const code = value => webWork.CODE_PREFIX + Buffer.from(JSON.stringify(value)).toString('base64url');
test('homework codes work in both directions', () => {
  const changes = [{}, {title: 'अभ्यास 練習 🎯', notes: 'One\r\n\tTwo <b>&"'}, {title: '🎯'.repeat(70), notes: '😀'.repeat(300)}, {title: 'x'.repeat(71)}, {title: ' '}, {title: 'a\u202Eb'}, {title: 7},
    {notes: undefined}, {notes: 5}, {notes: 'x'.repeat(301)}, {notes: 'bell\u0007'}, {minutes: 0}, {minutes: 181}, {minutes: 30.5}, {minutes: '30'}, {coach: 'ab'}, {coach: '<img>'}, {coach: ' Ana '},
    {id: 'no'}, {id: valid.id.toUpperCase()}, {due: '2026-02-30'}, {due: '2028-02-29'}, {due: '1999-12-31'}, {due: 5}, {admin: true}];
  for (const change of changes) {
    const item = {...valid, ...change};
    const made = same(() => webWork.encodeAssignment(item), () => appWork.encodeAssignment(item));
    if (made.value) same(() => webWork.decodeAssignment(made.value), () => appWork.decodeAssignment(made.value));
    same(() => webWork.decodeAssignment(code(item)), () => appWork.decodeAssignment(code(item)));
  }
  const good = webWork.encodeAssignment(valid);
  for (const text of [undefined, 42, '', '  ', 'hello', 'AEGIS2.abc', 'AEGIS1.', 'AEGIS1.A', good + '!', good.slice(0, -5), good.replace('.', '.\n '), 'A'.repeat(4001), code([]), code(null), code('text'),
    webWork.CODE_PREFIX + Buffer.from([0xff, 0xfe, 0xfd]).toString('base64url')]) same(() => webWork.decodeAssignment(text), () => appWork.decodeAssignment(text));
  for (const minutes of ['45', ' 7 ', '30.5', 'x', null]) {
    const {id, ...form} = {...valid, minutes};
    const strip = f => () => {const {id: _, ...rest} = f(); return rest;};
    same(strip(() => webWork.createAssignment(form)), strip(() => appWork.createAssignment({id, ...form})));
  }
});

test('a month of training ends in the same saved record', () => {
  const profile = {goal: 'pro', pace: 'casual', time: 'evening', handle: 'Sky'};
  const [web, app] = [webTrain, appTrain].map(m => m.openTraining(null, profile, day(0)));
  const both = act => {same(() => act(webTrain, web), () => act(appTrain, app)); assert.deepEqual(copy(app), copy(web));};
  for (let d = 0; d < 30; d++) {
    const now = day(d);
    both((m, s) => m.roll(s, now));
    if (d % 7 === 1) both((m, s) => m.changePlan(s, {minutes: 20 + d, focus: 'review'}, d % 2 === 0, now));
    if (d % 9 === 2) both((m, s) => m.changePlan(s, {minutes: 5}, false, now));
    for (const [n, {id}] of webTrain.snapshot(web, now).tasks.entries()) if (d % 5 || n) both((m, s) => m.toggleTask(s, id, now));
    if (d % 4 === 0) both((m, s) => m.toggleTask(s, 'warmup', now));
    both((m, s) => m.toggleTask(s, 'missing', now));
    both((m, s) => m.snapshot(s, now));
    same(() => webHome.weekSummary(web, webTrain.snapshot(web, now), now), () => appHome.weekSummary(app, appTrain.snapshot(app, now), now));
  }
  const now = day(29);
  for (const id of ['a', 'a', 'b']) both((m, s) => m.addHomework(s, {...valid, id, due: '2027-01-2' + s.homework.length}, id === 'b'));
  for (let n = 0; n < 30; n++) both((m, s) => m.recordTurn(s, 'chat' + Math.floor(n / 7), 'hi', {text: 'hello', source: 'local', change: n % 2 ? {days: 3} : undefined}));
  for (const p of [profile, {...profile, pace: 'competitive', time: 'night'}, {}]) same(() => webTrain.openTraining(copy(web), p, now), () => appTrain.openTraining(copy(app), p, now));
  for (const bad of [{version: 2}, {version: 1}, {...copy(web), settings: {...web.settings, start: '9'}}]) same(() => webTrain.openTraining(copy(bad), profile, now), () => appTrain.openTraining(copy(bad), profile, now));
  const slot = Math.floor(now / 1000) + 3600, booking = {status: 'accepted', slot, coach: 'Mira', player: 'Sky', title: 'Aim'};
  for (const p of [null, profile]) for (const bookings of [[], [booking], [{...booking, incoming: true, title: ''}], [{...booking, status: 'pending'}], [{...booking, slot: slot - 9000}], [{...booking, offer_kind: 'gameplay_review'}]]) {
    for (const done of [false, true]) {
      const data = webTrain.snapshot(web, now);
      data.tasks = data.tasks.map(t => ({...t, done}));
      for (const homework of [[], [{...valid, due: '2026-01-01', done: false}], [{...valid, due: '2027-12-01', done: false}]]) {
        same(() => webHome.nextAction(p, {...data, homework}, bookings, now), () => appHome.nextAction(p, {...data, homework}, bookings, now));
      }
    }
  }
});

test('profiles are read safely', () => {
  const good = {goal: 'pro', pace: 'casual', time: 'night', handle: 'Sky_1'};
  assert.deepEqual(readProfile({...good, mascot: 'red', extra: 1}), good);
  for (const bad of [null, 'x', {}, {...good, goal: 'win'}, {...good, handle: 'a b'}, {...good, time: undefined}]) assert.equal(readProfile(bad), null);
  assert.deepEqual(steps.map(s => s.options.length), [4, 3, 5]);
});

test('the timer follows the wall clock', () => {
  let t = timer.begin('2026-12-24', 'drill', 13);
  assert.equal(timer.countdown(timer.remaining(t, 0)), '13:00');
  t = timer.resume(t, 1000);
  assert.equal(timer.remaining(t, 61_000), 12 * 60_000);
  t = timer.pause(t, 61_000);
  assert.equal(timer.remaining(t, 9e9), 12 * 60_000);
  t = timer.resume(t, 100_000);
  assert.equal(timer.remaining(t, 9e9), 0);
  assert.equal(timer.remaining(t, 0), t.total, 'a clock set back never adds time');
  assert.equal(timer.countdown(59_001), '1:00');
  assert.deepEqual(timer.readTimer(copy(t)), t);
  for (const bad of [null, {}, {...t, left: -1}, {...t, endsAt: 'x'}]) assert.equal(timer.readTimer(bad), null);
});
