// Coach application form and session requests list for signed-in users.
// Server data is untrusted: everything is rendered with textContent, never HTML.
import {bookingTab,bookingNoun,createMyBookings,createCompletion,isBookingComplete,canReplaceTime,zoneName} from './my-bookings.js';
import {cancelPrompt,paymentNote,problems,reviewNotice,starState,kinds,formats,focuses,money,fee,tracker,label as displayLabel,gameName,icon,indiaDate,payoutText,coachTitle} from './offers.js';
import {APPEAL_PATH,mountCoachDashboard,mountBookingRequests,mountManageOffers,mountAvailability,availabilityWeek,mountProfileEditor,mountVerification} from './account.js';
import { coachDrafts } from './storage.js';
import { viewReceipt, testNotice } from './receipt.js';
import { enter, cheer } from './motion.js';
import { success } from './haptics.js';
import { alertNudge } from './alerts.js';

const LIMITS = { game: 40, language: 40, specialty: 60, bio: 400, achievement: 160, evidence: 300 };
const TEXT_FIELDS = Object.keys(LIMITS);
const PUBLIC_FIELDS = TEXT_FIELDS.filter(name=>name!=='evidence');
const profileText = profile=>JSON.stringify(PUBLIC_FIELDS.map(name=>profile?.[name]??''));
const MAX_PRICE = 100000;
const MAX_SLOTS = 900;
// Longer lists of times are shown one day at a time.
const FLAT_SLOTS = 12;
// Room for the profile text, every time and the published times they started from.
const MAX_DRAFT = 8192 + MAX_SLOTS * 80;
const HOUR = 3600;
const DAY = 86400;
const WINDOW = 90 * DAY;
const LOCAL_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;
const STATUS = {
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Not approved',
};
const STATUS_NOTE = {
  pending: 'Aegis is reviewing your application. Check back here for a decision. Your listing stays hidden during review.',
  approved: 'Sending changes, even just new times, returns your application to pending and hides your listing until Aegis approves it again.',
  rejected: 'Check your details and proof, update your times and send your application for review again.',
};
const VERIFIED_NOTE = 'Coach approval is separate from Aegis Verified. Verified is only granted by Aegis and cannot be requested here.';

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const slotFormat = new Intl.DateTimeFormat(undefined, {
  weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
});
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'text') node.textContent = value;
    else if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node && typeof value !== 'string') node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  if (tag==='button' && !['text-link','remove','ds-chip'].includes(props.class)) node.classList?.add('ds-btn');
  if (tag==='select' || tag==='textarea' || (tag==='input' && !['radio','checkbox'].includes(props.type))) node.classList?.add('ds-input');
  if (props.role==='alert') node.classList?.add('ds-error');
  for (const child of children) if (child) node.append(child);
  return node;
}

function button(text, onclick, className = 'outline') {
  return el('button', { type: 'button', class: className, text, onclick });
}

function heading(title, ...actions) {
  const h2 = el('h2', { text: title, tabindex: '-1' });
  return el('div', { class: 'heading' }, h2, ...actions);
}

function shell(root, ...children) {
  const section = el('section', { class: 'coach-tools' }, ...children);
  root.replaceChildren(section);
  section.querySelector('h2')?.focus();
  return section;
}

function message(error) {
  return error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.';
}

// Disabling a focused control drops focus. Restore it unless the person has moved on.
function refocus(node) {
  if (document.activeElement===document.body) node?.focus?.({preventScroll:true});
}

function length(text) {
  return [...text].length;
}

function now() {
  return Math.floor(Date.now() / 1000);
}

function formatSlot(seconds) {
  return Number.isInteger(seconds) ? slotFormat.format(new Date(seconds * 1000)) : 'Time not set';
}

function nextOpenLabel(seconds) {
  if (!Number.isInteger(seconds)) return null;
  const when=new Date(seconds*1000);
  const today=new Date(Date.now()),tomorrow=new Date(today);
  tomorrow.setDate(today.getDate()+1);
  const day=when.toDateString()===today.toDateString()?'Today':
    when.toDateString()===tomorrow.toDateString()?'Tomorrow':dayFormat.format(when);
  const time=when.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit',timeZoneName:'short'});
  return day+', '+time;
}

function formatPrice(value) {
  return Number.isInteger(value) && value > 0 ? `${rupees.format(value)} per hour` : 'Not offered';
}

function pad(number) {
  return String(number).padStart(2, '0');
}

function toLocalInput(seconds) {
  const date = new Date(seconds * 1000);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// A local datetime-local value to UNIX seconds, or null if it is not a real time.
function fromLocalInput(value) {
  const match = LOCAL_PATTERN.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute, second = 0] = match.slice(1).map((part) => Number(part ?? 0));
  const date = new Date(year, month - 1, day, hour, minute, second);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return Math.floor(date.getTime() / 1000);
}

function countTimes(count) {
  return `${count} ${count === 1 ? 'time' : 'times'}`;
}

function zoneNote() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return zone ? ` (${zone})` : '';
}

// Hourly starts on every day of a range, leaving out any that can't join the listed values.
function planTimes({ from, to, first, last }, values, reserved = () => false) {
  const current = now();
  const minutes = text => /^\d{2}:\d{2}/.test(text) ? Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5)) : null;
  const start = minutes(first);
  const end = minutes(last);
  // Noon stays on the right day when clocks change.
  let noon = fromLocalInput(`${from}T12:00`);
  if (noon === null || from < toLocalInput(current).slice(0, 10)) return { field: 'from', error: 'Choose a first day from today onwards.' };
  if (fromLocalInput(`${to}T12:00`) === null || to < from) return { field: 'to', error: 'Choose a last day on or after the first day.' };
  if (fromLocalInput(`${to}T00:00`) > current + WINDOW) return { field: 'to', error: 'The last day must be within the next 90 days.' };
  if (start === null) return { field: 'first', error: 'Choose the first start time.' };
  if (end === null || end < start) {
    return { field: 'last', error: 'Choose a last start time at or after the first one. Add times after midnight as a separate range.' };
  }
  const listed = values.filter(Boolean).map(fromLocalInput).filter(slot => slot !== null);
  const added = [];
  let duplicate = 0, overlap = 0, unavailable = 0;
  for (; toLocalInput(noon).slice(0, 10) <= to; noon += DAY) {
    const day = toLocalInput(noon).slice(0, 10);
    for (let at = start; at <= end; at += 60) {
      const value = `${day}T${pad(Math.floor(at / 60))}:${pad(at % 60)}`;
      const slot = fromLocalInput(value);
      // An hour skipped by a clock change comes back as a different time.
      if (slot <= current || slot > current + WINDOW || toLocalInput(slot) !== value || reserved(slot)) unavailable++;
      else if (listed.includes(slot)) duplicate++;
      else if (listed.some(other => Math.abs(other - slot) < HOUR)) overlap++;
      else added.push(value);
    }
  }
  const total = values.filter(Boolean).length + added.length;
  if (total > MAX_SLOTS) {
    return { field: 'to', error: `That would make ${total} times. You can offer up to ${MAX_SLOTS}, so choose a shorter range.` };
  }
  const skipped = [duplicate && `${duplicate} already listed`, overlap && `${overlap} overlapping a listed time`,
    unavailable && `${unavailable} in the past or not available`].filter(Boolean);
  return { added, skipped: skipped.length ? ` Skipped ${skipped.join(', ')}.` : '' };
}

function emptyDraft() {
  return { game: '', language: '', specialty: '', bio: '', achievement: '', evidence: '', solo: '', team: '', slots: [''] };
}

// Preferences writes may still be in flight when the screen closes or a submission succeeds.
let draftWrite = Promise.resolve();

function readDraft(value) {
  if (!value || value.length > MAX_DRAFT) return null;
  const data = JSON.parse(value);
  const draft = emptyDraft();
  for (const field of [...TEXT_FIELDS, 'solo', 'team']) {
    const text = data?.[field];
    const max = LIMITS[field] ? LIMITS[field] * 2 : 6;
    if (typeof text !== 'string' || text.length > max) return null;
    draft[field] = text;
  }
  const slots = data.slots;
  if (!Array.isArray(slots) || !slots.length || slots.length > MAX_SLOTS ||
      slots.some(s => typeof s !== 'string' || (s && !LOCAL_PATTERN.test(s)))) return null;
  draft.slots = slots;
  // The published times these edits started from. Absent if times weren't edited.
  if (typeof data.base === 'string' && data.base.length <= MAX_SLOTS * 12) draft.base = data.base;
  if (typeof data.textBase==='string' && data.textBase.length<=8192) draft.textBase=data.textBase;
  if (Array.isArray(data.moves) && data.moves.length<=MAX_SLOTS &&
      data.moves.every(pair=>Array.isArray(pair) && pair.length===2 &&
        pair.every(value=>typeof value==='string' && LOCAL_PATTERN.test(value)))) draft.moves=data.moves;
  return draft;
}

// Paid pending requests hold their time, but it must stay listed to be accepted.
// Pass keepPaid for the times a seller edits and saves.
function openTimes(application, requests, keepPaid = false) {
  const current = now();
  const slots = Array.isArray(application?.slots) ? application.slots : [];
  return slots.filter(slot => Number.isInteger(slot) && slot > current &&
    !reservedTime(requests,slot,keepPaid)).sort((a, b) => a - b);
}

function reservedTime(requests,slot,keepPaid=false) {
  return requests.some(r => (r.status==='accepted' || (r.status==='pending' && !(keepPaid && r.paid_request && r.slot===slot))) &&
    Number.isInteger(r.slot) && Math.abs(r.slot-slot)<HOUR);
}

function draftFrom(application, listed) {
  const draft = emptyDraft();
  if (!application) return draft;
  for (const field of TEXT_FIELDS) draft[field] = typeof application[field] === 'string' ? application[field] : '';
  draft.solo = Number.isInteger(application.solo) ? String(application.solo) : '';
  draft.team = Number.isInteger(application.team) ? String(application.team) : '';
  if (listed.length) draft.slots = listed.map(toLocalInput);
  return draft;
}

function parsePrice(text, label) {
  const value = text.trim();
  if (!/^\d{1,6}$/.test(value)) return { error: `${label}: enter a whole number of rupees, or 0 if you don't offer it.` };
  const price = Number(value);
  if (price > MAX_PRICE) return { error: `${label} can be at most ${rupees.format(MAX_PRICE)} per hour.` };
  return { price };
}

const LABELS = {
  game: 'Game', language: 'Language', specialty: 'Specialty', bio: 'About you',
  achievement: 'Best achievement', evidence: 'Proof for reviewers',
};

// Returns sorted UNIX seconds, with an error in plain language if they can't be offered.
function checkTimes(values, required = false) {
  const filled = values.filter((value) => value.trim());
  const slots = filled.map(fromLocalInput);
  const current = now();
  let error;
  if (required && !filled.length) error = 'Add at least one time you can coach.';
  else if (filled.length > MAX_SLOTS) error = `You can offer up to ${MAX_SLOTS} times.`;
  else if (slots.some((slot) => slot === null)) error = 'One of the times is not a real date and time.';
  else if (slots.some((slot) => slot <= current)) error = 'All times must be in the future.';
  else if (slots.some((slot) => slot > current + WINDOW)) error = 'All times must be within the next 90 days.';
  else {
    slots.sort((a, b) => a - b);
    const clash = slots.find((slot, index) => index > 0 && slot - slots[index - 1] < HOUR);
    if (clash) {
      error = 'Sessions last an hour, so leave at least one hour between start times.';
      if (slots.length > FLAT_SLOTS) error += ` Check ${formatSlot(clash)}.`;
    }
  }
  return { slots, error };
}

// Returns { input } ready for api('apply'), or { errors } in plain language.
function check(draft,modern) {
  const errors = [];
  const input = {};
  for (const field of TEXT_FIELDS) {
    if (modern && field==='evidence') continue;
    const text = draft[field].trim();
    if (!text) errors.push(`${LABELS[field]} is missing.`);
    else if (length(text) > LIMITS[field]) errors.push(`${LABELS[field]} must be ${LIMITS[field]} characters or fewer.`);
    input[field] = text;
  }

  if (!modern) {
    const solo = parsePrice(draft.solo, 'Solo price');
    const team = parsePrice(draft.team, 'Team price');
    if (solo.error) errors.push(solo.error);
    if (team.error) errors.push(team.error);
    if (!solo.error && !team.error && solo.price === 0 && team.price === 0) {
      errors.push('Set a price for solo or team sessions, or both.');
    }
    input.solo = solo.price;
    input.team = team.price;
  }

  const { slots, error } = checkTimes(draft.slots, !modern);
  if (error) errors.push(error);
  input.slots = slots;
  return errors.length ? { errors } : { input };
}

function statusBlock(application, user, open, editAvailability) {
  const block = el('div', { class: 'status-card' });
  if (application) {
    const status = String(application.status);
    block.append(
      el('p', { class: 'status-line' },
        el('span', { text: 'Application' }),
        el('strong', { class: `chip ${STATUS[status] ? status : ''}`, text: STATUS[status] ?? status })),
    );
    if (status === 'approved') {
      if (open.length) {
        block.append(el('h3', { text: 'Current open times (local)' }),
          el('ul', { class: 'open-times' }, ...open.map(slot => el('li', { text: formatSlot(slot) }))));
      } else {
        block.append(el('p', { text: 'No open times. Add availability to appear in the directory again.' }));
      }
      if (editAvailability) block.append(button('Edit availability', editAvailability));
    }
    block.append(el('p', { text: STATUS_NOTE[status] ?? 'Your application has been received.' }));
  } else {
    block.append(el('p', { text: 'Tell players what you coach. Aegis reviews every application before it appears in the coach directory.' }));
  }
  if (user?.verified) block.append(el('p', { class: 'small', text: 'Your account is Aegis Verified.' }));
  block.append(el('p', { class: 'small', text: VERIFIED_NOTE }));
  return block;
}

function errorList(errors) {
  const box = el('div', { class: 'errors', role: 'alert', tabindex: '-1' });
  if (errors.length === 1) box.append(el('p', { text: errors[0] }));
  else box.append(el('p', { text: 'Please fix these before continuing:' }), el('ul', {}, ...errors.map((text) => el('li', { text }))));
  return box;
}

