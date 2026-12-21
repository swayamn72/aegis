import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';

globalThis.location = { origin: 'https://example.test' };
const {sortBookings, mountApplication } = await import('../web/coach-tools.js');
delete globalThis.location;

class Element extends EventTarget {
  children = [];
  constructor(tag) { super(); this.tag = tag; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(key, value) { this[key] = value; }
  focus() { document.activeElement = this; }
  click() { this.dispatchEvent(new Event('click')); }
  input(value) { this.value = value; this.dispatchEvent(new Event('input')); }
  querySelector(selector) {
    if ([this.tag, '#' + this.id, '.' + this.className, this.textContent].includes(selector)) return this;
    for (const child of this.children) {
      const found = child.querySelector(selector);
      if (found) return found;
    }
  }
}

const fields = {
  game: 'Arena', language: 'English', specialty: 'Aim', bio: 'VOD reviews\nfor beginners',
  achievement: 'Finalist', evidence: 'Private proof', solo: '400', team: '0',
};
const start = new Date(2026, 0, 6, 10).getTime() / 1000;
const approved = { ...fields, solo: 400, team: 0, status: 'approved', slots: [start] };
let store, writes, calls, leave;

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(Date, 'now', () => (start - 86400) * 1000);
  globalThis.document = Object.assign(new EventTarget(), { createElement: tag => new Element(tag) });
  store = new Map();
  writes = 0;
  calls = [];
  globalThis.window = Object.assign(new EventTarget(), { localStorage: {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => { writes++; store.set(key, value); },
    removeItem: key => store.delete(key),
  } });
}

function coachTest(name, run) {
  test(name, async t => {
    setup(t);
    try {
      await run(t);
    } finally {
      leave?.();
      leave = null;
      await setImmediate();
      delete globalThis.window;
      delete globalThis.document;
    }
  });
}

async function open(username = 'Ace', mine = {}, apply = () => {}) {
  leave?.();
  const root = new Element('main');
  const api = async (action, input) => {
    calls.push(action);
    if (action === 'mine') return mine;
    await apply(input);
    return { status: 'pending' };
  };
  leave = mountApplication(root, { api, user: { username } });
  await setImmediate();
  return selector => root.querySelector(selector);
}

coachTest('debounces all fields and slot edits, restores only for the same account', async t => {
  const form = await open();
  for (const [name, value] of Object.entries(fields)) form('#coach-' + name).input(value);
  form('#coach-slot-0').input('2026-01-06T10:00');
  form('#coach-add-slot').click();
  form('#coach-slot-1').input('2026-01-07T11:30');
  t.mock.timers.tick(100);
  await setImmediate();
  assert.equal(writes, 0);
  t.mock.timers.tick(500);
  await setImmediate();
  assert.equal(writes, 1);
  const other = await open('Other');
  assert.equal(other('#coach-evidence').value, '');
  const restored = await open('ACE');
  for (const [name, value] of Object.entries(fields)) assert.equal(restored('#coach-' + name).value, value);
  assert.equal(restored('#coach-slot-0').value, '2026-01-06T10:00');
  assert.equal(restored('#coach-slot-1').value, '2026-01-07T11:30');
  restored('.remove').click();
  const reopened = await open();
  assert.equal(reopened('#coach-slot-0').value, '2026-01-07T11:30');
  assert.equal(reopened('#coach-slot-1'), undefined);
  assert.deepEqual(calls, ['mine', 'mine', 'mine', 'mine']);
});

coachTest('flushes incomplete drafts on background and ignores damaged or oversized data', async () => {
  const form = await open();
  form('#coach-game').input('In progress');
  form('#coach-add-slot').click();
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  await setImmediate();
  assert.equal(writes, 1);
  const [key] = store.keys();
  const restored = await open();
  assert.equal(restored('#coach-game').value, 'In progress');
  assert.equal(restored('#coach-slot-1').value, '');
  for (const bad of ['{', JSON.stringify({ ...fields, slots: Array(13).fill('') })]) {
    store.set(key, bad);
    const fresh = await open('Ace', { application: { ...approved, game: 'Original', status: 'rejected' } });
    assert.equal(fresh('#coach-game').value, 'Original');
    assert.ok(fresh('Not approved'));
  }
});

