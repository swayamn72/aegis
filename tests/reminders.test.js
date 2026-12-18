import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { reminderHint, setReminder } from '../web/reminders.js';

let shown;
let store;

class FakeNotification {
  static permission = 'granted';
  static requestPermission = mock.fn(async () => 'granted');
  constructor(title, options) {
    shown.push({ title, ...options });
  }
}

function define(name, value) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

beforeEach(() => {
  shown = [];
  store = new Map();
  FakeNotification.permission = 'granted';
  FakeNotification.requestPermission.mock.resetCalls();
  define('Notification', FakeNotification);
  define('localStorage', {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
  });
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: new Date(2026, 0, 5, 7, 59).getTime() });
});

afterEach(async () => {
  await setReminder(null);
  mock.timers.reset();
});

test('explains its limitation', () => {
  assert.match(reminderHint, /open/);
});

test('fires once at the chosen local time', async () => {
  await setReminder('08:00');
  mock.timers.tick(30_000);
  assert.equal(shown.length, 0);
  mock.timers.tick(10 * 60_000);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].tag, 'aegis-reminder');
});

test('fires again the next day', async () => {
  await setReminder('08:00');
  mock.timers.tick(2 * 60_000);
  assert.equal(shown.length, 1);
  mock.timers.tick(24 * 60 * 60_000);
  assert.equal(shown.length, 2);
});

test('fires once even when storage fails', async () => {
  define('localStorage', {
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('blocked'); },
  });
  await setReminder('08:00');
  mock.timers.tick(10 * 60_000);
  assert.equal(shown.length, 1);
});

test('a tab stops after another tab turns reminders off', async () => {
  await setReminder('08:00');
  store.set('aegis.reminder.time', 'off');
  mock.timers.tick(2 * 60_000);
  assert.equal(shown.length, 0);
});

test('skips a reminder another tab already showed', async () => {
  store.set('aegis.reminder.fired', '2026-1-5 08:00');
  await setReminder('08:00');
  mock.timers.tick(2 * 60_000);
  assert.equal(shown.length, 0);
});

test('stays quiet when enabled after today\'s time', async () => {
  await setReminder('07:30');
  mock.timers.tick(60 * 60_000);
  assert.equal(shown.length, 0);
});

test('turning off stops the timer', async () => {
  await setReminder('08:00');
  await setReminder(null);
  mock.timers.tick(5 * 60_000);
  assert.equal(shown.length, 0);
});

test('never prompts unless asked', async () => {
  FakeNotification.permission = 'default';
  await assert.rejects(setReminder('08:00'), /Allow notifications/);
  assert.equal(FakeNotification.requestPermission.mock.callCount(), 0);
  await setReminder(null, true);
  assert.equal(FakeNotification.requestPermission.mock.callCount(), 0);
});

test('prompts on an explicit request', async () => {
  FakeNotification.permission = 'default';
  FakeNotification.requestPermission.mock.mockImplementationOnce(async () => {
    FakeNotification.permission = 'granted';
    return 'granted';
  });
  await setReminder('08:00', true);
  assert.equal(FakeNotification.requestPermission.mock.callCount(), 1);
  mock.timers.tick(2 * 60_000);
  assert.equal(shown.length, 1);
});

test('reports blocked, unsupported and invalid input', async () => {
  FakeNotification.permission = 'denied';
  await assert.rejects(setReminder('08:00', true), /blocked/);
  define('Notification', undefined);
  await assert.rejects(setReminder('08:00'), /does not support/);
  await assert.rejects(setReminder('8:00'), /like 18:30/);
});
