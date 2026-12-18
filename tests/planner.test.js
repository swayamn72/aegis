import test from 'node:test';
import assert from 'node:assert/strict';
import { dayKey, weekKey, weekDays, defaults, plan, greeting } from '../web/planner.js';

const FOCUSES = ['mechanics', 'teamwork', 'decisions', 'review'];

test('dayKey uses the local calendar', () => {
  assert.equal(dayKey(new Date(2026, 0, 5, 0, 1)), '2026-01-05');
  assert.equal(dayKey(new Date(2026, 11, 31, 23, 59)), '2026-12-31');
});

test('weekKey returns Monday, across month and year edges', () => {
  assert.equal(weekKey(new Date(2026, 11, 20)), '2026-12-14'); // Sunday
  assert.equal(weekKey(new Date(2026, 11, 14)), '2026-12-14'); // Monday
  assert.equal(weekKey(new Date(2027, 0, 2)), '2026-12-28');
});

test('weekDays gives 7 consecutive keys, including DST weeks', () => {
  for (const date of [new Date(2026, 2, 29), new Date(2026, 9, 25), new Date(2026, 10, 1)]) {
    const days = weekDays(date);
    assert.equal(days.length, 7);
    assert.equal(new Set(days).size, 7);
    assert.equal(days[0], weekKey(date));
    days.forEach((k, i) => {
      const [y, m, d] = days[0].split('-').map(Number);
      assert.equal(k, dayKey(new Date(y, m - 1, d + i)));
    });
  }
  assert.deepEqual(weekDays(new Date(2026, 2, 8)), [
    '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08',
  ]);
});

test('defaults match the spec and reflect the profile', () => {
  assert.deepEqual(defaults({}), { start: '18:00', minutes: 45, days: 4, focus: 'teamwork' });
  assert.deepEqual(defaults(null), defaults({}));
  assert.deepEqual(defaults({ time: 'morning', pace: 'competitive', goal: 'coach' }),
    { start: '08:00', minutes: 60, days: 5, focus: 'mechanics' });
  assert.equal(defaults({ goal: 'teach' }).focus, 'review');
  assert.equal(defaults({ pace: 'casual' }).days, 3);
});

test('plan fits minutes exactly with 3-5 unique tasks', () => {
  const date = new Date(2026, 11, 19);
  for (const focus of FOCUSES) {
    for (let minutes = 10; minutes <= 180; minutes++) {
      const tasks = plan({ start: '18:00', minutes, focus }, date);
      assert.ok(tasks.length >= 3 && tasks.length <= 5);
      assert.equal(new Set(tasks.map(t => t.id)).size, tasks.length);
      assert.equal(tasks.reduce((sum, t) => sum + t.minutes, 0), minutes);
      for (const t of tasks) {
        assert.ok(Number.isInteger(t.minutes) && t.minutes >= 1);
        assert.match(t.start, /^\d\d:\d\d$/);
        assert.ok(t.title && t.detail);
      }
    }
  }
});

test('plan reflects focus, keeps ids stable and varies by day', () => {
  const a = plan({ minutes: 60, focus: 'mechanics' }, new Date(2026, 11, 19));
  const b = plan({ minutes: 60, focus: 'mechanics' }, new Date(2026, 11, 20));
  assert.deepEqual(a.map(t => t.id), b.map(t => t.id));
  assert.notDeepEqual(a.map(t => t.detail), b.map(t => t.detail));
  assert.deepEqual(a, plan({ minutes: 60, focus: 'mechanics' }, new Date(2026, 11, 19, 23)));
  assert.ok(a.some(t => /Mechanics/.test(t.title)));
  assert.ok(plan({ minutes: 60, focus: 'review' }).some(t => /Review/.test(t.title)));
  const drill = (focus, minutes = 60) => plan({ minutes, focus }, new Date(2026, 11, 19)).find(t => t.id === 'drill');
  assert.notEqual(drill('mechanics').detail, drill('teamwork').detail);
  assert.ok(drill('review', 15), 'short sessions keep the focused drill');
  assert.deepEqual(plan({ minutes: 45, focus: 'nope' }, new Date(2026, 0, 1)),
    plan({ minutes: 45, focus: 'teamwork' }, new Date(2026, 0, 1)));
});

test('plan start times are sequential and wrap midnight', () => {
  const tasks = plan({ start: '23:30', minutes: 120, focus: 'teamwork' }, new Date(2026, 0, 1));
  assert.equal(tasks[0].start, '23:30');
  assert.equal(tasks[1].start, clockAdd('23:30', tasks[0].minutes));
  assert.ok(tasks.some(t => t.start.startsWith('00:')));
});

function clockAdd(start, add) {
  const [h, m] = start.split(':').map(Number);
  const t = (h * 60 + m + add) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

test('greeting follows time of day and handle', () => {
  const at = h => new Date(2026, 0, 1, h);
  assert.equal(greeting({ handle: 'Sky' }, at(8)), 'Good morning, Sky!');
  assert.equal(greeting({ handle: 'Sky' }, at(13)), 'Good afternoon, Sky!');
  assert.equal(greeting({ handle: 'Sky' }, at(20)), 'Good evening, Sky!');
  assert.equal(greeting({ handle: 'Sky' }, at(2)), 'Good evening, Sky!');
  assert.equal(greeting({}, at(6)), 'Good morning!');
});