coachTest('approved card shows only open hours and keeps them separate from an unsent draft', async () => {
  const mine = {
    application: { ...approved, slots: [start - 90000, start, start + 3600, start + 7200] },
    requests: [
      { slot: start - 1800, status: 'accepted', incoming: false },
      { slot: start + 3600, status: 'pending', incoming: true },
      { slot: start + 7200, status: 'declined', incoming: true },
    ],
  };
  const form = await open('Ace', mine);
  assert.ok(form('Approved'));
  assert.equal(form('.open-times').children.length, 1);
  form('Edit availability').click();
  assert.equal(document.activeElement, form('#coach-slot-0'));
  assert.equal(form('#coach-slot-0').value, '2026-01-06T12:00');
  form('#coach-slot-0').input('2026-01-08T13:00');
  const restored = await open('Ace', mine);
  assert.equal(restored('#coach-slot-0').value, '2026-01-08T13:00');
  assert.equal(restored('.open-times').children[0].textContent, form('.open-times').children[0].textContent);
  restored('form').dispatchEvent(new Event('submit'));
  assert.match(restored('.review-warning').textContent, /pending.*hides your listing/);
  assert.deepEqual(calls, ['mine', 'mine']);
});

coachTest('failed submission keeps the draft, success clears it and cancels stale saves', async t => {
  const form = await open('Ace', { application: approved }, () => { throw new Error('Offline'); });
  form('#coach-game').input('Updated');
  form('form').dispatchEvent(new Event('submit'));
  form('Send for review').click();
  await setImmediate();
  assert.ok(form('Offline'));
  const retry = await open();
  assert.equal(retry('#coach-game').value, 'Updated');
  retry('#coach-game').input('Final');
  retry('form').dispatchEvent(new Event('submit'));
  retry('Send for review').click();
  await setImmediate();
  t.mock.timers.tick(1000);
  await setImmediate();
  assert.ok(retry('Pending'));
  assert.equal(store.size, 0);
  assert.deepEqual(calls, ['mine', 'apply', 'mine', 'apply']);
  retry('Edit application').click();
  assert.equal(retry('#coach-game').value, 'Final');
  assert.equal(retry('#coach-slot-0').value, '2026-01-06T10:00');
});

coachTest('a slow device write cannot recreate a submitted draft', async () => {
  const form = await open('Ace', { application: approved });
  let finish;
  window.localStorage.setItem = (key, value) => new Promise(resolve => {
    finish = () => { store.set(key, value); resolve(); };
  });
  form('#coach-game').input('Updated');
  form('form').dispatchEvent(new Event('submit'));
  form('Send for review').click();
  await setImmediate();
  finish();
  await setImmediate();
  assert.equal(store.size, 0);
  assert.ok(form('Sent for review'));
});

coachTest('blocked device storage does not prevent availability edits or submission', async () => {
  window.localStorage = null;
  let submitted;
  const form = await open('Ace', { application: { ...approved, slots: [start - 90000] } }, input => { submitted = input; });
  assert.ok(form('No open times. Add availability to appear in the directory again.'));
  form('#coach-slot-0').input('2026-01-06T10:00');
  form('form').dispatchEvent(new Event('submit'));
  form('Send for review').click();
  await setImmediate();
  assert.deepEqual(submitted.slots, [start]);
  assert.ok(form('Sent for review'));
  assert.ok(form('Could not clear the draft on this device.'));
});

test('bookings that need attention come first, then the latest finished ones',()=>{
  const list=[{id:'old',status:'completed',slot:10},{id:'review',status:'accepted',slot:null,created:5},
    {id:'cancelled',status:'cancelled',slot:null,created:30},{id:'later',status:'accepted',slot:90},{id:'soon',status:'pending',slot:50}];
  assert.deepEqual(sortBookings(list).map(b=>b.id),['soon','later','review','cancelled','old']);
});