const NO_PAID_BOOKINGS = 'Players can’t pay for your offers for now. Get help from Account → Help & policies.';
// Staff set every status after the first request, so anything unknown is still being set up.
export function payoutState(kyc) {
  if (!kyc) return { title: 'Payouts not set up', text: 'Request payouts so players can pay for your offers. Aegis staff will review your request.' };
  return {
    active: { title: 'Payouts active', text: 'Your share goes to the bank account you verified with Razorpay. Aegis never sees your bank details.' },
    rejected: { title: 'Payouts rejected', text: NO_PAID_BOOKINGS },
    suspended: { title: 'Payouts suspended', text: NO_PAID_BOOKINGS },
  }[kyc] || { title: 'Waiting for setup', text: 'Aegis staff will send you Razorpay’s verification link. Never share bank details in chat.' };
}

export function mountApplication(root, { api, user, openDirectory, openRequests, openChat, openHistory, request, nav }) {
  const key = 'aegis.coach.' + user.username.toLowerCase();
  const draftNote = el('p', { class: 'small', role: 'status' });
  const timesNote = el('p', { role: 'status' });
  timesNote.id='coach-times-note';
  const pendingNote = el('p', { class: 'times-pending', id: 'coach-times-pending' });
  const bulkNote = el('p', { role: 'status', id: 'coach-bulk-note' });
  // The range being filled in, and the day shown when there are many times.
  const bulk = { from: '', to: '', first: '', last: '' };
  let slotDay;
  let fromProfile=false;
  let profileNotice='';
  // A cached client can still be talking to a pre-offer server.
  let data,modern,games=[];
  let activeTab=request?.booking?'Requests':request==='availability'?'Availability':'Overview';
  let leaveView,requestFilter=request?.filter || 'all',limitsSaved=false,payoutsRequested=false;
  let returningBooking=request?.booking;
  // Private proof stays in memory. It must never join the draft saved on this device.
  let unsentProof,proofSubmitted=false;
  let application = null;
  let requests = [];
  let open = [];
  let draft = emptyDraft();
  let edited = false;
  let errors = [];
  let timer;
  let queued;
  let busy = false;
  let closed = false;

  const directoryButton = () => button('Browse coaches', () => openDirectory(), 'text-link');
  const requestsButton = () => button('Booking requests', () => openRequests(), 'text-link');

  function writeDraft(value) {
    // Keep only the latest snapshot while an earlier native write finishes.
    const waiting = queued !== undefined;
    queued = value;
    if (waiting) return draftWrite;
    draftWrite = draftWrite.then(async () => {
      const snapshot = queued;
      queued = undefined;
      try {
        if (snapshot === null) await coachDrafts.remove(key);
        else await coachDrafts.set(key, snapshot);
        draftNote.textContent = snapshot === null ? '' : 'Draft saved on this device.';
        draftNote.hidden=activeTab==='Availability' && direct();
      } catch {
        draftNote.hidden=false;
        draftNote.textContent = snapshot === null ? 'Could not clear the draft on this device.' : 'Could not save this draft. Keep this screen open.';
      }
    });
    return draftWrite;
  }

  function flush() {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    writeDraft(JSON.stringify(draft));
  }

  function changed() {
    if (modern) draft.textBase ??= profileText(application);
    edited=true;
    clearTimeout(timer);
    timer = setTimeout(flush, 300);
  }

  // Approved sellers save times on their own, without publishing profile edits.
  const direct = () => modern && application?.status === 'approved';
  const publishedTimes = () => (application.slots ?? []).join();
  const listedTimes = () => openTimes(application, requests, true);

  function timesChanged() {
    if (direct()) draft.base ??= publishedTimes();
    timesNote.textContent = bulkNote.textContent = '';
    showPending();
    changed();
  }

  function showPending() {
    if (direct()) return;
    const count = draft.slots.filter(Boolean).length;
    pendingNote.textContent = count ? `${countTimes(count)} in your draft. Players see them after you publish your profile.` : '';
    pendingNote.hidden = !pendingNote.textContent;
  }

  // Show the published times again. Unpublished profile text stays a draft.
  function resetTimes() {
    clearTimeout(timer);
    timer = null;
    const current = draftFrom(application, listedTimes());
    draft.slots = current.slots;
    delete draft.base;
    delete draft.moves;
    edited = TEXT_FIELDS.some(name => name !== 'evidence' && draft[name] !== current[name]);
    return writeDraft(edited ? JSON.stringify(draft) : null);
  }

  // Keep edits only while the times they started from are still the published ones.
  function syncTimes() {
    if (!direct()) return;
    open = openTimes(application, requests);
    if (draft.base === publishedTimes()) {
      // A booking can arrive while the draft is on another page or device.
      const kept=draft.slots.filter(Boolean).filter(value=>{
        const slot=fromLocalInput(value);
        return slot>now() && !reservedTime(requests,slot,true);
      });
      if (kept.length!==draft.slots.filter(Boolean).length) {
        draft.slots=kept.length?kept:[''];
        timesNote.textContent='Past or newly reserved times were left out of your draft.';
        changed();
      }
      return;
    }
    if (draft.base === undefined) draft.slots = draftFrom(application, listedTimes()).slots;
    else {
      resetTimes();
      timesNote.textContent = 'Your published times changed somewhere else, so your unsaved time edits were replaced.';
    }
  }

  async function saveTimes(form) {
    if (busy) return;
    const submit = form.querySelector('#coach-save-times');
    const times = form.querySelector('.av-fields');
    const fail = text => {
      const box = errorList([text]);
      form.prepend(box);
      box.focus();
    };
    errors = [];
    form.querySelector('.errors')?.remove();
    timesNote.textContent = bulkNote.textContent = '';
    syncTimes();
    const { slots, error } = checkTimes(draft.slots);
    if (error) return fail(error);
    busy = submit.disabled = times.disabled = true;
    submit.textContent = 'Saving…';
    try {
      const saved = await api('availability_save', { username:user.username, slots, profileRevision:data.profileRevision });
      if (saved.profileRevision) data.profileRevision=saved.profileRevision;
      application = { ...application, slots: saved.slots };
      open = openTimes(application, requests);
      await resetTimes();
    } catch (failure) {
      submit.disabled = times.disabled = false;
      submit.textContent = 'Save availability';
      if (!closed && failure?.status===409) {
        await load();
        if (!closed) timesNote.textContent ||= message(failure);
      } else if (!closed) fail(message(failure));
      return;
    } finally { busy = false; }
    if (closed) return;
    showForm('#coach-save-times');
    timesNote.textContent = 'Availability saved.' +
      (open.length ? '' : ' You have no open times.') +
      (open.length < application.slots.length ? ' Times that overlap a booking stay hidden.' : '') +
      (edited ? ' Your profile edits are still an unpublished draft.' : '');
  }

  function background() {
    if (document.hidden) flush();
  }

  function resetForm() {
    const listed = listedTimes();
    draft = draftFrom(application, listed);
    draftNote.hidden=activeTab==='Availability' && direct();
    draftNote.textContent = 'Edits, including your proof, are saved on this device until you send them for review.';
    if (modern) draftNote.textContent=direct()?'Edits are kept on this device until you save or publish them.':'Edits are saved on this device until you publish.';
    if (application?.slots?.length > listed.length) {
      draftNote.textContent += ' Past and reserved times were left out.';
    }
  }

  // Accept server data only while this page's owner is still signed in.
  function receive(mine) {
    const owner=mine.profileOwner ?? mine.application?.tag;
    if (owner && owner!==user.username) {
      unsentProof=undefined;
      throw new Error('The signed-in account changed. Reopen Account to continue.');
    }
    data=mine;
    modern=!!mine.fees;
    application = mine.application ?? null;
    user.pro=application?.pro_status==='approved';
    // A staff-hidden profile may be restored during this visit. Keep failed
    // edits in memory for the same owner, but drop them once proof is on file.
    if (!application || ['pending','approved'].includes(application.pro_status)) unsentProof=undefined;
    if (typeof mine.accountVerified==='boolean') user.verified=mine.accountVerified;
    requests = Array.isArray(mine.requests) ? mine.requests : [];
    open = openTimes(application, requests);
  }

  function loadFailed(error) {
    leaveView?.();
    leaveView=null;
    shell(root, heading(coachTitle(user.pro)),
      el('p', { class: 'error', role: 'alert', text: message(error) }),
      button('Try again', load),button('Account',()=>nav.profile(),'text-link'));
  }

  async function load() {
    leaveView?.();
    leaveView=null;
    shell(root, heading(coachTitle(user.pro)), el('p', { class:'ds-skeleton', role: 'status', text: 'Loading your dashboard…' }));
    try {
      const mine = await api('mine',activeTab==='Overview'?{dashboard:true}:{});
      if (closed) return;
      receive(mine);
      if (modern && mine.offers?.length && !games.length) {
        try { games=(await api('games')).games; } catch { /* Keep the profile editable offline. */ }
        if (closed) return;
      }
    } catch (error) {
      if (!closed) loadFailed(error);
      return;
    }
    // Changing dashboard sections may refresh metrics. In-memory edits
    // still belong to this account even if device storage was unavailable.
    if (edited) {
      syncProfile();
      return showForm();
    }
    resetForm();
    try {
      await draftWrite;
      const saved = readDraft(await coachDrafts.get(key));
      if (saved) {
        draft = saved;
        edited=true;
        syncProfile();
        draftNote.hidden=false;
        draftNote.textContent = 'Draft restored from this device. Check your times before sending.';
      }
    } catch {
      draftNote.hidden=false;
      draftNote.textContent = 'Could not load a draft from this device.';
    }
    if (!closed) showForm();
  }

  // A schedule-only draft must never replace newer public text. For a real
  // text conflict, keep both versions until the coach chooses one.
  function syncProfile() {
    if (!modern) return;
    const live=profileText(application);
    if (profileText(draft)===draft.textBase || profileText(draft)===live) {
      for (const name of PUBLIC_FIELDS) draft[name]=application?.[name]??'';
      draft.textBase=live;
    } else if (draft.textBase===undefined) {
      draft.textBase=application?'unknown':live;
    }
  }

  function field(name, hint, multiline = false) {
    const max = LIMITS[name];
    const control = el(multiline ? 'textarea' : 'input', {
      id: `coach-${name}`, name, maxlength: String(max), required: true, rows: multiline ? '4' : undefined,
      autocomplete: 'off', 'aria-describedby': `coach-${name}-hint`,
    });
    control.value = draft[name];
    const count = el('span', { class: 'count', 'aria-hidden': 'true' });
    const update = () => { count.textContent = `${length(control.value)}/${max}`; };
    control.addEventListener('input', () => { draft[name] = control.value; update(); changed(); });
    update();
    return el('label', {}, el('span', { class: 'label-row' }, el('span', { text: LABELS[name] }), count),
      control, el('small', { id: `coach-${name}-hint`, text: hint }));
  }

  function price(name, label) {
    const control = el('input', {
      id: `coach-${name}`, name, inputmode: 'numeric', pattern: '[0-9]*', maxlength: '6', autocomplete: 'off',
      'aria-describedby': 'coach-price-hint', placeholder: '0',
    });
    control.value = draft[name];
    control.addEventListener('input', () => { draft[name] = control.value; changed(); });
    return el('label', {}, el('span', { text: label }), control);
  }

  // Fills hourly times over several days. They stay in the draft until the seller saves.
  function bulkTimes(incomplete) {
    const current = now();
    const controls = {};
    const add = button('Add times', () => {
      const plan = incomplete() ? { error: 'Finish or remove the incomplete date and time first.' } :
        planTimes(bulk,draft.slots,slot=>direct() && reservedTime(requests,slot,true));
      if (plan.error || !plan.added.length) {
        bulkNote.className = plan.error ? 'error' : 'small';
        bulkNote.textContent = plan.error ?? 'No times added.' + plan.skipped;
        controls[plan.field]?.focus();
        return;
      }
      draft.slots = [...draft.slots.filter(Boolean), ...plan.added].sort();
      slotDay = plan.added[0].slice(0, 10);
      bulk.open = true;
      timesChanged();
      showForm(direct()?'#coach-add-slot':'#coach-bulk-add');
      bulkNote.className = 'small';
      bulkNote.textContent = `Added ${countTimes(plan.added.length)}.${plan.skipped} ` +
        (direct() ? 'Not saved yet.' : 'Not published yet.');
    });
    add.id = 'coach-bulk-add';
    const fields = el('div', { class: 'bulk-fields' });
    for (const [name, text, type] of [['from', 'First day', 'date'], ['to', 'Last day', 'date'],
      ['first', 'First start', 'time'], ['last', 'Last start', 'time']]) {
      const control = controls[name] = el('input', { type, id: `coach-bulk-${name}`,
        min: type === 'date' ? toLocalInput(current).slice(0, 10) : null,
        max: type === 'date' ? toLocalInput(current + WINDOW).slice(0, 10) : null });
      control.value = bulk[name];
      control.addEventListener('input', () => { bulk[name] = control.value; bulkNote.textContent = ''; });
      // Enter adds the times instead of saving the whole form.
      control.addEventListener('keydown', event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        add.click();
      });
      fields.append(el('label', {}, el('span', { text }), control));
    }
    const box = el('details', { class: 'bulk-times', id: 'coach-bulk', open: bulk.open ?? !draft.slots.some(Boolean) },
      el('summary', { text: 'Add hourly times over several days' }),
      el('small', { text: 'Adds a start every hour, from the first start to the last, on each day you choose.' }),
      fields, add, bulkNote);
    box.addEventListener('toggle', () => { bulk.open = box.open; });
    return box;
  }

  function slotList(availability) {
    const list = el('ol', { class: 'slots' });
    const current = now();
    const controls = [];
    const incomplete = () => controls.some(control => control.validity?.badInput);
    const dayOf = value => value.slice(0, 10);
    const grouped = draft.slots.length > FLAT_SLOTS;
    let days;
    if (grouped) {
      const counts = new Map();
      for (const day of draft.slots.map(dayOf).sort()) counts.set(day, (counts.get(day) ?? 0) + 1);
      if (!counts.has(slotDay)) slotDay = dayOf(draft.slots[0]);
      const picker = el('select', { id: 'coach-slot-day' }, ...[...counts].map(([day, count]) => el('option', {
        value: day, text: (day ? dayFormat.format(new Date(fromLocalInput(`${day}T12:00`) * 1000)) : 'No date yet') + ` · ${countTimes(count)}`,
      })));
      picker.value = slotDay;
      picker.addEventListener('change', () => {
        if (incomplete()) {
          picker.value = slotDay;
          timesNote.textContent = 'Finish or remove the incomplete date and time first.';
          return;
        }
        timesNote.textContent = '';
        slotDay = picker.value;
        set.replaceWith(slotList(availability));
        root.querySelector('#coach-slot-day')?.focus();
      });
      const removeDay = button('Remove this day', () => {
        draft.slots = draft.slots.filter(value => dayOf(value) !== slotDay);
        if (!draft.slots.length) draft.slots.push('');
        timesChanged();
        showForm('#coach-add-slot');
      });
      removeDay.id = 'coach-remove-day';
      days = el('div', { class: 'slot-days' }, el('label', {}, el('span', { text: 'Show times for' }), picker), removeDay);
    }
    draft.slots.forEach((value, index) => {
      if (grouped && dayOf(value) !== slotDay) return;
      const control = el('input', {
        type: 'datetime-local', id: `coach-slot-${index}`, 'aria-label': `Time ${index + 1}`,
        min: toLocalInput(current + 60), max: toLocalInput(current + WINDOW),
      });
      control.value = value;
      controls.push(control);
      control.addEventListener('input', () => { draft.slots[index] = control.value; timesChanged(); });
      const remove = button('Remove', () => {
        draft.slots.splice(index, 1);
        if (!draft.slots.length) draft.slots.push('');
        timesChanged();
        showForm('#coach-add-slot');
      }, 'remove');
      remove.setAttribute('aria-label', `Remove time ${index + 1}`);
      list.append(el('li', {}, control, remove));
    });
    const add = button('Add a time', () => {
      draft.slots.push('');
      slotDay = '';
      timesChanged();
      showForm(`#coach-slot-${draft.slots.length - 1}`);
    }, 'outline');
    add.id = 'coach-add-slot';
    add.disabled = draft.slots.length >= MAX_SLOTS;
    const clear = availability && draft.slots.some(Boolean) && button('Clear all times', () => {
      draft.slots = [''];
      timesChanged();
      showForm('#coach-slot-0');
      timesNote.textContent = 'Times cleared from your draft.';
    }, 'outline');
    const set = el('fieldset', { class: 'slot-set' },
      el('legend', { text: 'When you can coach' }),
      el('small', { text: `One-hour sessions in your local time${zoneNote()}. Players see them in theirs. Offer up to ${MAX_SLOTS} times in the next 90 days.` }),
      availability && bulkTimes(incomplete), days, list, add, clear);
    return set;
  }

  // Approved coaches edit a shared, local schedule. Only the final Save publishes it.
  function availabilityPage(focusSelector) {
    const current=now();
    const min=toLocalInput(current).slice(0,10),max=toLocalInput(current+WINDOW).slice(0,10);
    const values=draft.slots.filter(Boolean).sort();
    const published=new Set(listedTimes().map(toLocalInput));
    // Remember which starts moved so one edit counts once, including after a reload.
    const moves=new Map(draft.moves);
    for (const [value,original] of moves) {
      if (!values.includes(value) || values.includes(original) || published.has(value) || !published.has(original)) moves.delete(value);
    }
    draft.moves=[...moves];
    if (!slotDay || slotDay<min || slotDay>max) slotDay=values[0]?.slice(0,10) || min;
    const day=slotDay;
    const starts=values.filter(value=>value.startsWith(day+'T'));
    const selectedDate=new Date(day+'T12:00');
    const week=availabilityWeek({day,min,max,select(value,page){
      if (busy || editing) return;
      slotDay=value;
      const arrow=page?'[aria-label="'+page+'"]:enabled, ':'';
      showForm(arrow+'[data-day="'+value+'"]');
    }});
    const save=el('button',{type:'submit',id:'coach-save-times',class:'av-save',text:'Save availability'});
    const add=button('Add times',()=>editTime(null,add),'av-add');
    add.id='coach-add-slot';
    add.prepend(icon('plus'));
    add.disabled=values.length>=MAX_SLOTS;
    const editor=el('div',{class:'av-editor',hidden:true});
    const list=el('div',{class:'av-list','aria-label':'Start times for '+dayFormat.format(selectedDate)});
    const manage=el('details',{class:'av-manage'},el('summary',{text:'Manage times'}));
    let editing=false;

    function update(next,focus='#coach-add-slot') {
      if (busy) return;
      draft.slots=next.length?next.sort():[''];
      timesChanged();
      showForm(focus);
    }

    function editTime(previous,trigger) {
      if (busy || editing) return;
      editing=true;
      // Keep the date and draft stable until this edit is applied or cancelled.
      week.inert=list.inert=manage.inert=save.disabled=add.disabled=true;
      const input=el('input',{type:'datetime-local',id:'av-start',min:toLocalInput(current+60),max:toLocalInput(current+WINDOW)});
      const error=el('p',{role:'alert'});
      const nextHour=Math.max(day===min?new Date(current*1000).getHours()+1:9,
        starts.length?Number(starts.at(-1).slice(11,13))+1:0);
      input.value=previous || day+'T'+pad(nextHour<24?nextHour:9)+':00';
      const cancel=button('Cancel',()=>{
        editing=false;
        week.inert=list.inert=manage.inert=save.disabled=false;
        add.disabled=values.length>=MAX_SLOTS;
        editor.hidden=true;
        editor.replaceChildren();
        bulkNote.textContent='';
        trigger.focus();
      });
      const apply=button(previous?'Update time':'Add time',()=>{
        const value=input.value;
        const slot=fromLocalInput(value);
        const next=values.filter(time=>time!==previous && fromLocalInput(time)>now());
        const issue=!value || input.validity.badInput || slot===null || toLocalInput(slot)!==value ?
          'Choose a complete, valid date and time.' :
          reservedTime(requests,slot,true) ? 'This time overlaps a reserved session.' :
          checkTimes([...next,value]).error;
        if (issue) {
          error.textContent=issue;
          input.focus();
          return;
        }
        slotDay=value.slice(0,10);
        if (previous) {
          const original=moves.get(previous) || previous;
          moves.delete(previous);
          moves.set(value,original);
          draft.moves=[...moves];
        }
        update([...next,value],'#av-edit-'+value.slice(11,16).replace(':',''));
      },'primary');
      apply.id='av-apply';
      input.addEventListener('keydown',event=>{
        if (event.key==='Enter') {event.preventDefault();apply.click();}
        if (event.key==='Escape') {event.preventDefault();cancel.click();}
      });
      const single=el('div',{class:'av-single'},el('label',{text:'Start time'},input),error,apply);
      editor.replaceChildren(el('h4',{text:previous?'Edit time':'Add times'}),single);
      if (!previous) {
        Object.assign(bulk,{from:day,to:day,first:'',last:'',open:false});
        bulkNote.textContent='';
        const range=bulkTimes(()=>false);
        range.addEventListener('toggle',()=>{single.hidden=range.open;});
        editor.append(range);
      }
      editor.append(el('div',{class:'av-actions'},cancel));
      editor.hidden=false;
      input.focus();
    }

    for (const value of starts) {
      const slot=fromLocalInput(value);
      const label=timeFormat.format(new Date(slot*1000)).toUpperCase();
      const edit=button('Edit',()=>editTime(value,edit),'av-edit');
      edit.prepend(icon('edit'));
      edit.id='av-edit-'+value.slice(11,16).replace(':','');
      edit.setAttribute('aria-label','Edit '+label);
      const remove=button('',()=>update(values.filter(time=>time!==value)),'av-remove');
      remove.setAttribute('aria-label','Remove '+label);
      remove.append(icon('trash'));
      const badge=reservedTime(requests,slot)?'Reserved':moves.has(value)?'Edited':!published.has(value)?'New':'';
      list.append(el('div',{class:'av-row'},
        el('time',{datetime:value,text:label}),badge && el('span',{class:'av-new',text:badge}),edit,remove));
    }
    if (!starts.length) list.append(el('p',{class:'av-empty',text:'No start times for this day.'}));

    const added=values.filter(time=>!published.has(time)).length;
    const removed=published.size-(values.length-added);
    const changes=added+removed-moves.size;
    if (!changes && draft.base!==undefined) resetTimes();
    const pending=changes && el('div',{class:'av-pending',id:'coach-times-pending',role:'status'},
      icon('info'),changes===1?'1 unsaved change':changes+' unsaved changes');
    const alerts=el('div',{class:'av-alerts'},draftNote,timesNote,bulkNote);
    if (errors.length) alerts.prepend(errorList(errors));
    if (requests.length>=200) alerts.append(el('p',{text:'Only the latest 200 requests are shown. Other times may be reserved.'}));
    const reserved=published.size-open.length;
    if (reserved>0) alerts.append(el('p',{text:'Reserved while a paid request is pending: '+countTimes(reserved)+'. Nobody else can book reserved times.'}));
    if (requests.some(r=>r.incoming && r.paid_request && r.status==='pending' && r.slot>current)) {
      alerts.append(el('p',{text:"Keep a requested time listed until you respond. If you remove it, you can't accept that request."}));
    }
    if (add.disabled) alerts.append(el('p',{text:'All 900 times are listed. Remove a time to add another.'}));
    manage.append(el('p',{text:values.length+' of '+MAX_SLOTS+' times listed for the next 90 days. Booking limits still apply.'}),
      el('p',{text:'Changes go live when you save. Confirmed bookings and profile details stay the same.'}));
    const actions=el('div',{class:'av-actions'});
    function confirmClear(all) {
      const cancel=button('Cancel',()=>{actions.replaceChildren(...options);options[0].focus();});
      const confirm=button(all?'Confirm clear':'Confirm removal',()=>update(all?[]:values.filter(time=>!starts.includes(time))));
      actions.replaceChildren(el('p',{text:all?'Clear the entire schedule?':'Remove all starts on '+dayFormat.format(selectedDate)+'?'}),cancel,confirm);
      cancel.focus();
    }
    const options=[];
    if (starts.length) {
      const removeDay=button('Remove this day',()=>confirmClear(false));
      removeDay.id='coach-remove-day';
      options.push(removeDay);
    }
    if (values.length) options.push(button('Clear all times',()=>confirmClear(true)));
    actions.append(...options);
    if (options.length) manage.append(actions);
    const fields=el('fieldset',{class:'av-fields'},week,
      el('div',{class:'av-tools'},el('h3',{text:'Start times'}),add),editor,list,pending,save,manage);
    const form=el('form',{class:'av-form',novalidate:true},alerts,fields);
    form.addEventListener('submit',event=>{
      event.preventDefault();
      if (!editing) saveTimes(form);
    });
    return mountAvailability(root,{nav,back:()=>switchTab(fromProfile?'Profile':'Overview'),
      backLabel:fromProfile?'Back':'Dashboard',focusSelector,
      summary:'1-hour sessions · '+zoneName(selectedDate),content:form});
  }

  function tabs() {
    const bar=el('div',{class:'seller-tabs',role:'group','aria-label':coachTitle(user.pro)});
    const names=['Overview','Requests','Offers','Availability','Profile','Verification'];
    if (data.payments) names.splice(2,0,'Earnings');
    for (const name of names) {
      const tab=button(name==='Requests'?'Booking requests':name,()=>switchTab(name),'ds-chip');
      tab.setAttribute('aria-pressed',String(name===activeTab));
      bar.append(tab);
    }
    return bar;
  }

  function switchTab(name,filter='all') {
    if (busy) return;
    flush();
    fromProfile=name==='Availability' && activeTab==='Profile';
    activeTab=name;
    requestFilter=filter;
    errors=[];
    slotDay=undefined;
    timesNote.textContent=bulkNote.textContent='';
    // Recheck the owner and any staff decision before displaying private proof.
    if (name==='Overview' || name==='Verification' || (name==='Availability' && direct())) load();
    else showForm();
  }

  function earnings() {
    const totals=el('dl',{class:'earnings-totals'});
    const history=el('ul',{class:'earnings-list'});
    const status=el('p',{role:'status',class:'ds-muted'});
    const error=el('p',{role:'alert'});
    const more=button('Load more',()=>loadPage(true));
    more.hidden=true;
    const panel=el('div',{class:'coach-tools earnings-page'},testNotice(data.payments),
      application?.status==='approved' && data.kyc!=='active' && payoutCard(),
      el('section',{'aria-label':'Totals'},el('h3',{text:'Last 90 days'}),totals),
      el('section',{'aria-label':'Payout history'},el('h3',{text:'Payout history'}),
        el('p',{class:'ds-muted',text:'Open a receipt to see the full payment and any refunds.'}),
        history,status,error,more));
    let before;

    function earning(item) {
      const state={released:'paid',reversed:'returned',report:'frozen',dispute:'frozen'}[item.status] || 'held';
      const player=item.player==='deleted user'?item.player:'@'+item.player;
      const row=el('li',{class:'earning',tabindex:'-1'},
        el('div',{class:'request-top'},el('strong',{text:item.title}),
          el('strong',{class:'earning-share',text:'Your share '+money(item.share/100)})),
        el('p',{class:'ds-muted',text:player+' · '+indiaDate(item.at)}),
        el('p',{class:'earning-state '+state,text:payoutText(item)}));
      if (item.number && item.paymentId) {
        row.append(button('Receipt '+item.number,()=>viewReceipt(row,api,item.paymentId,{mode:data.payments})));
      }
      return row;
    }

    // The cursor moves only after a page arrives, so trying again never skips or repeats a payout.
    async function loadPage(moveFocus=false) {
      more.disabled=true;
      error.textContent='';
      status.textContent='Loading payouts…';
      try {
        const page=await api('earnings',{before});
        if (closed) return;
        if (page.totals) {
          totals.replaceChildren(...[['held','On hold'],['paid','Paid out'],['returned','Returned to players']].map(([key,name])=>
            el('div',{},el('dt',{text:name}),el('dd',{text:money(page.totals.recent[key]/100)}),
              el('dd',{class:'lifetime',text:'All time '+money(page.totals.all[key]/100)}))));
        }
        const rows=page.items.map(earning);
        history.append(...rows);
        before=page.next;
        more.hidden=!before;
        more.textContent='Load more';
        status.textContent=history.childElementCount?'':'No payouts yet. Paid bookings appear here.';
        if (moveFocus && [more,document.body,null].includes(document.activeElement)) rows[0]?.focus();
      } catch (failure) {
        status.textContent='';
        error.textContent=message(failure);
        more.textContent='Try again';
        more.hidden=false;
      } finally {more.disabled=false;}
    }
    loadPage();
    return panel;
  }

  function payoutCard(notice=false) {
    const {title,text}=payoutState(data.kyc);
    const error=el('p',{role:'alert'});
    const card=el('section',{class:'ds-card ds-stack payout-card'},el('h3',{text:'Get paid'}),
      notice && testNotice(data.payments),
      payoutsRequested && el('p',{role:'status',text:'Payout request sent.'}),
      el('strong',{text:title}),el('p',{text}));
    payoutsRequested=false;
    if (!data.kyc) {
      const request=button('Request payouts',async()=>{
        request.disabled=true;
        error.textContent='';
        await save('payout_request',{},error);
        // A saved request has already redrawn this page.
        request.disabled=false;
        refocus(request);
      },'primary');
      card.append(request);
    }
    card.append(error);
    return card;
  }

  function bookingSettings() {
    const form=el('form',{class:'ds-card ds-stack booking-settings','aria-label':'Booking settings'},
      el('h3',{text:'Booking settings'}));
    if (data.payments) {
      const mode=el('fieldset',{},el('legend',{text:'Booking mode'}));
      for (const [value,title,help] of [
        ['instant','Instant','Players book and pay straight away'],
        ['approve_first','Approve first','The first verified payment reserves the time. You have up to 24 hours to accept before the request expires.'],
      ]) {
        const radio=el('input',{type:'radio',name:'booking_mode',value,checked:value===application.booking_mode});
        mode.append(el('label',{},radio,el('span',{text:title},el('small',{text:help}))));
      }
      form.append(mode);
    }
    form.append(el('small',{text:'Days and weeks follow India time. Weeks start on Monday. Leave a limit blank for no limit.'}));
    const limits=el('div',{class:'booking-limits'});
    for (const [name,title,max] of [['max_per_day','Sessions per day',20],['max_per_week','Sessions per week',50],
      ['max_active_orders','Active bookings without a time',50]]) {
      limits.append(el('label',{text:title},el('input',{type:'number',name,min:'1',max:String(max),
        inputmode:'numeric',value:application[name]??'',placeholder:'No limit'})));
    }
    const error=el('p',{role:'alert'});
    form.append(limits,error,el('button',{type:'submit',class:'primary',text:'Save'}));
    form.onsubmit=event=>{
      event.preventDefault();
      const input={};
      for (const [key,value] of new FormData(form)) {
        input[key]=key==='booking_mode'?value:value?Number(value):null;
      }
      save('booking_settings',input,error);
    };
    return form;
  }

  function verification() {
    const submitted=proofSubmitted;
    proofSubmitted=false;
    return mountVerification(root,{nav,back:()=>switchTab('Overview'),
      verified:!!user.verified,profile:application,proof:unsentProof ?? application?.proof ?? '',submitted,
      onInput:value=>{unsentProof=value;},onSubmit:submitProof,onProfile:()=>switchTab('Profile')});
  }

  // The page shows a thrown message beside the proof and keeps the typed text.
  async function submitProof(value) {
    if (busy || closed) throw new Error('Please wait a moment, then try again.');
    const proof=value.trim();
    unsentProof=value;
    busy=true;
    try {
      await api('pro_apply',{username:user.username,proof});
      unsentProof=undefined;
      if (closed) return;
      application={...application,pro_status:'pending',proof:''};
      data.application=application;
      proofSubmitted=true;
      showForm();
    } catch (error) {
      // 401 also means another account signed in, so its owner must not see this proof.
      if (!closed && [401,409].includes(error?.status)) await refreshVerification();
      throw new Error(message(error));
    } finally {busy=false;}
  }

  // The account, profile or application may have changed on another device.
  async function refreshVerification() {
    const {status,pro_status}=application ?? {};
    try {
      const mine=await api('mine');
      if (closed) return;
      receive(mine);
    } catch (error) {
      if (!closed) loadFailed(error);
      return;
    }
    if (edited) syncProfile();
    else resetForm();
    // Leave an unchanged form in place so it can show the error.
    if (application?.status!==status || application?.pro_status!==pro_status) showForm();
  }

  function profileRequired() {
    return el('div',{class:'ds-stack'},el('p',{text:'You need an approved coach profile first.'}),
      button('Go to profile',()=>switchTab('Profile')));
  }

  async function save(action,input,error) {
    if (busy) return;
    busy=true;
    try {
      await api(action,input);
      limitsSaved=action==='booking_settings';
      payoutsRequested=action==='payout_request';
      if (!closed) await load();
    } catch(e) {
      error.textContent=message(e);
      error.scrollIntoView({block:'nearest'});
    } finally {busy=false;}
  }

  const offerLimit=12;
  const offerSelector=id=>'#'+CSS.escape('offer-'+id);
  const activeCount=()=>data.offers.filter(f=>f.active).length;

  function offerInfo(f) {
    const count=unit=>f.units+' '+unit+(f.units===1?'':'s');
    const game=gameName(f.game,games);
    if (f.kind==='gameplay_review') {
      return [game,count('review'),'Within '+f.turnaround_days+(f.turnaround_days===1?' day':' days')].join(' · ');
    }
    const amount=f.kind==='match_pack'?f.units+(f.units===1?' match':' matches'):
      f.kind==='session' && f.units===1?'1 hour':count('session');
    return [game,displayLabel(f.format),amount].join(' · ');
  }

  // Keep loaded pages and form values until the server confirms a mutation.
  async function changeOffer(action,input,error) {
    if (busy || closed) return;
    busy=true;
    error.textContent='';
    const controls=root.querySelectorAll('.manage-offers .ac-wrap :is(button,input,select,textarea):enabled');
    for (const control of controls) control.disabled=true;
    try {
      const saved=await api(action,input);
      if (closed) return;
      const index=data.offers.findIndex(f=>f.id===saved.id);
      let note;
      if (action==='offer_delete') {
        if (index>=0) data.offers.splice(index,1);
        note='Offer deleted.';
      } else {
        const offer={...data.offers[index],...input,id:saved.id,active:saved.active};
        if (offer.kind!=='gameplay_review') delete offer.turnaround_days;
        if (index<0) data.offers.push(offer);
        else data.offers[index]=offer;
        note=action==='offer_pause'?(saved.active?'Offer resumed.':'Offer paused.'):
          index<0 && saved.active?'Offer published.':'Offer saved.';
      }
      showForm(action==='offer_delete'?'.mo-add':offerSelector(saved.id),note);
    } catch(e) {
      if (!closed) {
        error.textContent=message(e);
        error.scrollIntoView({block:'nearest'});
      }
    } finally {
      busy=false;
      for (const control of controls) control.disabled=false;
    }
  }

  function manager(focusSelector,note) {
    const page={nav,back:()=>switchTab('Overview'),focusSelector};
    if (!direct()) return mountManageOffers(root,{...page,content:profileRequired()});
    const active=activeCount(),paused=data.offers.length-active;
    const full=active>=offerLimit;
    const partial=data.afterOffer;
    const summary=active+(partial && !full?'+':'')+' of '+offerLimit+' active · '+paused+(partial?'+':'')+' paused';
    const add=button('Add offer',()=>editor(),'primary mo-add');
    add.prepend(icon('plus'));
    const rows=el('div',{class:'mo-rows'});
    const list=el('div',{class:'mo-list'},
      el('div',{class:'mo-toolbar'},
        !data.payments && el('span',{class:'mo-beta'},icon('info'),'Free during beta'),add),
      el('p',{class:'mo-note',role:'status',text:[note,full && 'Pause one offer to activate another.',
        partial && 'Counts marked + cover loaded offers only.'].filter(Boolean).join(' ')}),
      rows);
    if (!data.offers.length) list.append(el('p',{class:'mo-empty',text:'No offers yet. Add an offer so players can book with you.'}));

    let closeOptions;
    // Active first, then paused. Keep the database cursor independent of display order.
    const ordered=[...data.offers].sort((a,b)=>Number(b.active)-Number(a.active));
    for (const f of ordered) {
      const locked=f.kind==='match_pack' && application.pro_status!=='approved';
      const error=el('p',{role:'alert'});
      const edit=button('Edit',()=>editor(f),'mo-edit');
      edit.prepend(icon('edit'));
      edit.disabled=locked;
      const toggle=button(f.active?'Pause':'Resume',()=>changeOffer('offer_pause',
        {id:f.id,active:!f.active},error),'mo-toggle');
      toggle.disabled=!f.active && (full || locked);
      const options=el('div',{class:'mo-options',id:'options-'+f.id,hidden:true});
      const more=button('',()=>{
        if (!options.hidden) return dismiss();
        closeOptions?.();
        closeOptions=dismiss;
        more.setAttribute('aria-expanded','true');
        options.hidden=false;
        options.replaceChildren(remove);
        remove.focus();
      },'mo-more');
      more.setAttribute('aria-label','More actions for '+f.title);
      more.setAttribute('aria-controls',options.id);
      more.setAttribute('aria-expanded','false');
      more.append(icon('more'));
      function dismiss() {
        options.hidden=true;
        more.setAttribute('aria-expanded','false');
        closeOptions=null;
        more.focus({preventScroll:true});
      }
      const remove=button('Delete',()=>{
        const keep=button('Keep offer',dismiss);
        options.replaceChildren(el('p',{text:'Delete “'+f.title+'”?'}),keep,
          button('Confirm delete',()=>changeOffer('offer_delete',{id:f.id},error),'remove'));
        keep.focus();
      },'remove');
      const row=el('article',{class:'mo-row',id:'offer-'+f.id,tabindex:'-1','aria-label':f.title},
        el('div',{class:'mo-heading'},el('h3',{text:f.title}),
          el('span',{class:'mo-state '+(f.active?'active':'paused'),text:f.active?'Active':'Paused'})),
        el('div',{class:'mo-meta',text:offerInfo(f)}),
        locked && el('p',{text:'Hidden until Pro approval.'}),
        data.payments && el('div',{class:'mo-price',text:money(f.price)+' · You receive '+money(f.price-fee(f.price,data.fees.seller))}),
        el('div',{class:'mo-actions'},edit,toggle,more),options,error);
      rows.append(row);
    }
    list.onkeydown=event=>{
      if (event.key==='Escape' && closeOptions && !busy) closeOptions();
    };
    if (partial) {
      const error=el('p',{role:'alert'});
      const more=button('More offers',async()=>{
        if (busy) return;
        // Keep Dashboard and the dock available. Discard late results on navigation.
        const controls=list.querySelectorAll('button:enabled');
        for (const control of controls) control.disabled=true;
        more.textContent='Loading offers…';
        error.textContent='';
        try {
          const next=await api('mine',{afterOffer:partial});
          if (closed || !list.isConnected) return;
          // A new offer added here can also appear on the next server page.
          const known=new Set(data.offers.map(f=>f.id));
          const fresh=next.offers.filter(f=>!known.has(f.id));
          data.offers.push(...fresh);
          data.afterOffer=next.afterOffer;
          showForm(fresh.length?offerSelector(fresh[0].id):null);
        } catch(e) {
          error.textContent=message(e);
          more.textContent='More offers';
        } finally {
          for (const control of controls) control.disabled=false;
        }
      });
      list.append(el('div',{class:'mo-pages'},more,error));
    }
    return mountManageOffers(root,{...page,summary,content:list});
  }

  async function editor(f={}) {
    if (busy || !direct()) return;
    flush();
    leaveView?.();
    const form=el('form',{class:'coach-form'});
    const error=el('p',{class:'error',role:'alert'});
    leaveView=mountManageOffers(root,{nav,title:f.id?'Edit offer':'New offer',
      summary:data.payments?'Offer details':'Free during beta',
      back:()=>{if (!busy) showForm(f.id?offerSelector(f.id):'.mo-add');},
      content:el('div',{class:'coach-tools mo-editor'},form,error)});
    function add(label,name,input) {
      input.name=name;
      if (f[name]!=null) input.value=f[name];
      form.append(el('label',{text:label},input));
      return input;
    }
    function select(label,name,options) {
      const input=el('select',{required:true});
      for (const [key,text] of options) input.append(new Option(text,key));
      return add(label,name,input);
    }
    function number(label,name,min,max,value) {
      return add(label,name,el('input',{type:'number',required:true,min,max,value}));
    }
    const kind=select('Offer kind','kind',Object.entries(kinds).filter(([k])=>k!=='match_pack'||application.pro_status==='approved'));
    add('Title','title',el('input',{required:true,minlength:'3',maxlength:'60'}));
    const game=select('Game','game',[['','Choose a game']]);
    select('Format','format',formats.map(x=>[x,displayLabel(x)]));
    number('Matches, sessions or reviews','units',1,20,1);
    const price=number('Whole offer price (₹)','price',50,50000,500);
    const receive=el('small',{class:data.payments?'earnings':'mo-price-note','aria-live':'polite'});
    form.append(receive);
    price.oninput=()=>{
      const amount=price.valueAsNumber;
      receive.textContent=!price.validity.valid?'Enter ₹50 to ₹50,000':
        data.payments?'You receive '+money(amount-fee(amount,data.fees.seller))+' after '+data.fees.seller+'% commission':
        'This price is saved. Players book for free during beta.';
    };
    price.oninput();
    const days=number('Valid days from acceptance','valid_days',7,90,30);
    const turnaround=number('Days to deliver feedback','turnaround_days',1,14,3);
    let defaultDays=30;
    kind.onchange=()=>{
      turnaround.disabled=turnaround.parentElement.hidden=kind.value!=='gameplay_review';
      const next=kind.value==='monthly_plan'?42:30;
      if (days.valueAsNumber===defaultDays) days.value=next;
      defaultDays=next;
    };
    kind.onchange();
    if (f.valid_days) days.value=f.valid_days;
    const tags=el('fieldset',{class:'focus-picks'},el('legend',{text:'Focus (optional)'}));
    for (const tag of focuses) tags.append(el('label',{text:displayLabel(tag)},
      el('input',{type:'checkbox',name:'focus',value:tag,checked:f.focus?.includes(tag)})));
    const atLimit=!f.active && activeCount()>=offerLimit;
    const active=el('input',{type:'checkbox',checked:f.active??!atLimit,disabled:atLimit});
    form.append(tags);
    add('Description (optional)','description',el('textarea',{maxlength:'400',rows:'3'}));
    const submit=el('button',{type:'submit',class:'primary',text:'Save offer'});
    form.append(el('label',{class:'active-pick',text:'Active'},active));
    if (atLimit) form.append(el('small',{text:'Save as paused. Pause an active offer to make room.'}));
    form.append(submit);
    form.onsubmit=async event=>{
      event.preventDefault();
      if (submit.disabled) return;
      const values=new FormData(form);
      const input={...Object.fromEntries(values),id:f.id,active:active.checked,focus:values.getAll('focus')};
      input.title=input.title.trim();
      input.description=input.description.trim();
      for (const k of ['units','price','valid_days','turnaround_days']) if (k in input) input[k]=Number(input[k]);
      await changeOffer('offer',input,error);
    };
    async function loadGames() {
      game.disabled=submit.disabled=true;
      error.replaceChildren();
      try {
        if (!games.length) games=(await api('games')).games;
        if (closed || !form.isConnected) return;
        for (const g of games) game.append(new Option(g.name,g.slug));
        game.value=f.game||'';
        game.disabled=submit.disabled=false;
      } catch(e) {
        error.append(message(e),button('Try again',loadGames));
      }
    }
    await loadGames();
  }

  function profileForm(form,focusSelector,conflict,blocked) {
    const state=!application?'Draft':direct()?'Published':application.status==='rejected'?'Hidden':'Pending approval';
    const warning=text=>el('p',{class:'pe-warning',text});
    if (blocked) form.append(warning(application.status==='rejected'?
      'Staff have hidden this profile. Publishing is unavailable.'+APPEAL_PATH:'Publishing is unavailable while your profile is under review.'));
    if (profileNotice) form.append(warning(profileNotice));
    if (conflict) {
      const choose=keep=>{
        if (!keep) for (const name of PUBLIC_FIELDS) draft[name]=application?.[name]??'';
        draft.textBase=profileText(application);
        errors=[];
        profileNotice='';
        if (profileText(draft)===draft.textBase && draft.base===undefined && direct()) resetTimes();
        else changed();
        showForm('#coach-game');
      };
      form.append(el('div',{class:'pe-conflict'},
        warning('Your draft differs from the latest profile. Compare both versions before you continue.'),
        el('details',{},el('summary',{text:'Latest profile'}),
          el('dl',{class:'preview'},...PUBLIC_FIELDS.map(name=>row(LABELS[name],application?.[name]||'—')))),
        el('div',{class:'pe-actions'},button('Keep my edits',()=>choose(true)),button('Use latest text',()=>choose(false)))));
    }
    const schedule=button('Edit availability',()=>switchTab('Availability'),'pe-availability');
    schedule.prepend(icon('calendar'));
    schedule.append(icon('chevron-right'));
    const preview=el('button',{type:'submit',class:'primary pe-preview',text:'Preview profile',disabled:blocked||conflict});
    form.append(el('div',{class:'pe-pair'},field('game','The game you coach.'),field('language','The language you coach in.')),
      field('specialty','For example a role, map pool or skill you focus on.'),
      field('bio','How you coach and who you work best with.',true),
      field('achievement','Your strongest result, rank or team history.'),
      schedule,el('div',{class:'pe-note'},icon('info'),draftNote),timesNote);
    if (draft.base!==undefined) form.append(warning('Publishing will also update your availability. Review the times in preview.'));
    if (requests.length>=200) form.append(warning('Only the latest 200 requests are shown. Other times may be reserved.'));
    form.append(preview);
    return mountProfileEditor(root,{nav,back:()=>switchTab('Overview'),focusSelector,
      title:coachTitle(user.pro,'profile'),summary:el('span',{class:'pe-status'+(direct()?' published':''),text:state}),content:form});
  }

  function showForm(focusSelector = null,offerNote='') {
    leaveView?.();
    leaveView=null;
    if (modern && activeTab==='Offers') {
      leaveView=manager(focusSelector,offerNote);
      return;
    }
    if (modern && activeTab==='Overview') {
      const approved=application?.status==='approved';
      leaveView=mountCoachDashboard(root,{
        data,user,nav,go:switchTab,saved:limitsSaved,
        nextOpen:nextOpenLabel(data.nextOpen===undefined?open[0]:data.nextOpen),
        settings:approved?bookingSettings():null,payouts:data.payments && approved?payoutCard(true):null,
      });
      limitsSaved=false;
      return;
    }
    const availability=modern && activeTab==='Availability';
    function dashboard(...content) {
      const bar=tabs();
      shell(root,heading(coachTitle(user.pro),button('My bookings',()=>openRequests(),'text-link')),bar,...content);
      bar.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    if (modern && !availability && activeTab!=='Profile') {
      if (activeTab==='Requests') {
        leaveView=mountRequests(root,{api,user,openDirectory,openRequests,openChat,openHistory,nav,
          sellerOnly:true,requestFilter,selectedId:returningBooking,onDashboard:()=>switchTab('Overview')});
        returningBooking=undefined;
      } else if (activeTab==='Earnings' && data.payments) {
        leaveView=mountManageOffers(root,{nav,title:'Earnings',back:()=>switchTab('Overview'),
          summary:payoutState(data.kyc).title,content:earnings()});
      } else leaveView=verification();
      return;
    }
    syncTimes();
    showPending();
    if (availability && direct()) {
      leaveView=availabilityPage(focusSelector);
      return;
    }
    const profile=modern && !availability;
    const blocked=modern && !!application && !direct();
    const conflict=modern && draft.textBase!==undefined && draft.textBase!==profileText(application);
    const form = el('form', { class: profile?'pe-form':'coach-form', novalidate: true });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (busy) return;
      if (blocked || conflict) return switchTab('Profile');
      syncTimes();
      flush();
      const result = check(draft,modern);
      errors = result.errors ?? [];
      if (errors.length) {
        if (modern) {
          const needsTimeEdit=!errors.some(text=>Object.values(LABELS).some(label=>text.startsWith(label)));
          fromProfile=profile && needsTimeEdit;
          activeTab=needsTimeEdit?'Availability':'Profile';
        }
        showForm();
        root.querySelector('.errors')?.focus();
      } else {
        if (modern) {
          profileNotice='';
          result.input.username=user.username;
          result.input.profileRevision=data.profileRevision;
          // The schedule editor omits occupied starts. A text-only publish must
          // keep those starts on file so a future cancellation can free them.
          if (direct() && draft.base===undefined) {
            result.input.slots=(application.slots??[]).filter(slot=>slot>now());
          }
        }
        showPreview(result.input);
      }
    });
    if (errors.length) form.append(errorList(errors));
    draftNote.hidden=false;
    if (profile) {
      leaveView=profileForm(form,focusSelector,conflict,blocked);
      return;
    }
    form.append(draftNote);
    if (!availability) form.append(
      field('game', 'The game you coach.'),
      field('language', 'The language you coach in.'),
      field('specialty', 'For example a role, map pool or skill you focus on.'),
      field('bio', 'How you coach and who you work best with.', true),
      field('achievement', 'Your strongest result, rank or team history.'),
      field('evidence', 'Private. Only Aegis reviewers see this. Share links or details they can check.', true),
      el('fieldset', { class: 'prices' },
        el('legend', { text: 'Price per hour' }),
        el('div', { class: 'pair' }, price('solo', 'Solo (₹)'), price('team', 'Team (₹)')),
        el('small', { id: 'coach-price-hint', text: `Enter 0 for a session type you don't offer. Up to ${rupees.format(MAX_PRICE)}.` })),
    );
    form.append(slotList(availability));
    if (availability) form.append(pendingNote,button('Edit profile',()=>switchTab('Profile')),timesNote);
    form.append(el('button', { type: 'submit', class: 'primary',
      text: modern?'Preview profile':'Review application' }));
    const edit = () => root.querySelector('#coach-slot-0')?.focus();
    const status = modern ? el('div',{class:'status-card'},
      el('p',{text:application?.status==='rejected'?'Staff have hidden this profile.'+APPEAL_PATH:
        'Add times for live sessions. Leave them blank if you only review recordings.'})) : statusBlock(application, user, open, edit);
    if (application?.status === 'approved' && requests.length >= 200) {
      status.append(el('p', { class: 'small', text: 'Only the latest 200 requests are available here. Some times may already be reserved.' }));
    }
    if (modern) dashboard(status,form);
    else shell(root, heading(coachTitle(user.pro,'profile'), requestsButton()),status,form);
    if (focusSelector) root.querySelector(focusSelector)?.focus();
  }

  // One line per time, or per day when there are many.
  function timeLines(slots) {
    const mark=slot=>modern && reservedTime(requests,slot)?' (reserved)':'';
    if (slots.length <= FLAT_SLOTS) return slots.map(slot=>formatSlot(slot)+mark(slot));
    const days = new Map();
    for (const slot of slots) {
      const date = new Date(slot * 1000);
      const day = dayFormat.format(date);
      days.set(day, [...days.get(day) ?? [], timeFormat.format(date)+mark(slot)]);
    }
    return [...days].map(([day, starts]) => `${day}: ${starts.join(', ')}`);
  }

  function row(label, value, className) {
    return el('div', { class: className }, el('dt', { text: label }), el('dd', { text: value }));
  }

  function showPreview(input, error = '') {
    leaveView?.();
    leaveView=null;
    const edit=()=>{
      if (busy) return;
      errors=[];
      if (modern) activeTab='Profile';
      showForm();
    };
    const back = button('Edit',edit,'outline');
    const send = el('button', { type: 'button', class: 'primary', text: modern?'Publish profile':'Send for review' });
    send.addEventListener('click', async () => {
      if (busy) return;
      if (direct() && input.slots.some(slot=>slot<=now())) {
        profileNotice='A start time passed while you were reviewing. Check the updated schedule before publishing.';
        edit();
        return;
      }
      busy = true;
      back.disabled = true;
      send.disabled = true;
      send.textContent = 'Sending…';
      try {
        const result = await api('apply', input);
        application = { ...input, status: result?.status ?? 'pending' };
        open = openTimes(application, requests);
      } catch (failure) {
        busy = false;
        if (closed) return;
        if (modern && failure?.status===409) {
          profileNotice=message(failure);
          activeTab='Profile';
          await load();
        } else showPreview(input, message(failure));
        return;
      }
      edited=false;
      profileNotice='';
      await writeDraft(null);
      busy = false;
      errors = [];
      if (!closed) {
        if (modern) {activeTab='Offers';load();}
        else showDone();
      }
    });
    const details=el('dl',{class:'preview'},
      row('Game',input.game),row('Language',input.language),row('Specialty',input.specialty),
      row('About you',input.bio,'wide'),row('Best achievement',input.achievement,'wide'));
    if (!modern) details.append(row('Proof for reviewers (private)',input.evidence,'wide private'),
      row('Solo',formatPrice(input.solo)),row('Team',formatPrice(input.team)));
    const times=input.slots.length?el('ul',{},...timeLines(input.slots).map(text=>el('li',{text}))):'No times listed';
    details.append(el('div',{class:'wide'},el('dt',{text:'Times'}),el('dd',{},times)));
    const failure=error && el('p',{class:'error',role:'alert',text:error,tabindex:'-1'});
    const actions=el('div',{class:modern?'pe-actions':'actions'},back,send);
    if (modern) {
      const content=el('div',{class:'pe-review'},
        el('p',{class:'pe-intro',text:'Publishing updates your profile and the times below. Confirmed bookings stay the same.'}),
        draft.base!==undefined && el('p',{class:'pe-warning',text:'This includes your unsaved availability changes.'}),
        failure,details,actions);
      leaveView=mountProfileEditor(root,{nav,preview:true,back:edit,title:'Check your profile',
        summary:coachTitle(user.pro,'profile'),content,focusSelector:error?'[role=alert]':null});
    } else shell(root,heading('Check your application'),
      el('p',{text:'This is what Aegis reviewers will see. Players see everything except your proof.'}),
      failure,details,el('p',{class:'small',text:VERIFIED_NOTE}),
      application?.status==='approved' && el('p',{class:'review-warning',text:STATUS_NOTE.approved}),actions);
  }

  function showDone() {
    shell(root,
      heading('Sent for review'),
      statusBlock(application, user, open),
      draftNote.textContent ? draftNote : null,
      el('div', { class: 'actions' },
        button('Edit application', () => {
          resetForm();
          showForm();
        }),
        requestsButton(), directoryButton()),
    );
  }

  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', background);
  load();
  return () => {
    closed = true;
    leaveView?.();
    window.removeEventListener('pagehide', flush);
    document.removeEventListener('visibilitychange', background);
    flush();
  };
}

