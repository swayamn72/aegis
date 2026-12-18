// Portable homework assignments, shared from coach to player as copy/paste codes.
// No DOM and no storage. Decoded codes are unverified instructions, never credentials:
// show their fields with textContent only.

export const CODE_PREFIX = 'AEGIS1.';
export const MAX_CODE_LENGTH = 4000;

// Keep in sync with tagPattern in web/app.js.
const TAG_PATTERN = /^[A-Za-z0-9_]{3,20}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const PAYLOAD_PATTERN = /^[A-Za-z0-9_-]+$/;
const FIELDS = ['id', 'coach', 'title', 'due', 'minutes', 'notes'];
// C0/C1 control characters and bidi overrides; notes may keep tab and newline.
const BAD_CHARS = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/;
const BAD_NOTE_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/;
const DAMAGED = 'This homework code is damaged or incomplete. Ask your coach to send it again.';

export class AssignmentError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AssignmentError';
  }
}

function fail(message) {
  throw new AssignmentError(message);
}

/** Build a new assignment. `minutes` may be a number or a digit string from a form field. */
export function createAssignment({ coach, title, due, minutes, notes } = {}) {
  if (typeof minutes === 'string' && /^\s*\d{1,3}\s*$/.test(minutes)) minutes = Number(minutes);
  return normalize({ id: newId(), coach, title, due, minutes, notes });
}

/** Turn a valid assignment into a compact, whitespace-free code. Extra keys are dropped. */
export function encodeAssignment(assignment) {
  const bytes = new TextEncoder().encode(JSON.stringify(normalize(assignment)));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const base64url = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return CODE_PREFIX + base64url;
}

/** Read a pasted code. Whitespace (line wraps, spaces) is ignored. */
export function decodeAssignment(code) {
  if (typeof code !== 'string') fail('Paste a homework code.');
  if (code.length > MAX_CODE_LENGTH) fail('This homework code is too long.');
  const compact = code.replace(/\s+/g, '');
  if (!compact) fail('Paste a homework code.');
  if (!compact.startsWith(CODE_PREFIX)) fail('This is not an Aegis homework code.');

  const payload = compact.slice(CODE_PREFIX.length);
  if (!PAYLOAD_PATTERN.test(payload) || payload.length % 4 === 1) fail(DAMAGED);

  let data;
  try {
    const padded = payload.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (payload.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    fail(DAMAGED);
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) fail(DAMAGED);
  if (Object.keys(data).some((key) => !FIELDS.includes(key))) {
    fail('This homework code has unexpected details. Ask your coach to send it again.');
  }
  return normalize(data);
}

// Shared validation. Always returns a fresh object built only from known fields.
function normalize(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('Homework details are missing.');

  const id = typeof raw.id === 'string' ? raw.id.toLowerCase() : '';
  if (!UUID_PATTERN.test(id)) fail('This homework is missing a valid ID.');

  const coach = typeof raw.coach === 'string' ? raw.coach.trim() : '';
  if (!TAG_PATTERN.test(coach)) fail('Coach tag must be 3–20 letters, numbers or underscores.');

  const title = cleanText(raw.title, 'Title', 70, false);
  if (!title) fail('Add a title for this homework.');

  const due = cleanDate(raw.due);

  const { minutes } = raw;
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) {
    fail('Minutes must be a whole number from 1 to 180.');
  }

  const notes = raw.notes === undefined || raw.notes === null ? '' : cleanText(raw.notes, 'Notes', 300, true);

  return { id, coach, title, due, minutes, notes };
}

function cleanText(value, label, max, multiline) {
  if (typeof value !== 'string') fail(`${label} must be text.`);
  let text = value.normalize('NFC').trim();
  if (multiline) text = text.replace(/\r\n?/g, '\n');
  if ((multiline ? BAD_NOTE_CHARS : BAD_CHARS).test(text)) fail(`${label} contains characters that aren't allowed.`);
  // Count code points so emoji and non-Latin scripts are measured fairly.
  if ([...text].length > max) fail(`${label} must be ${max} characters or fewer.`);
  return text;
}

// A real local calendar date (no time zone). Past dates are allowed for overdue work.
function cleanDate(value) {
  const match = typeof value === 'string' ? DATE_PATTERN.exec(value.trim()) : null;
  if (match) {
    const [year, month, day] = match.slice(1).map(Number);
    const date = new Date(year, month - 1, day);
    const real = date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
    if (real && year >= 2000 && year <= 2100) return match[0];
  }
  fail('Due date must be a real date like 2026-12-31.');
}

function newId() {
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID();
  if (typeof cryptoApi?.getRandomValues !== 'function') fail('Secure random numbers are not available on this device.');
  // RFC 4122 version 4 fallback for webviews without randomUUID.
  const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
