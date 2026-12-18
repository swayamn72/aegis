import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AssignmentError,
  CODE_PREFIX,
  createAssignment,
  decodeAssignment,
  encodeAssignment,
} from '../web/homework.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const base = { coach: 'Coach_Ana', title: 'Aim drills', due: '2026-12-31', minutes: 30, notes: 'Warm up first.' };
const valid = { id: '0f8fad5b-d9cb-469f-a165-70867728950e', ...base };

// Build a code from any raw payload, bypassing encodeAssignment validation.
const rawCode = (value) => CODE_PREFIX + Buffer.from(JSON.stringify(value)).toString('base64url');
const rejects = (fn) => assert.throws(fn, AssignmentError);

test('createAssignment returns a normalized plain object with a UUID', () => {
  const a = createAssignment({ ...base, coach: '  Coach_Ana ', title: '  Aim drills  ', notes: undefined });
  assert.match(a.id, UUID);
  assert.deepEqual(Object.keys(a), ['id', 'coach', 'title', 'due', 'minutes', 'notes']);
  assert.equal(a.coach, 'Coach_Ana');
  assert.equal(a.title, 'Aim drills');
  assert.equal(a.notes, '');
  assert.notEqual(createAssignment(base).id, createAssignment(base).id);
});

test('createAssignment accepts digit strings for minutes from form fields', () => {
  assert.equal(createAssignment({ ...base, minutes: '45' }).minutes, 45);
});

test('round-trips non-Latin text, emoji and literal markup', () => {
  const a = createAssignment({
    ...base,
    title: 'अभ्यास 練習 🎯',
    notes: 'Line one\n\tこんにちは <script>alert(1)</script> & "quotes"',
  });
  const code = encodeAssignment(a);
  assert.match(code, /^AEGIS1\.[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodeAssignment(code), a);
});

test('decoding ignores whitespace added in transport', () => {
  const code = encodeAssignment(valid);
  const wrapped = `  ${code.slice(0, 10)}\n${code.slice(10, 25)} \r\n\t${code.slice(25)}  `;
  assert.deepEqual(decodeAssignment(wrapped), valid);
});

test('encode drops extra keys and the decoded object is fresh', () => {
  const decoded = decodeAssignment(encodeAssignment({ ...valid, done: true, html: '<b>' }));
  assert.deepEqual(decoded, valid);
});

test('largest valid assignment still fits under the code limit', () => {
  const a = createAssignment({ ...base, title: '🎯'.repeat(70), notes: '😀'.repeat(300), minutes: 180 });
  const code = encodeAssignment(a);
  assert.ok(code.length < 4000, `code length ${code.length}`);
  assert.deepEqual(decodeAssignment(code), a);
});

test('overdue and leap-day dates are accepted', () => {
  assert.equal(createAssignment({ ...base, due: '2001-01-01' }).due, '2001-01-01');
  assert.equal(createAssignment({ ...base, due: '2028-02-29' }).due, '2028-02-29');
});

test('rejects bad dates', () => {
  for (const due of ['2026-02-30', '2027-02-29', '2026-13-01', '2026-00-10', '2026-1-5', '31/12/2026',
    '2026-12-31T00:00', '1999-12-31', '2101-01-01', '', 20261231, null]) {
    rejects(() => createAssignment({ ...base, due }));
  }
});

test('rejects bad coach tags, titles, minutes and notes', () => {
  for (const coach of ['ab', 'a'.repeat(21), 'bad tag', 'tag!', 'ünïcode', '', 42, undefined]) {
    rejects(() => createAssignment({ ...base, coach }));
  }
  for (const title of ['', '   ', 'x'.repeat(71), 'tab\there', 'bidi\u202Etxt', 7, null]) {
    rejects(() => createAssignment({ ...base, title }));
  }
  assert.equal(createAssignment({ ...base, title: 'x'.repeat(70) }).title.length, 70);
  for (const minutes of [0, 181, 30.5, -5, NaN, Infinity, '30.5', 'thirty', null, undefined]) {
    rejects(() => createAssignment({ ...base, minutes }));
  }
  for (const notes of ['x'.repeat(301), 'bell\u0007', 42, {}]) {
    rejects(() => createAssignment({ ...base, notes }));
  }
  assert.equal(createAssignment({ ...base, notes: 'x'.repeat(300) }).notes.length, 300);
});

test('errors are human friendly AssignmentErrors', () => {
  assert.throws(() => createAssignment({ ...base, minutes: 0 }), {
    name: 'AssignmentError',
    message: 'Minutes must be a whole number from 1 to 180.',
  });
});

test('rejects non-string, empty, oversized and foreign codes', () => {
  for (const code of [undefined, null, 42, {}, '', '   ', 'hello', 'AEGIS2.abc', 'aegis1.abc', 'AEGIS1.']) {
    rejects(() => decodeAssignment(code));
  }
  rejects(() => decodeAssignment(CODE_PREFIX + 'A'.repeat(4000)));
  rejects(() => decodeAssignment(' '.repeat(4001) + encodeAssignment(valid)));
});

test('rejects damaged payloads', () => {
  const code = encodeAssignment(valid);
  rejects(() => decodeAssignment(code + '!'));
  rejects(() => decodeAssignment(code.replace('AEGIS1.', 'AEGIS1.+/')));
  rejects(() => decodeAssignment(code.slice(0, -5)));
  rejects(() => decodeAssignment(CODE_PREFIX + 'A'));
  rejects(() => decodeAssignment(CODE_PREFIX + Buffer.from([0xff, 0xfe, 0xfd]).toString('base64url')));
  rejects(() => decodeAssignment(CODE_PREFIX + Buffer.from('not json').toString('base64url')));
});

test('rejects hostile or malformed JSON shapes', () => {
  for (const value of [null, [], [valid], 'text', 42, true]) {
    rejects(() => decodeAssignment(rawCode(value)));
  }
  rejects(() => decodeAssignment(rawCode({ ...valid, admin: true })));
  rejects(() => decodeAssignment(rawCode({ ...valid, token: 'secret' })));
  const proto = CODE_PREFIX + Buffer.from(
    JSON.stringify(valid).replace('{', '{"__proto__":{"polluted":true},'),
  ).toString('base64url');
  rejects(() => decodeAssignment(proto));
  assert.equal({}.polluted, undefined);
});

test('rejects wrong field types and values inside codes', () => {
  const cases = [
    { id: 'not-a-uuid' }, { id: 123 }, { id: undefined },
    { coach: '<img src=x>' }, { title: '' }, { title: ['a'] },
    { due: '2026-02-30' }, { minutes: '30' }, { minutes: 30.5 }, { minutes: 999 },
    { notes: 5 }, { notes: 'x'.repeat(301) },
  ];
  for (const change of cases) {
    rejects(() => decodeAssignment(rawCode({ ...valid, ...change })));
  }
});

test('decoding normalizes uppercase ids and allows missing notes', () => {
  const { notes, ...noNotes } = valid;
  const decoded = decodeAssignment(rawCode({ ...noNotes, id: valid.id.toUpperCase() }));
  assert.deepEqual(decoded, { ...valid, notes: '' });
});