// What needs attention first: open bookings by soonest time, then finished ones, latest first.
export function sortBookings(list) {
  const open=r=>r.status==='pending' || r.status==='accepted';
  return [...list].sort((a,b)=>open(b)-open(a) || (open(a)
    ?(a.slot??Infinity)-(b.slot??Infinity) || a.created-b.created || 0
    :(b.slot??b.created??0)-(a.slot??a.created??0)));
}

// A booking that closed before anything was delivered has no progress to show.
const showProgress=r=>r.units_done>0 || !['cancelled','declined','expired'].includes(r.status);

const REQUEST_STATUS = { completed:'Completed',expired:'Expired', pending: 'Pending', accepted: 'Accepted', declined: 'Declined', cancelled: 'Cancelled' };

const TABS=['upcoming','pending','completed','cancelled'];
const cardSelector=id=>'#'+CSS.escape('coach-request-'+id);

// Delivered feedback can't be handed back. A paid review then goes to a report, not a cancellation.
export function feedbackLocked(r) {
  return r.status==='accepted' && r.offer_kind==='gameplay_review' && Boolean(r.paid && r.feedback);
}
export function feedbackNote(r) {
  return ['Your feedback was delivered, so you can’t cancel this review.',
    r.canReport && 'If something is wrong, use Report a problem.',
    r.units_total-r.units_done>1 && 'You can still cancel the remaining reviews.',
  ].filter(Boolean).join(' ');
}

// Match the server's response window. Only free requests expire at the slot.
function responseDeadline(r) {
  const limit=Number.isInteger(r.created)?r.created+DAY:Infinity;
  return r.paid_request?limit:Math.min(limit,r.slot??Infinity);
}

function requestedTime(r) {
  if (r.offer_kind==='gameplay_review') return 'Recording review';
  if (!Number.isInteger(r.slot)) return 'Time to be arranged';
  const date=new Date(r.slot*1000);
  return dayFormat.format(date)+' · '+timeFormat.format(date).toUpperCase()+' '+zoneName(date);
}

// Bookings a player made use My bookings. Dashboard requests only include incoming orders.
export function mountRequests(root, { api, user, openDirectory, openApplication, openRequests, openChat, openHistory, openDetail, onExplore, selectedId, sellerOnly=false, requestFilter='all', nav, onDashboard }) {
  let requests = [];
  const failures=new Map(),responding=new Set();

  const linked=selectedId?.id || selectedId;
  const booked=selectedId?.invoice;
  let celebrate=Boolean(booked || selectedId?.confirmation);
  let notices=[],unseen=0;
  let cursor=selectedId?.cursor,next,games=[];
  // Only carry a draft through this booking's history and reports, in memory.
  let completion=selectedId?.completion;
  // selected is the request open in the seller view. opened is the expanded card in My bookings.
  let selected=linked,opened,tab;
  let sellerView=sellerOnly,buys=false,sells=false;
  let version=0,closed=false;
  const pageTitle='My bookings';
  let leaveRequests,responseNote='',paymentMode;
  const countdowns=[];
  let tick;
  const home=sellerOnly?null:root.closest('#home');
  const previousTitle=document.title;

  function hideScreen() {
    if (sellerOnly) return;
    home?.classList.remove('bookings-open');
    document.title=previousTitle;
  }
  function leave() {
    closed=true;
    clearTimeout(tick);
    leaveRequests?.();
    hideScreen();
  }

  const inTab=key=>sortBookings(requests.filter(r=>r.incoming!==true && bookingTab(r)===key));
  // Keep the open card and follow it to its new tab.
  function chooseCard() {
    const current=requests.find(r=>r.id===opened && r.incoming!==true);
    if (current) {
      tab=bookingTab(current);
      return;
    }
    if (!requests.some(r=>r.incoming!==true)) {
      opened=undefined;
      return;
    }
    if (tab && opened===null) return; // The player closed the card.
    if (!tab || !inTab(tab).length) tab=TABS.find(key=>inTab(key).length) || 'upcoming';
    opened=inTab(tab)[0]?.id ?? null;
  }

  async function load(focusId,focusSelector=null) {
    if (closed) return;
    const active=selected || opened;
    const wasAccepted=requests.some(r=>r.id===active && r.status==='accepted');
    const turn=++version;
    const stale=()=>closed || turn!==version;
    const loading=el('p',{role:'status',class:'ds-skeleton',text:sellerView?'Loading requests…':'Loading bookings…'});
    if (sellerOnly) {
      clearTimeout(tick);
      countdowns.length=0;
      requestPage(loading);
    }
    else if (sellerView) shell(root,heading(pageTitle),loading);
    else showFrame(focusSelector,loading);
    try {
      const mine=await api('mine',cursor?{cursor}:{});
      let names=games,news={notices:[],unseen:0};
      if (!names.length && mine.requests?.some(r=>r.offer_kind)) {
        try { names=(await api('games')).games; } catch { /* Older games may no longer be listed. */ }
      }
      if (!sellerOnly && !cursor && mine.fees) {
        try { news=await api('notices'); } catch { /* Bookings work without notices. */ }
      }
      if (stale()) return;
      games=names;
      ({notices,unseen}=news);
      next=mine.next;
      paymentMode=mine.payments;
      user.pro=mine.application?.pro_status==='approved';
      requests = Array.isArray(mine?.requests) ? mine.requests : [];
      sells=Boolean(mine.application) || requests.some(r=>r.incoming===true);
    } catch (error) {
      if (stale()) return;
      const alert=el('p',{class:'error',role:'alert',text:message(error)});
      const retry=button('Try again',()=>load(focusId,focusSelector));
      if (sellerOnly) requestPage(el('div',{class:'br-notice'},alert,retry));
      else if (sellerView) shell(root,heading(pageTitle),alert,retry);
      else showFrame(focusSelector,alert,retry);
      return;
    }
    if (!sellerOnly) {
      if (selected && requests.some(r=>r.id===selected && r.incoming!==true)) {
        opened=focusId=selected;
        selected=null;
      }
      chooseCard();
    }
    // The second confirmation can come from this device or the other participant.
    const finished=wasAccepted && requests.find(r=>r.id===active && isBookingComplete(r));
    if (finished) return openCompletion(finished);
    render(focusId?cardSelector(focusId):focusSelector);
  }

  async function respond(request, status, controls) {
    if (closed || responding.has(request.id)) return;
    if (request.incoming && (responseDeadline(request)<=now() ||
        (status==='accepted' && Number.isInteger(request.slot) && request.slot<=now()))) {
      return load(request.id);
    }
    for (const control of controls) control.disabled = true;
    responding.add(request.id);
    failures.delete(request.id);
    try {
      await api('respond', { id: request.id, status });
    } catch (error) {
      responding.delete(request.id);
      if (closed) return;
      failures.set(request.id, message(error));
      // A refused cancellation often means the coach has just answered.
      if (request.paid_request || request.incoming !== true) return load(request.id);
      return render(cardSelector(request.id));
    }
    responding.delete(request.id);
    if (closed) return;
    if (sellerOnly) responseNote=(status==='accepted'?'Accepted':'Declined')+' the request from @'+request.player+'.';
    load(request.id);
  }

  function reviewForm(request,other,draft) {
    const stars=el('fieldset',{role:'radiogroup','aria-required':'true','aria-label':'Rate '+other},
      el('legend',{text:'Rate '+other}));
    const choices=starState(0).map(star=>{
      const radio=el('input',{type:'radio',name:'rating',value:String(star.value),'aria-label':star.label});
      const mark=el('span',{'aria-hidden':'true'},icon('star'));
      stars.append(el('label',{},radio,mark));
      return {radio,mark};
    });
    const comment=el('textarea',{name:'text',rows:'3',maxlength:'600'});
    const error=el('p',{role:'alert'});
    const save=el('button',{type:'submit',class:'primary',text:draft?'Submit review':'Save'});
    const privacy=request.incoming
      ? 'Other sellers see only the player’s average and review count. Your comment is shared with the player.'
      : 'Your tag, rating and comment will appear on the coach’s profile.';
    const deadline=formatSlot(request.reviewDeadline);
    const disclosure=request.incoming
      ? 'Reviews stay hidden until you both review or until '+deadline+'. '+privacy
      : 'Your tag, rating and comment appear on '+other+'’s profile once you both review or on '+deadline+'.';
    const form=el('form',{'aria-label':'Review '+other},
      !draft && el('h3',{text:'Leave a review'}),stars,
      draft?el('label',{},el('span',{},'Comment ',el('small',{text:'(optional)'})),comment):
        el('label',{text:'Comment (optional, up to 600 characters)'},comment),
      el('p',{class:'small',text:draft?disclosure:
        'Reviews stay hidden until you have both written one, or until '+deadline+'. '+privacy+' You can review once.'}),
      error,save);
    const count=el('output',{class:'delivery-count','aria-label':'Review length','aria-live':'off'});
    const refreshComment=()=>{
      count.textContent=length(comment.value)+' / 600';
      error.textContent='';
      if (draft) draft.text=comment.value;
    };
    comment.after(count);
    comment.oninput=refreshComment;
    const rating=()=>Number(form.elements.rating.value);
    stars.onchange=()=>{
      error.textContent='';
      starState(rating()).forEach((star,i)=>choices[i].mark.classList.toggle('filled',star.filled));
      if (draft) draft.rating=rating();
    };
    if (draft) {
      comment.value=draft.text || '';

      if (draft.rating) {
        form.elements.rating.value=String(draft.rating);
        stars.onchange();
      }
    }
    refreshComment();
    form.onsubmit=async event=>{
      event.preventDefault();
      if (save.disabled) return;
      if (!rating()) {
        choices[0].radio.focus();
        error.textContent='Choose a rating from 1 to 5 stars.';
        return;
      }
      if (length(comment.value)>600) {
        comment.focus();
        error.textContent='Enter up to 600 characters.';
        return;
      }
      const input={id:request.id,rating:rating(),text:comment.value.trim()};
      save.disabled=stars.disabled=comment.disabled=true;
      error.textContent='';
      try {
        await api('review',input);
        await load(request.id);
      } catch(e) {
        error.textContent=message(e);
        save.disabled=stars.disabled=comment.disabled=false;
        refocus(save);
      }
    };
    return form;
  }

  function reviews(row,r,other,draft) {
    if (!r.canReview && !r.myReview && !r.theirReview) {
      if (draft) row.append(el('p',{role:'status',text:r.reviewDeadline<=now()?
        'The 14-day review period has ended.':'Reviews are unavailable for this booking.'}));
      return;
    }
    const card=el('section',{class:'session-review ds-stack','aria-label':'Booking reviews'});
    if (r.offer_kind && (r.status!=='completed' || r.units_done!==r.units_total)) return;
    if (r.canReview && !r.myReview) card.append(reviewForm(r,other,draft));
    if (r.myReview && r.myReview.revealedAt==null) {
      card.append(el('p',{role:'status',text:reviewNotice(r.reviewDeadline)}));
    }
    for (const [name,review] of [['Your review',r.myReview],[other+'’s review',r.theirReview]]) {
      if (!review) continue;
      card.append(el('article',{class:'published-rating'},
        el('strong',{text:name+' · '+review.rating+' ★'}),
        review.text && el('p',{text:review.text})));
    }
    row.append(card);
  }

  function problemForm(r,reply=false) {
    const note=el('textarea',{rows:'3',maxlength:'1000'});
    const title=el('span');
    const error=el('p',{role:'alert'});
    const submit=el('button',{type:'submit',class:'primary',text:reply?'Add your side':'Send report'});
    const form=el('form',{class:'ds-stack problem-form','aria-label':reply?'Respond to booking problem':'Report a booking problem'});
    const subject=r.incoming?r.player:r.coach;
    form.append(el('header',{class:'delivery-head'},
      el('h3',{text:reply?'Respond to this report':'Report a problem'}),
      el('p',{text:[r.title || gameName(r.game,games),subject==='Deleted account'?subject:subject && '@'+subject,r.slot && formatSlot(r.slot)].filter(Boolean).join(' · ')})));
    const counter=el('output',{class:'delivery-count','aria-live':'off'});
    note.oninput=()=>{
      counter.textContent=length(note.value)+' / 500';
      error.textContent='';
    };
    note.oninput();
    const required=()=>reply || ['other','conditions_not_met'].includes(form.elements.reason.value);
    if (!reply) {
      const reasons=el('fieldset',{},el('legend',{text:'What happened?'}));
      for (const [value,text] of Object.entries(problems)) {
        reasons.append(el('label',{},el('input',{type:'radio',name:'reason',value}),
          el('span',{class:'ds-chip',text})));
      }
      reasons.onchange=()=>{error.textContent='';};
      form.append(reasons);
    }
    const update=()=>{
      note.setAttribute('aria-required',String(required()));
      title.textContent=(reply?'Your side':required()?'Note (required)':'Note (optional)')+' · Up to 500 characters';
    };
    form.append(el('label',{},title,note,counter),
      el('p',{class:'small',text:reply?'You can respond once. Staff will see your response and the reporter can export it.':
        'The other person will see the reason and note. Leave out personal and financial details.'}),error,submit);
    form.onchange=update;
    update();
    form.onsubmit=async event=>{
      event.preventDefault();
      if (submit.disabled) return;
      const text=note.value.trim();
      if (!reply && !form.elements.reason.value) {
        form.querySelector('input').focus();
        error.textContent='Choose a reason.';
        return;
      }
      if ((required() && !text) || length(note.value)>500) {
        note.focus();
        error.textContent=required()?'Enter 1 to 500 characters.':'Enter up to 500 characters.';
        return;
      }
      const reason=reply?null:form.elements.reason.value;
      const controls=[...form.elements].filter(item=>'disabled' in item);
      controls.forEach(item=>item.disabled=true);
      error.textContent='';
      try {
        if (reply) await api('problem_response',{id:r.problem.id,response:text});
        else await api('problem',{requestId:r.id,reason,note:text});
        await load(r.id);
      } catch(e) {
        error.textContent=message(e);
        controls.forEach(item=>item.disabled=false);
        refocus(submit);
      }
    };
    return form;
  }

  function problemControls(row,r,other,fullScreen=false) {
    const issue=r.problem;
    if (issue) {
      const banner=el('section',{class:'order-problem ds-stack'},
        el('h3',{text:'Under review'}),
        el('strong',{text:other+' reported a problem: '+problems[issue.reason]}),
        issue.note && el('p',{text:issue.note}));
      if (issue.response) banner.append(el('strong',{text:'Your side'}),el('p',{text:issue.response}));
      else if (!issue.respondedAt) banner.append(problemForm(r,true));
      row.append(banner);
    }
    if (r.reported) row.append(el('section',{class:'order-problem ds-stack'},
      el('p',{role:'status',text:'Reported. Staff will review it.'}),
      el('small',{text:'Find decisions in Account → Help & policies → Decisions and appeals.'})));
    if (r.canReport) {
      // Reuse one form so closing it keeps an unsent report.
      let form;
      const dismiss=()=>{
        if (form.querySelector('[type=submit]').disabled) return;
        form.remove();
        toggle.setAttribute('aria-expanded','false');
        toggle.focus();
      };
      const toggle=button('Report a problem',()=>{
        if (form?.isConnected) return dismiss();
        if (!form) {
          form=problemForm(r);
          form.append(button('Close report',dismiss,'ghost'));
          form.onkeydown=event=>{
            if (event.key!=='Escape') return;
            event.stopPropagation();
            dismiss();
          };
        }
        toggle.after(form);
        toggle.setAttribute('aria-expanded','true');
        (form.querySelector('input:checked') || form.querySelector('input')).focus();
      },'ghost');
      toggle.setAttribute('aria-expanded','false');
      if (fullScreen) actionRow(toggle,'flag');
      row.append(toggle);
    }
  }

  function order(row,r) {
    const seller=r.incoming, review=r.offer_kind==='gameplay_review';
    const error=el('p',{class:'error',role:'alert'});
    const body=el('section',{class:'order-body'+(r.status==='accepted'?' delivery':'')});
    const headline=(text,detail)=>body.append(el('header',{class:'delivery-head'},
      el('h3',{text}),detail && el('p',{text:detail})));
    const recordingLink=url=>el('a',{href:url,target:'_blank',rel:'noopener noreferrer',class:'recording-link'},
      icon('link'),el('span',{text:url}));
    const note=text=>body.append(el('p',{text}));
    body.oninput=()=>{error.textContent='';};
    const errorAbove=control=>{
      error.textContent='';
      if (control.previousElementSibling!==error) control.before(error);
    };
    let pending=false, canConfirm=false;
    const run=(label,op,extra=()=>({}),container=body)=>{
      const primary=['submit','deliver','confirm','done','accept','propose'].includes(op) && !(op==='propose' && canConfirm);
      const control=button(label,async()=>{
        if (pending) return;
        errorAbove(control);
        const input=extra();
        if (!input) return;
        pending=true;
        const active=document.activeElement;
        const controls=body.querySelectorAll('button,input,textarea');
        controls.forEach(item=>item.disabled=true);
        try {
          await api('unit',{id:r.id,revision:r.revision,op,...input});
          if (body.isConnected) await load(r.id);
        } catch(e) {
          pending=false;
          controls.forEach(item=>item.disabled=false);
          refocus(active);
          error.textContent=message(e);
          error.scrollIntoView({block:'nearest'});
        }
      },primary?'primary delivery-submit':'outline');
      container.append(control);
    };
    const segments=el('div',{class:'order-segments','aria-hidden':'true'});
    for (let i=0;i<r.units_total;i++) {
      const fill=el('i');
      fill.style.width=i<r.units_done?'100%':'0%';
      segments.append(el('span',{class:'ds-progress'},fill));
    }
    if (showProgress(r)) body.append(el('strong',{text:tracker(r)}),segments);
    if (r.status==='pending') note('Waiting for your response.');
    // My bookings already shows the player's next time on the card.
    if (r.status==='accepted' && !review && (seller || !r.slot)) {
      body.append(el('h3',{text:r.offer_kind==='match_pack'?'Next match':'Next session'}));
      if (r.slot) body.append(el('strong',{class:'ds-row'},icon('calendar'),formatSlot(r.slot)));
    }
    if (r.expires && ['pending','accepted'].includes(r.status)) note('Valid until '+formatSlot(r.expires));
    if (review && r.units_done && ![r.coach,r.player].includes('Deleted account')) {
      const history=button('Previous feedback',async()=>{
        history.disabled=true;
        errorAbove(history);
        try {
          const deliveries=await api('deliveries',{id:r.id});
          const list=el('section',{class:'delivery-history'});
          deliveries.forEach((d,i)=>list.append(el('article',{class:'feedback-copy'},
            el('h3',{text:'Review '+(i+1)}),recordingLink(d.recording),el('p',{text:d.feedback}))));
          if (!deliveries.length) list.append(el('p',{text:'No feedback available.'}));
          list.append(button('Hide feedback',()=>{list.replaceWith(history);history.focus();}));
          history.replaceWith(list);
          list.querySelector('a,button').focus();
        } catch(e) {error.textContent=message(e);}
        finally {history.disabled=false;}
      });
      body.append(history);
    }
    if (r.paid && review && r.feedback && ['cancelled','expired'].includes(r.status)) {
      body.append(el('div',{class:'feedback-copy'},el('h3',{text:'Coach feedback'}),el('p',{text:r.feedback})));
    }
    if (r.status==='accepted' && review) {
      if (!r.recording) {
        headline(seller?'Waiting for the recording':'Share your gameplay',
          'Feedback is due within '+r.turnaround_days+' '+(r.turnaround_days===1?'day':'days')+' of submission.');
        if (!seller) {
          const link=el('input',{type:'url',placeholder:'https://…',maxlength:'512','aria-label':'Recording link',autocomplete:'off'});
          body.append(el('label',{text:'Recording link'},link),
            el('p',{class:'delivery-hint',text:'Use YouTube, Twitch or a Google Drive file. Only booking participants can see this link here. Check access on the video host before sending.'}));
          run('Submit recording','submit',()=>{
            if (!link.value.trim() || !link.validity.valid || !/^https:\/\//i.test(link.value.trim())) {
              error.textContent='Enter an HTTPS recording link.';
              link.focus();
              return;
            }
            return {recording:link.value.trim()};
          });
        }
      } else {
        headline(r.feedback?'Coach feedback':seller?'Review the recording':'Recording submitted',
          r.feedback?(seller?'Delivered · Waiting for the player to confirm receipt.':'Read the feedback before confirming receipt.'):
            r.due<now()?'Delivery overdue.':'Feedback due '+formatSlot(r.due));
        body.append(recordingLink(r.recording));
        if (r.feedback) {
          body.append(el('div',{class:'feedback-copy'},el('p',{text:r.feedback})));
          if (!seller) run('Confirm receipt','confirm');
        } else if (r.due<now()) {
          if (!seller && !r.paid) run('Cancel overdue review','cancel');
        } else if (seller) {
          const feedback=el('textarea',{rows:'6',maxlength:'8000','aria-label':'Feedback',placeholder:'What went well? What should the player practise next?'});
          const counter=el('output',{class:'delivery-count','aria-live':'off'});
          feedback.oninput=()=>{counter.textContent=length(feedback.value)+' / 4,000';};
          feedback.oninput();
          body.append(el('label',{text:'Written feedback'},feedback,counter));
          run('Deliver feedback','deliver',()=>{
            if (!feedback.value.trim() || length(feedback.value)>4000) {
              error.textContent='Write 1 to 4,000 characters of feedback.';
              feedback.focus();
              return;
            }
            return {feedback:feedback.value.trim()};
          });
        }
      }
    } else if (r.status==='accepted') {
      const missed=canReplaceTime(r,now());
      if (!r.paid && r.slot>now()) note('Cancel at least 24 hours before the start to reschedule for free. Later cancellations are unavailable.');
      if (r.slot) {
        if (!r.paid && r.slot>=now()+86400) run('Cancel time','cancel');
        if (r.slot<=now()) {
          const match=r.offer_kind==='match_pack';
          headline((match?'Match ':'Session ')+(r.units_done+1)+' of '+r.units_total,
            'Both players must confirm before progress updates.');
          const status=el('div',{class:'delivery-status'});
          for (const [role,done] of [['Player',r.player_done],[match?'Pro':'Coach',r.seller_done]]) {
            status.append(el('span',{class:done?'confirmed':''},icon(done?'check':'clock'),
              role+' · '+(done?'Confirmed':'Waiting')));
          }
          body.append(status);
          if (seller?r.seller_done:r.player_done) note('Waiting for the other person to confirm.');
          else {
            canConfirm=true;
            run(match?'Match played':'Session done','done');
          }
        }
      }
      if (!r.slot || missed) {
        if (r.proposal>now()) {
          note((missed?'New time proposed · ':'Proposed · ')+formatSlot(r.proposal));
          if (missed) note('Accepting replaces the old time and clears confirmations for this slot only.');
          if (r.proposed_by_seller!==seller) run('Accept time','accept');
          run(r.proposed_by_seller===seller?'Withdraw proposal':'Decline time','dismiss');
        } else {
          if (missed) note('Missed it? Pick a new time. It changes only if the other person accepts.');
          const time=el('input',{type:'datetime-local',min:toLocalInput(now()+60),max:toLocalInput(r.expires-1)});
          body.append(el('label',{text:missed?'Replacement time (local)':'Next time (local)'},time));
          run(missed?'Propose new time':'Propose time','propose',()=>{
            if (!time.value || !time.reportValidity()) {
              error.textContent='Choose a future time within the booking period.';
              time.focus();
              return;
            }
            return {slot:fromLocalInput(time.value)};
          });
        }
      }
    }
    if (feedbackLocked(r)) {
      if (!seller) note(feedbackNote(r));
    }
    if (r.cancelQuote) {
      note(seller?'Cancelling counts as a strike. The player gets a full refund for an unused booking or a refund for undelivered units.':
        review?'Cancel before feedback is delivered for a refund minus the service fee. After partial delivery you get a refund for unused units.':
        'Cancel at least 24 hours before the start or before scheduling for a refund minus the service fee. Inside 24 hours you get 50% of the offer price. After partial delivery you get a refund for unused units.');
      const box=el('div',{class:'ds-stack'});
      const start=button('Cancel booking',()=>{
        const keep=button('Keep booking',()=>{box.replaceChildren(start);start.focus();});
        box.replaceChildren(el('p',{role:'status',text:cancelPrompt(r)}),keep);
        run('Confirm cancellation','cancel',()=>({cancelReason:r.cancelQuote.reason}),box);
        keep.focus();
      });
      box.append(start);
      body.append(box);
    }
    body.append(error);
    row.append(body);
  }

  function payments(row,r,detail,showDeadline=true) {
    const payment=paymentNote(r);
    if (payment) row.append(el('p',{class:'order-receipt',text:payment}));
    if (showDeadline && r.paid_request && r.status==='pending') row.append(el('small',{
      text:(r.incoming?'Respond by ':'Coach response due by ')+formatSlot(r.created+86400)}));
    if (showDeadline && !r.paid_request && r.status==='pending' && r.created) row.append(el('small',{
      text:'Request expires '+formatSlot(responseDeadline(r))}));
    if (r.invoice) row.append(el('p',{class:'order-receipt',
      text:'Paid '+money(r.paid/100)+' · Receipt '+r.invoice}));
    if (detail && r.invoice && r.paymentId) {
      row.append(button('View receipt',()=>viewReceipt(row,api,r.paymentId,{mode:paymentMode})));
    }
  }

  function conversation(r) {
    const context=sellerOnly?{filter:requestFilter,booking:{id:r.id,cursor}}:undefined;
    return {...r,returnDashboard:context,gameLabel:gameName(r.game,games) || displayLabel(r.kind)};
  }

  function actionRow(control,symbol) {
    control.classList.add('mc-action');
    control.prepend(icon(symbol));
    control.append(icon('chevron-right'));
    return control;
  }

  function openCompletion(r) {
    if (closed || !root.isConnected || !isBookingComplete(r)) return;
    completion={id:r.id};
    // The embedded seller dashboard needs the full bookings host for this screen.
    if (sellerOnly) return openRequests({id:r.id,cursor,completion});
    render();
  }

  function showCompletion(r) {
    const other=r.incoming?r.player:r.coach;
    const controls=el('div',{class:'mc-controls coach-tools'});
    reviews(controls,r,other,completion);
    if (!r.returnBy) {
      const history=button('Chat history',()=>openHistory({...conversation(r),
        returnBooking:{id:r.id,cursor,completion}}));
      controls.append(actionRow(history,'message'));
    }
    problemControls(controls,r,other,true);
    const view=createCompletion({request:r,games,controls,onBack(){
      completion=null;
      render(cardSelector(r.id));
    }});
    showScreen(view);
  }

  function conversationButton(row,r) {
    if (r.status==='accepted') {
      const chat=button('Open session chat',()=>openChat(conversation(r)));
      chat.prepend(icon('message'));
      row.append(chat);
    }
    if (['completed','expired','cancelled'].includes(r.status) && !r.returnBy) {
      row.append(button('Chat history',()=>openHistory(conversation(r))));
    }
  }

  function followUp(row,r,other,detail) {
    conversationButton(row,r);
    if (detail || !r.offer_kind) {
      if (isBookingComplete(r)) {
        const label=r.canReview?'Review '+bookingNoun(r).toLowerCase():
          r.myReview || r.theirReview?'View reviews':'View summary';
        row.append(button(label,()=>openCompletion(r),'primary'));
      } else if (!r.offer_kind || r.offer_kind==='gameplay_review') {
        reviews(row,r,other);
      }
      problemControls(row,r,other);
    } else if (r.problem && !r.problem.respondedAt) {
      row.append(el('small',{class:'ds-muted',text:'Problem reported · Open the booking to add your side.'}));
    }
  }

  function showFailure(row,r) {
    if (failures.has(r.id)) row.append(el('p',{class:'error',role:'alert',text:failures.get(r.id)}));
  }

  function cancelRequest(r) {
    const box=el('div',{class:'ds-stack',role:'group','aria-label':'Cancel request'});
    const start=button('Cancel request',()=>{
      const keep=button('Keep request',()=>{box.replaceChildren(start);start.focus();});
      const confirm=button('Confirm cancellation',()=>respond(r,'cancelled',[keep,confirm]));
      box.replaceChildren(el('p',{role:'status',text:'Cancel your request to '+r.coach+'?'}),keep,confirm);
      keep.focus();
    });
    box.append(start);
    return box;
  }

  // Controls for the expanded card in My bookings. The card itself shows the status, time and price.
  function details(r,container) {
    if (r.id===linked) {
      const text=r.status==='accepted'?booked && 'Booked. Receipt '+booked:r.status==='pending' && selectedId?.confirmation;
      if (text) container.append(el('p',{role:'status',text}));
    }
    payments(container,r,true);
    if (r.status!=='pending' && r.offer_kind) order(container,r);
    followUp(container,r,String(r.coach),true);
    if (r.status==='pending') container.append(cancelRequest(r));
    showFailure(container,r);
  }

  function responseActions(r,title) {
    const accept=button('Accept',null,'primary');
    const decline=button('Decline',null,'outline');
    const when=requestedTime(r);
    for (const [control,status] of [[accept,'accepted'],[decline,'declined']]) {
      control.disabled=responding.has(r.id);
      control.setAttribute('aria-label',control.textContent+' '+title+', '+when);
      control.addEventListener('click',()=>respond(r,status,[accept,decline]));
    }
    if (Number.isInteger(r.slot) && r.slot<=now()) accept.disabled=true;
    const deadline=responseDeadline(r);
    if (deadline<=now()) accept.disabled=decline.disabled=true;
    if (sellerOnly && Number.isFinite(deadline)) {
      const label=el('span');
      countdowns.push({label,deadline,accept,decline,slot:r.slot});
      return {buttons:[decline,accept],clock:el('time',{class:'br-time',
        datetime:new Date(deadline*1000).toISOString(),title:formatSlot(deadline)},icon('clock'),label)};
    }
    return {buttons:[decline,accept]};
  }

  // One timer for the visible page. Update text in place without replacing a focused control.
  function updateDeadlines() {
    const time=now();
    let delay=Infinity;
    for (const {label,deadline,slot,accept,decline} of countdowns) {
      const left=deadline-time;
      if (left<=0) {
        label.textContent='Response window closed. Refresh for the latest status.';
        accept.disabled=decline.disabled=true;
        continue;
      }
      if (Number.isInteger(slot)) {
        if (slot<=time) accept.disabled=true;
        else delay=Math.min(delay,slot-time);
      }
      const minutes=Math.floor(left/60);
      const duration=minutes<1?'under a minute':(minutes>=60?Math.floor(minutes/60)+'h ':'')+minutes%60+'m';
      label.textContent='Expires in '+duration;
      delay=Math.min(delay,left,left%60+1);
    }
    if (Number.isFinite(delay)) tick=setTimeout(updateDeadlines,delay*1000);
  }

  // Shared booking detail and the compact summary used in My bookings.
  function item(request,detail=false) {
    const kind = request.kind === 'team' ? 'Team' : request.kind === 'solo' ? 'Solo' : String(request.kind ?? 'Session');
    const other = String(request.player);
    const status = String(request.status);
    const past = Number.isInteger(request.slot) && request.slot <= now();
    const id = String(request.id);

    const title = `${request.title || kind+' session'} for ${other}`;
    const chipText = status === 'pending' && past ? 'Pending · time passed' : (REQUEST_STATUS[status] ?? status);
    const li = el('li', { class: 'request ds-card', id: `coach-request-${id}`, tabindex: '-1' },
      el('div', { class: 'request-top' },
        el('strong', { text: title }),
        el('span', { class: `ds-badge chip ${REQUEST_STATUS[status] ? status : ''}`, text: chipText })),
      el('p', {},
        el('time', { datetime: Number.isInteger(request.slot) ? new Date(request.slot * 1000).toISOString() : undefined, text: request.offer_kind==='gameplay_review'?'Recording review':formatSlot(request.slot) }),
        (!sellerOnly || paymentMode || request.paid_request || request.paid) &&
          el('span', { text: ' · '+money(request.price)+(request.paid?'':' · You receive '+money(request.price-request.seller_fee)) })),
    );

    payments(li,request,detail,!sellerOnly);
    li.append(el('small',{class:'ds-muted',text:request.playerReviewCount
      ? '★ '+request.playerRating+' ('+request.playerReviewCount+') as a player':'New player'}));
    if (request.playerVerified) {
      li.querySelector('strong').append(' ',el('span',{class:'verified ds-badge success'},icon('verified'),'Verified'));
    }
    if (request.offer_kind) {
      if (!detail) li.append(showProgress(request)?el('strong',{text:tracker(request)}):'',button('View booking',()=>{selected=id;render();enter(root,'forward');}));
      else {
        li.append(el('p',{text:[kinds[request.offer_kind],gameName(request.game,games),displayLabel(request.kind)].join(' · ')}));
        order(li,request);
      }
    }
    followUp(li,request,other,detail);
    if (status === 'pending') {
      const {buttons,clock}=responseActions(request,title);
      if (clock) li.append(clock);
      li.append(el('div',{class:'actions'},...buttons));
    }
    showFailure(li,request);
    return li;
  }

  function requestPage(content,summary='',focusSelector,detail=false) {
    leaveRequests?.();
    const back=detail?()=>{
      const id=selected;
      selected=null;
      render(cardSelector(id));
      enter(root,'back');
    }:onDashboard;
    leaveRequests=mountBookingRequests(root,{nav,back,detail,summary,content,focusSelector});
    updateDeadlines();
  }

  function bookingRow(r) {
    const name=r.player==='Deleted account'?r.player:'@'+r.player;
    const player=el('strong',{text:name});
    if (r.playerVerified) player.append(el('span',{role:'img','aria-label':'Verified'},icon('verified')));
    const count=r.playerReviewCount;
    const rating=count?el('span',{class:'br-rating'},icon('star'),r.playerRating+' · '+count+(count===1?' review':' reviews')):
      el('span',{class:'br-rating',text:'New player'});
    const offer=r.title || kinds[r.offer_kind] || displayLabel(r.kind)+' session';
    const title=[gameName(r.game,games),offer].filter(Boolean).join(' · ');
    const li=el('li',{class:'request br-row',id:'coach-request-'+r.id,tabindex:'-1'},
      el('div',{class:'br-player'},player,rating),
      el('div',{class:'br-offer',text:title}),
      el('div',{class:'br-time'},icon('calendar'),requestedTime(r)));
    if (requestFilter==='all') {
      li.append(el('strong',{class:'br-status '+r.status,text:REQUEST_STATUS[r.status] || r.status}));
    }
    if (r.offer_kind && showProgress(r) && (r.status!=='pending' || r.units_total>1)) {
      li.append(el('span',{class:'br-progress',text:tracker(r)}));
    }
    if (paymentMode || r.paid_request || r.paid) {
      li.append(el('span',{text:money(r.price)+(r.paid?'':' · You receive '+money(r.price-r.seller_fee))}));
      payments(li,r,false,false);
    }
    const view=button('View booking',()=>{
      selected=r.id;
      render();
      enter(root,'forward');
    },'text-link');
    view.append(icon('chevron-right'));
    const actions=el('div',{class:'br-actions'},view);
    if (r.status==='pending') {
      const {buttons,clock}=responseActions(r,offer+' for '+r.player);
      if (clock) li.append(clock);
      actions.append(...buttons);
    }
    // Details own review and report forms, including for older hourly requests.
    if (r.problem && !r.problem.respondedAt) li.append(el('small',{text:'Problem reported · Open the booking to add your side.'}));
    conversationButton(actions,r);
    li.append(actions);
    showFailure(li,r);
    return li;
  }

  function dashboardRequests(list,current,focusSelector) {
    clearTimeout(tick);
    countdowns.length=0;
    const refresh=button('',()=>{
      failures.clear();
      load(null,'.br-refresh');
    },'text-link');
    refresh.classList.add('br-refresh');
    refresh.setAttribute('aria-label','Refresh');
    refresh.append(icon('refresh'));
    const note=responseNote && el('p',{class:'br-notice',role:'status',text:responseNote});
    responseNote='';
    if (current) {
      const content=el('div',{class:'coach-tools br-details'},refresh,note,
        el('ul',{class:'requests'},item(current,true)));
      return requestPage(content,current.player==='Deleted account'?current.player:'@'+current.player,focusSelector,true);
    }
    const sorted=sortBookings(requestFilter==='all'?list:list.filter(r=>r.status===requestFilter));
    const filter=el('div',{class:'br-filters',role:'group','aria-label':'Filter requests'},
      ...[['all','All'],['pending','Pending'],['accepted','Active']].map(([key,label])=>{
        const control=button(label,()=>{
          requestFilter=key;
          render('[data-filter="'+key+'"]');
        },'text-link');
        control.setAttribute('aria-pressed',String(key===requestFilter));
        control.setAttribute('data-filter',key);
        return control;
      }),refresh);
    const count=status=>list.filter(r=>r.status===status).length;
    const summary=count('pending')+' pending · '+count('accepted')+' active'+(cursor || next?' on this page':'');
    const empty=requestFilter==='pending'?'pending requests':requestFilter==='accepted'?'active bookings':'booking requests';
    const pages=pageButtons();
    const group=el('div',{class:'request-group'},filter,note,
      sorted.length?el('ul',{class:'br-list'},...sorted.map(bookingRow)):
        el('p',{class:'br-notice',role:'status',text:'No '+empty+(cursor || next?' on this page.':'.')}),
      sorted.some(r=>r.status==='pending') && el('p',{class:'br-lock'},icon('lock'),'Session chat opens after acceptance.'),
      pages.length && el('div',{class:'br-pages'},...pages),
      user.username && alertNudge(api,user.username,'Get an alert when a player books you or sends a message.'));
    requestPage(group,summary,focusSelector);
  }

  function incomingGroup(list) {
    const sorted=sortBookings(list);
    return el('div', { class: 'request-group' },
      el('h3', { text: 'Booking requests' }),
      sorted.length ? el('ul', { class: 'requests' }, ...sorted.map(r=>item(r)))
        : el('p', { class: 'small', text:'No booking requests on this page.' }));
  }

  function noticeList() {
    if (sellerOnly || cursor || !notices.length) return null;
    const list=el('section',{class:'ds-card ds-stack','aria-label':'Notices'},el('h3',{text:'Notices'}));
    for (const n of notices) {
      const error=el('p',{role:'alert'});
      const view=button('View',async()=>{
        view.disabled=true;
        try {
          const detail=await api('detail',{coachId:n.coach});
          if (view.isConnected) openDetail(detail);
        } catch(e) {error.textContent=message(e);view.disabled=false;}
      },'ghost');
      list.append(el('div',{class:'request-top'},el('span',{text:'A slot opened with @'+n.tag}),view),error);
    }
    if (unseen) {
      unseen=0; // Opening and closing cards draws this list again. Send it once per load.
      api('notices_seen').then(data=>{
        root.dispatchEvent(new CustomEvent('notices-read',{bubbles:true,detail:data.unseen}));
      }).catch(()=>{}); // Retry when the player opens My bookings again.
    }
    return list;
  }

  function pageButtons() {
    const turn=to=>{
      cursor=to;
      opened=undefined; // Open the first card on the new page.
      load();
    };
    return [next && button('Older bookings',()=>turn(next)),
      cursor && button('Latest bookings',()=>turn(null))].filter(Boolean);
  }

  // Collapsed cards show only the booking, so point out reports that need an answer.
  function problemList() {
    const list=requests.filter(r=>r.incoming!==true && r.id!==opened && r.problem && !r.problem.respondedAt);
    if (!list.length) return null;
    return el('section',{class:'ds-card ds-stack','aria-label':'Reported problems'},...list.map(r=>
      el('div',{class:'request-top'},el('span',{text:r.coach+' reported a problem. Open the booking to add your side.'}),
        button('View booking',()=>{
          opened=r.id;
          tab=bookingTab(r);
          render(cardSelector(r.id));
        }))));
  }

  function extras() {
    const incoming=requests.filter(r=>r.incoming===true);
    const pages=pageButtons();
    const nodes=[problemList(),noticeList(),incoming.length && incomingGroup(incoming),
      pages.length && el('div',{class:'actions'},...pages),
      sells && button(coachTitle(user.pro),()=>openApplication(),'text-link')].filter(Boolean);
    // The shared booking and request styles are scoped to .coach-tools.
    return nodes.length?[el('div',{class:'coach-tools'},...nodes)]:[];
  }

  function createScreen(list,more) {
    return createMyBookings({
      requests:list,games,selected:opened??null,tab:tab||'upcoming',extras:more,details,
      onTab(key) {
        if (key===tab) return;
        tab=key;
        opened=inTab(key)[0]?.id ?? null;
        render(`.mb-tab[data-tab="${key}"]`);
      },
      onToggle(id) {
        opened=id===opened?null:id;
        render(cardSelector(id)+' .mb-toggle');
      },
      onRefresh() {
        failures.clear();
        load(null,'.mb-refresh');
      },
      onBack() {
        leave();
        if (onExplore) onExplore();
        else openDirectory();
      },
      onBrowse() {
        leave();
        openDirectory();
      },
    });
  }

  // Focus the control that was used, without moving it on the page. New screens start at the top.
  function showScreen({screen,title},focusSelector) {
    const find=()=>focusSelector?root.querySelector(focusSelector):null;
    const before=find()?.getBoundingClientRect().top;
    root.replaceChildren(screen);
    home?.classList.add('bookings-open');
    document.title='Aegis · '+title.textContent;
    const target=find() || title;
    target.focus({preventScroll:true});
    const top=target.getBoundingClientRect().top;
    if (target===title) window.scrollTo(0,0);
    else if (before!==undefined) window.scrollBy({top:top-before,behavior:'instant'});
    else if (top<0 || top>window.innerHeight/2) target.scrollIntoView({block:'start'});
  }

  // The same top bar and heading while bookings load or can't be loaded.
  function showFrame(focusSelector,...nodes) {
    const view=createScreen([],[]);
    const hero=view.screen.querySelector('.bk-hero');
    view.screen.querySelector('.mb-body').replaceChildren(hero,el('div',{class:'mb-extras'},
      el('div',{class:'coach-tools'},...nodes)));
    showScreen(view,focusSelector);
  }

  function render(focusSelector = null) {
    if (closed) return;
    const current=requests.find(r=>r.id===selected && (!sellerOnly || r.incoming===true));
    if (!current) selected=null;
    const incoming = requests.filter((request) => request.incoming === true);
    const outgoing = requests.filter((request) => request.incoming !== true);
    buys ||= outgoing.length>0;
    sellerView=sellerOnly || Boolean(current) || (!buys && incoming.length>0);
    if (completion) {
      const order=requests.find(r=>r.id===completion.id);
      if (order && isBookingComplete(order)) return showCompletion(order);
      completion=null;
    }
    if (!sellerView) {
      const view=createScreen(sortBookings(outgoing),extras());
      showScreen(view,focusSelector);
      if (celebrate && opened===linked) {
        celebrate=false;
        cheer(view.screen.querySelector('.bk-art img'));
        success();
      }
      return;
    }
    hideScreen();
    if (sellerOnly) return dashboardRequests(incoming,current,focusSelector);
    if (current) {
      shell(root,heading('Booking details',button('All bookings',()=>{selected=null;render();enter(root,'back');}),button('Refresh',()=>load())),
        el('ul',{class:'requests'},item(current,true)));
      return;
    }
    shell(root,
      heading(pageTitle,button('Refresh',()=>load()), button(coachTitle(user.pro), () => openApplication(), 'text-link')),
      user?.username ? el('p', { class: 'small', text: `Signed in as ${user.username}. Times are in your local time.` }) : null,
      noticeList(),
      incomingGroup(incoming),
      ...pageButtons(),
    );
    if (focusSelector) root.querySelector(focusSelector)?.focus();
  }

  load();
  return leave;
}
