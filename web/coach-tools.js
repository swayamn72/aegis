// Coach application form and session requests list for signed-in users.
// Server data is untrusted: everything is rendered with textContent, never HTML.
import {cancelPrompt,paymentNote,releaseText,problems,reviewNotice,starState,kinds,formats,focuses,summary,money,fee,tracker,label as displayLabel,gameName,icon,kindIcons,indiaDate,payoutText} from './offers.js';
import { coachDrafts } from './storage.js';
import { viewReceipt } from './receipt.js';
import { enter, cheer } from './motion.js';
import { success } from './haptics.js';
import { alertNudge } from './alerts.js';

const LIMITS = { game: 40, language: 40, specialty: 60, bio: 400, achievement: 160, evidence: 300 };
const TEXT_FIELDS = Object.keys(LIMITS);
const MAX_PRICE = 100000;
const MAX_SLOTS = 12;
const HOUR = 3600;
const WINDOW = 90 * 86400;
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

function length(text) {
  return [...text].length;
}

function now() {
  return Math.floor(Date.now() / 1000);
}

function formatSlot(seconds) {
  return Number.isInteger(seconds) ? slotFormat.format(new Date(seconds * 1000)) : 'Time not set';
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

function emptyDraft() {
  return { game: '', language: '', specialty: '', bio: '', achievement: '', evidence: '', solo: '', team: '', slots: [''] };
}

// Preferences writes may still be in flight when the screen closes or a submission succeeds.
let draftWrite = Promise.resolve();

function readDraft(value) {
  if (!value || value.length > 8192) return null;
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
  return draft;
}

function openTimes(application, requests) {
  const current = now();
  const slots = Array.isArray(application?.slots) ? application.slots : [];
  const held = requests.filter(r => (r.status === 'pending' && !r.paid_request) || r.status === 'accepted');
  return slots.filter(slot => Number.isInteger(slot) && slot > current &&
    !held.some(r => Math.abs(r.slot - slot) < HOUR)).sort((a, b) => a - b);
}

function draftFrom(application, open) {
  const draft = emptyDraft();
  if (!application) return draft;
  for (const field of TEXT_FIELDS) draft[field] = typeof application[field] === 'string' ? application[field] : '';
  draft.solo = Number.isInteger(application.solo) ? String(application.solo) : '';
  draft.team = Number.isInteger(application.team) ? String(application.team) : '';
  if (open.length) draft.slots = open.map(toLocalInput);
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

  const filled = draft.slots.filter((value) => value.trim());
  const slots = filled.map(fromLocalInput);
  const current = now();
  if (!modern && !filled.length) errors.push('Add at least one time you can coach.');
  else if (filled.length > MAX_SLOTS) errors.push(`You can offer up to ${MAX_SLOTS} times.`);
  else if (slots.some((slot) => slot === null)) errors.push('One of the times is not a real date and time.');
  else if (slots.some((slot) => slot <= current)) errors.push('All times must be in the future.');
  else if (slots.some((slot) => slot > current + WINDOW)) errors.push('All times must be within the next 90 days.');
  else {
    slots.sort((a, b) => a - b);
    if (slots.some((slot, index) => index > 0 && slot - slots[index - 1] < HOUR)) {
      errors.push('Sessions last an hour, so leave at least one hour between start times.');
    }
  }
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

export function mountApplication(root, { api, user, openDirectory, openRequests, openChat, openHistory }) {
  const key = 'aegis.coach.' + user.username.toLowerCase();
  const draftNote = el('p', { class: 'small', role: 'status' });
  // A cached client can still be talking to a pre-offer server.
  let data,modern,games=[];
  let activeTab='Overview',published=false;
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
  const requestsButton = () => button('Requests', () => openRequests(), 'text-link');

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
      } catch {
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
    edited=true;
    clearTimeout(timer);
    timer = setTimeout(flush, 300);
  }

  function background() {
    if (document.hidden) flush();
  }

  function resetForm() {
    draft = draftFrom(application, open);
    draftNote.textContent = 'Edits, including your proof, are saved on this device until you send them for review.';
    if (modern) draftNote.textContent='Edits are saved on this device until you publish.';
    if (application?.slots?.length > open.length) {
      draftNote.textContent += ' Past and reserved times were left out.';
    }
  }

  async function load() {
    shell(root, heading('Seller tools'), el('p', { class:'ds-skeleton', role: 'status', text: 'Loading your application…' }));
    try {
      const mine = await api('mine');
      if (closed) return;
      data=mine;
      modern=!!mine.fees;
      if (modern && mine.offers?.length && !games.length) {
        try { games=(await api('games')).games; } catch { /* Keep the profile editable offline. */ }
        if (closed) return;
      }
      application = mine?.application ?? null;
      requests = Array.isArray(mine?.requests) ? mine.requests : [];
      open = openTimes(application, requests);
    } catch (error) {
      if (closed) return;
      shell(root, heading('Seller profile'),
        el('p', { class: 'error', role: 'alert', text: message(error) }),
        button('Try again', load));
      return;
    }
    // Changing dashboard sections may refresh metrics. In-memory edits
    // still belong to this account even if device storage was unavailable.
    if (edited) return showForm();
    resetForm();
    try {
      await draftWrite;
      const saved = readDraft(await coachDrafts.get(key));
      if (saved) {
        draft = saved;
        edited=true;
        draftNote.textContent = 'Draft restored from this device. Check your times before sending.';
      }
    } catch {
      draftNote.textContent = 'Could not load a draft from this device.';
    }
    if (!closed) showForm();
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

  function slotList() {
    const list = el('ol', { class: 'slots' });
    const current = now();
    draft.slots.forEach((value, index) => {
      const control = el('input', {
        type: 'datetime-local', id: `coach-slot-${index}`, 'aria-label': `Time ${index + 1}`,
        min: toLocalInput(current + 60), max: toLocalInput(current + WINDOW),
      });
      control.value = value;
      control.addEventListener('input', () => { draft.slots[index] = control.value; changed(); });
      const remove = button('Remove', () => {
        draft.slots.splice(index, 1);
        if (!draft.slots.length) draft.slots.push('');
        changed();
        showForm('#coach-add-slot');
      }, 'remove');
      remove.setAttribute('aria-label', `Remove time ${index + 1}`);
      list.append(el('li', {}, control, remove));
    });
    const add = button('Add a time', () => {
      draft.slots.push('');
      changed();
      showForm(`#coach-slot-${draft.slots.length - 1}`);
    }, 'outline');
    add.id = 'coach-add-slot';
    add.disabled = draft.slots.length >= MAX_SLOTS;
    return el('fieldset', { class: 'slot-set' },
      el('legend', { text: 'When you can coach' }),
      el('small', { text: `Each session is one hour, shown in your local time. Offer up to ${MAX_SLOTS} times in the next 90 days.` }),
      list, add);
  }

  function tabs() {
    const bar=el('div',{class:'seller-tabs',role:'group','aria-label':'Seller tools'});
    const names=['Overview','Requests','Offers','Availability','Profile','Verification'];
    if (data.payments) names.splice(2,0,'Earnings');
    for (const name of names) {
      const tab=button(name,()=>switchTab(name),'ds-chip');
      tab.setAttribute('aria-pressed',String(name===activeTab));
      bar.append(tab);
    }
    return bar;
  }

  function switchTab(name) {
    if (busy) return;
    flush();
    activeTab=name;
    published=false;
    errors=[];
    if (name==='Overview') load();
    else showForm();
  }

  function earnings() {
    const totals=el('dl',{class:'seller-metrics earnings-totals'});
    const history=el('div',{class:'ds-stack'});
    const status=el('p',{role:'status',class:'ds-muted'});
    const more=button('Load more',loadPage);
    const panel=el('section',{class:'seller-overview'},el('h3',{text:'Earnings'}),totals,
      el('p',{class:'ds-muted',text:'Payouts go to the bank account you verified with Razorpay. Aegis never sees your bank details.'}),
      el('h3',{text:'Payout history'}),history,status,more);
    let before;
    async function loadPage() {
      more.disabled=true;
      status.textContent='Loading…';
      try {
        const page=await api('earnings',{before});
        if (page.totals) {
          for (const [key,name] of [['held','On hold'],['paid','Paid out'],['returned','Returned to players']]) {
            totals.append(el('div',{class:'ds-card'},el('dt',{text:name+' · Last 90 days'}),
              el('dd',{text:money(page.totals.recent[key]/100)}),
              el('dt',{text:'All time'}),el('dd',{class:'lifetime',text:money(page.totals.all[key]/100)})));
          }
        }
        for (const item of page.items) {
          const card=el('article',{class:'ds-card ds-stack earning'},
            el('div',{class:'request-top'},el('strong',{text:item.title}),
              el('strong',{text:'Your share '+money(item.share/100)})),
            el('p',{class:'ds-muted',text:item.player+' · '+indiaDate(item.at)}),
            el('p',{text:payoutText(item)}));
          if (item.number) card.append(button('Receipt '+item.number,()=>viewReceipt(card,api,item.paymentId),'text-link'));
          history.append(card);
        }
        before=page.next;
        more.hidden=!before;
        more.textContent='Load more';
        status.textContent=history.childElementCount?'':'No payouts yet.';
      } catch (error) {
        status.textContent=message(error);
        more.textContent='Try again';
      } finally {more.disabled=false;}
    }
    loadPage();
    return panel;
  }

  function overview() {
    const panel=el('div',{class:'seller-overview'});
    if (!application) {
      panel.append(el('div',{class:'ds-aegi'},
        el('img',{src:'./aegi.webp',alt:''}),
        el('p',{class:'ds-bubble',text:'Start with a profile so players can get to know you.'})),
        button('Create seller profile',()=>switchTab('Profile'),'primary'));
      return panel;
    }
    const metrics=el('dl',{class:'seller-metrics'});
    function metric(text,value,partial=false) {
      metrics.append(el('div',{class:'ds-card'},el('dt',{text}),el('dd',{text:String(value)+(partial?'+':'')})));
    }
    metric('Active offers',data.offers.filter(f=>f.active).length,data.afterOffer);
    metric('Pending requests',requests.filter(r=>r.incoming && r.status==='pending').length,data.next);
    metric('Active bookings',requests.filter(r=>r.incoming && r.status==='accepted').length,data.next);
    const count=application.review_count;
    if (Number.isInteger(count)) {
      metric('Reviews',count);
      if (count && Number.isFinite(application.rating_sum)) metric('Rating',(application.rating_sum/count).toFixed(1)+' / 5');
    }
    panel.append(metrics);
    if (data.strikeWarning) panel.append(el('p',{class:'ds-card',role:'status',
      text:'3 cancellations or no-shows in 90 days. Staff will review your account.'}));
    if (application.status==='approved') panel.append(bookingSettings());
    if (data.payments && application.status==='approved') {
      const card=el('section',{class:'ds-card ds-stack'},el('h3',{text:'Get paid'}));
      const error=el('p',{role:'alert'});
      if (!data.kyc) card.append(button('Request payouts',()=>save('payout_request',{},error),'primary'));
      else {
        const text={active:'Payouts active',rejected:'Rejected',suspended:'Suspended'}[data.kyc]
          || "Waiting for setup: Aegis staff will send you Razorpay's verification link. Never share bank details in chat.";
        card.append(el('p',{text}));
      }
      panel.append(card);
      card.append(error);
    }
    if (data.next || data.afterOffer) panel.append(el('small',{text:'Counts marked + cover only the first page.'}));
    if (application.status==='approved') {
      panel.append(el('h3',{text:'Availability'}),el('p',{text:open.length?'Next open time · '+formatSlot(open[0]):'No open times.'}),
        el('div',{class:'actions'},button('Edit availability',()=>switchTab('Availability')),
          button('Manage offers',()=>switchTab('Offers'))));
    } else panel.append(el('p',{text:application.status==='rejected'?'Staff have hidden this profile.':'Profile pending approval.'}));
    return panel;
  }

  function bookingSettings() {
    const form=el('form',{class:'ds-card ds-stack booking-settings','aria-label':'Booking settings'},
      el('h3',{text:'Booking settings'}));
    if (data.payments) {
      const mode=el('fieldset',{},el('legend',{text:'Booking mode'}));
      for (const [value,title,help] of [
        ['instant','Instant','Players book and pay straight away'],
        ['approve_first','Approve first',"You accept each request within 24 hours; the player's money is only reserved until then"],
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
    const status=application?.pro_status;
    const panel=el('section',{class:'ds-stack'});
    const badge=el('strong',{class:'ds-badge '+(user.verified?'success':'')});
    if (user.verified) badge.append(icon('verified'));
    badge.append(user.verified?'Verified':'Not verified');
    panel.append(badge,el('p',{text:VERIFIED_NOTE}),el('h3',{text:'Apply to be a pro'}));
    if (status) panel.append(el('p',{text:'Pro status · '+status+'. Staff approval unlocks match packs.'}));
    if (application?.status!=='approved') panel.append(profileRequired());
    else if (['none','rejected'].includes(status)) {
      const proof=el('textarea',{maxlength:'1000',rows:'4',placeholder:'Rank, achievements, proof links and a short note'});
      proof.value=application.proof||'';
      const error=el('p',{role:'alert',class:'error'});
      panel.append(el('label',{text:'Private proof for Aegis staff'},proof),
        button('Submit proof',()=>save('pro_apply',{proof:proof.value},error),'primary'),error);
    }
    return panel;
  }

  function profileRequired() {
    return el('div',{class:'ds-stack'},el('p',{text:'You need an approved seller profile first.'}),
      button('Go to profile',()=>switchTab('Profile')));
  }

  async function save(action,input,error) {
    if (busy) return;
    busy=true;
    try {
      await api(action,input);
      published=false;
      if (!closed) await load();
    } catch(e) {
      error.textContent=message(e);
      error.scrollIntoView({block:'nearest'});
    } finally {busy=false;}
  }

  function manager() {
    if (application?.status!=='approved') return profileRequired();
    const list=el('div',{class:'seller-offers'});
    const error=el('p',{role:'alert',class:'error'});
    if (published) list.append(el('div',{class:'ds-aegi',role:'status'},
      el('img',{src:'./aegi-cheer.webp',alt:''}),el('strong',{text:'Offer published'})));
    const heading=el('h3',{text:'My offers · up to 12 active'});
    const edit=button('Add offer',()=>editor(),'primary');
    if (data.offers.filter(f=>f.active).length>=12) heading.textContent='12 active offers · Pause one to publish another';
    list.append(el('div',{class:'heading'},heading,edit));
    function append(page) {
      for (const f of page.offers) {
        const remove=button('Delete',()=>{
          remove.replaceWith(button('Confirm delete',()=>save('offer_delete',{id:f.id},error),'remove'));
        });
        list.append(el('article',{class:'offer-card ds-card ds-stack'},
          el('small',{class:'ds-row'},icon(kindIcons[f.kind]),kinds[f.kind],el('span',{class:'ds-badge '+(f.active?'success':''),text:f.active?'Active':'Paused'})),
          el('h3',{text:f.title}),el('p',{text:summary(f,games)}),
          el('strong',{text:money(f.price)+' · You receive '+money(f.price-fee(f.price,data.fees.seller))}),
          el('div',{class:'actions'},button('Edit',()=>editor(f)),
            button(f.active?'Pause':'Resume',()=>save('offer_pause',{id:f.id,active:!f.active},error)),remove)));
      }
      if (page.afterOffer) {
        const more=button('More offers',async()=>{
          more.disabled=true;
          try {
            const next=await api('mine',{afterOffer:page.afterOffer});
            more.remove();
            append(next);
          } catch(e) {more.disabled=false;error.textContent=message(e);}
        });
        list.append(more);
      }
    }
    append(data);
    return el('div',{class:'ds-stack'},list,error);
  }

  async function editor(f={}) {
    if (busy) return;
    published=false;
    flush();
    const form=el('form',{class:'coach-form'});
    const error=el('p',{class:'error',role:'alert'});
    const back=button('Back',()=>showForm());
    shell(root,heading(f.id?'Edit offer':'New offer',back),form,error);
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
    const receive=el('strong',{class:'earnings','aria-live':'polite'});
    form.append(receive);
    price.oninput=()=>{
      const amount=price.valueAsNumber;
      receive.textContent=price.validity.valid?'You receive '+money(amount-fee(amount,data.fees.seller))+
        ' after '+data.fees.seller+'% commission':'Enter ₹50 to ₹50,000';
    };
    price.oninput();
    const days=number('Valid days from acceptance','valid_days',7,90,30);
    const turnaround=number('Days to deliver feedback','turnaround_days',1,14,3);
    kind.onchange=()=>{
      turnaround.disabled=turnaround.parentElement.hidden=kind.value!=='gameplay_review';
      days.value=kind.value==='monthly_plan'?42:30;
    };
    kind.onchange();
    if (f.valid_days) days.value=f.valid_days;
    const tags=el('fieldset',{class:'focus-picks'},el('legend',{text:'Focus (optional)'}));
    for (const tag of focuses) tags.append(el('label',{text:displayLabel(tag)},
      el('input',{type:'checkbox',name:'focus',value:tag,checked:f.focus?.includes(tag)})));
    const active=el('input',{type:'checkbox',checked:f.active??true});
    form.append(tags);
    add('Description (optional)','description',el('textarea',{maxlength:'400',rows:'3'}));
    const submit=el('button',{type:'submit',class:'primary',text:'Save offer'});
    form.append(el('label',{class:'active-pick',text:'Active'},active),submit);
    form.onsubmit=async event=>{
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled=true;
      const values=new FormData(form);
      const input={...Object.fromEntries(values),id:f.id,active:active.checked,focus:values.getAll('focus')};
      for (const k of ['units','price','valid_days','turnaround_days']) if (k in input) input[k]=Number(input[k]);
      try {
        back.disabled=true;
        const saved=await api('offer',input);
        published=saved.active;
        if (!closed) load();
      } catch(e) {error.textContent=message(e);submit.disabled=back.disabled=false;}
    };
    try {
      games=(await api('games')).games;
      for (const g of games) game.append(new Option(g.name,g.slug));
      game.value=f.game||'';
    } catch(e) {error.textContent=message(e);}
  }

  function showForm(focusSelector = null) {
    const availability=modern && activeTab==='Availability';
    function dashboard(...content) {
      const bar=tabs();
      shell(root,heading('Seller tools',button('My bookings',()=>openRequests(),'text-link')),bar,...content);
      bar.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    if (modern && !availability && activeTab!=='Profile') {
      if (activeTab==='Requests') {
        const target=el('div');
        dashboard(target);
        mountRequests(target,{api,user,openDirectory,openChat,openHistory,sellerOnly:true});
      } else if (activeTab==='Earnings' && data.payments) dashboard(earnings());
      else dashboard(activeTab==='Overview'?overview():activeTab==='Offers'?manager():verification());
      return;
    }
    const form = el('form', { class: 'coach-form', novalidate: true });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      flush();
      const result = check(draft,modern);
      errors = result.errors ?? [];
      if (errors.length) {
        if (modern) activeTab=errors.some(text=>Object.values(LABELS).some(label=>text.startsWith(label)))?'Profile':'Availability';
        showForm();
        root.querySelector('.errors')?.focus();
      } else {
        showPreview(result.input);
      }
    });
    if (errors.length) form.append(errorList(errors));
    form.append(draftNote);
    if (!availability) form.append(
      field('game', 'The game you coach.'),
      field('language', 'The language you coach in.'),
      field('specialty', 'For example a role, map pool or skill you focus on.'),
      field('bio', 'How you coach and who you work best with.', true),
      field('achievement', 'Your strongest result, rank or team history.'),
      ...modern?[]:[field('evidence', 'Private. Only Aegis reviewers see this. Share links or details they can check.', true),
      el('fieldset', { class: 'prices' },
        el('legend', { text: 'Price per hour' }),
        el('div', { class: 'pair' }, price('solo', 'Solo (₹)'), price('team', 'Team (₹)')),
        el('small', { id: 'coach-price-hint', text: `Enter 0 for a session type you don't offer. Up to ${rupees.format(MAX_PRICE)}.` }))],
    );
    if (!modern || availability) form.append(slotList());
    if (modern) form.append(button(availability?'Edit profile':'Edit availability',()=>switchTab(availability?'Profile':'Availability')));
    form.append(el('button', { type: 'submit', class: 'primary', text: modern?'Preview profile':'Review application' }));
    const edit = () => root.querySelector('#coach-slot-0')?.focus();
    const status = modern ? el('div',{class:'status-card'},
      el('p',{text:application?.status==='rejected'?'Staff have hidden this profile.':
        availability?'Add times for live sessions. Leave them blank if you only review recordings.':'This is what players see. Profile and availability are published together.'})) : statusBlock(application, user, open, edit);
    if (application?.status === 'approved' && requests.length >= 200) {
      status.append(el('p', { class: 'small', text: 'Only the latest 200 requests are available here. Some times may already be reserved.' }));
    }
    if (modern) dashboard(status,form);
    else shell(root, heading('Seller profile', requestsButton()),status,form);
    if (focusSelector) root.querySelector(focusSelector)?.focus();
  }

  function row(label, value, className) {
    return el('div', { class: className }, el('dt', { text: label }), el('dd', { text: value }));
  }

  function showPreview(input, error = '') {
    const back = button('Edit', () => { errors = []; showForm(); }, 'outline');
    const send = el('button', { type: 'button', class: 'primary', text: modern?'Publish profile':'Send for review' });
    send.addEventListener('click', async () => {
      if (busy) return;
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
        if (!closed) showPreview(input, message(failure));
        return;
      }
      edited=false;
      await writeDraft(null);
      busy = false;
      errors = [];
      if (!closed) {
        if (modern) {activeTab='Offers';load();}
        else showDone();
      }
    });
    shell(root,
      heading(modern?'Check your profile':'Check your application'),
      el('p', { text: modern?'Players can see these details and open times.':'This is what Aegis reviewers will see. Players see everything except your proof.' }),
      error ? el('p', { class: 'error', role: 'alert', text: error }) : null,
      el('dl', { class: 'preview' },
        row('Game', input.game), row('Language', input.language), row('Specialty', input.specialty),
        row('About you', input.bio, 'wide'), row('Best achievement', input.achievement, 'wide'),
        ...modern?[]:[row('Proof for reviewers (private)', input.evidence, 'wide private'),
        row('Solo', formatPrice(input.solo)), row('Team', formatPrice(input.team))],
        el('div', { class: 'wide' }, el('dt', { text: 'Times' }),
          el('dd', {}, el('ul', {}, ...input.slots.map((slot) => el('li', { text: formatSlot(slot) })))))),
      !modern && el('p', { class: 'small', text: VERIFIED_NOTE }),
      !modern && application?.status === 'approved' ? el('p', { class: 'review-warning', text: STATUS_NOTE.approved }) : null,
      el('div', { class: 'actions' }, back, send),
    );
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

export function mountRequests(root, { api, user, openDirectory, openApplication, openChat, openHistory, selectedId, openRequests, sellerOnly=false }) {
  let requests = [];
  let failures = new Map();

  const booked=selectedId?.invoice;
  let celebrate=Boolean(booked || selectedId?.confirmation);
  let notices=[],unseen=0;
  let cursor,next,selected=selectedId?.id || selectedId,games=[];
  const pageTitle=sellerOnly?'Requests':'My bookings';
  async function load(focusId) {
    shell(root, heading(pageTitle), el('p', { role: 'status', class:'ds-skeleton', text: 'Loading requests…' }));
    try {
      const mine=await api('mine',cursor?{cursor}:{});
      if (!games.length && mine.requests?.some(r=>r.offer_kind)) {
        try { games=(await api('games')).games; } catch { /* Older games may no longer be listed. */ }
      }
      if (!sellerOnly && !cursor && mine.fees) {
        try { ({notices,unseen}=await api('notices')); } catch { notices=[];unseen=0; }
      }
      next=mine.next;
      requests = Array.isArray(mine?.requests) ? mine.requests : [];
    } catch (error) {
      shell(root, heading(pageTitle),
        el('p', { class: 'error', role: 'alert', text: message(error) }),
        button('Try again', load));
      return;
    }
    render(focusId && typeof focusId==='string'?'#coach-request-'+CSS.escape(focusId):null);
  }

  async function respond(request, status, controls) {
    for (const control of controls) control.disabled = true;
    failures.delete(request.id);
    try {
      await api('respond', { id: request.id, status });
    } catch (error) {
      failures.set(request.id, message(error));
      if (request.paid_request) return load(request.id);
      return render(`#${CSS.escape(`coach-request-${request.id}`)}`);
    }
    failures = new Map();
    load(request.id);
  }

  function reviewForm(request,other) {
    const stars=el('fieldset',{role:'radiogroup','aria-required':'true','aria-label':'Rate '+other},
      el('legend',{text:'Rate '+other}));
    const choices=starState(0).map(star=>{
      const radio=el('input',{type:'radio',name:'rating',value:String(star.value),'aria-label':star.label});
      const mark=el('span',{'aria-hidden':'true',text:'★'});
      stars.append(el('label',{},radio,mark));
      return {radio,mark};
    });
    const comment=el('textarea',{name:'text',rows:'3',maxlength:'600'});
    const error=el('p',{role:'alert'});
    const save=el('button',{type:'submit',class:'primary',text:'Save'});
    const privacy=request.incoming
      ? 'Other sellers see only the player’s average and review count. Your comment is shared with the player.'
      : 'Your tag, rating and comment will appear on the coach’s profile.';
    const form=el('form',{'aria-label':'Review '+other},
      el('h3',{text:'Leave a review'}),stars,
      el('label',{text:'Comment (optional, up to 600 characters)'},comment),
      el('p',{class:'small',text:'Reviews stay hidden until you have both written one, or until '+formatSlot(request.reviewDeadline)+'. '+privacy+' You can review once.'}),
      error,save);
    const rating=()=>Number(form.elements.rating.value);
    stars.onchange=()=>{
      error.textContent='';
      starState(rating()).forEach((star,i)=>choices[i].mark.classList.toggle('filled',star.filled));
    };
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
      }
    };
    return form;
  }

  function reviews(row,r,other) {
    if (!r.canReview && !r.myReview && !r.theirReview) return;
    const card=el('section',{class:'session-review ds-stack','aria-label':'Booking reviews'});
    if (r.canReview) card.append(reviewForm(r,other));
    if (r.myReview && r.myReview.revealedAt==null) {
      card.append(el('p',{role:'status',text:reviewNotice(r.reviewDeadline)}));
    }
    for (const [name,review] of [['Your review',r.myReview],[other+'’s review',r.theirReview]]) {
      if (!review) continue;
      card.append(el('strong',{text:name+' · '+review.rating+' ★'}));
      if (review.text) card.append(el('p',{text:review.text}));
    }
    row.append(card);
  }

  function problemForm(r,reply=false) {
    const note=el('textarea',{rows:'3',maxlength:'1000'});
    const title=el('span');
    const error=el('p',{role:'alert'});
    const submit=el('button',{type:'submit',class:'primary',text:reply?'Add your side':'Send report'});
    const form=el('form',{class:'ds-stack problem-form'});
    const required=()=>reply || ['other','conditions_not_met'].includes(form.elements.reason.value);
    if (!reply) {
      const reasons=el('fieldset',{},el('legend',{text:'What happened?'}));
      for (const [value,text] of Object.entries(problems)) {
        reasons.append(el('label',{},el('input',{type:'radio',name:'reason',value}),
          el('span',{class:'ds-chip',text})));
      }
      form.append(reasons);
    }
    const update=()=>{
      note.setAttribute('aria-required',String(required()));
      title.textContent=(reply?'Your side':required()?'Note (required)':'Note (optional)')+' · Up to 500 characters';
    };
    form.append(el('label',{},title,note),
      el('p',{class:'small',text:reply?'You can respond once. Staff will see your response and the reporter can export it.':
        'The other person will see the reason and note. Leave out personal and financial details.'}),error,submit);
    form.onchange=update;
    update();
    form.onsubmit=async event=>{
      event.preventDefault();
      if (submit.disabled) return;
      const text=note.value.trim();
      if (!reply && !form.elements.reason.value) {
        error.textContent='Choose a reason.';
        return;
      }
      if ((required() && !text) || length(note.value)>500) {
        note.focus();
        error.textContent='Enter 1 to 500 characters.';
        return;
      }
      submit.disabled=true;
      error.textContent='';
      try {
        if (reply) await api('problem_response',{id:r.problem.id,response:text});
        else await api('problem',{requestId:r.id,reason:form.elements.reason.value,note:text});
        await load(r.id);
      } catch(e) {
        error.textContent=message(e);
        submit.disabled=false;
      }
    };
    return form;
  }

  function problemControls(row,r,other) {
    const issue=r.problem;
    if (issue) {
      const banner=el('section',{class:'order-problem ds-stack'},
        el('strong',{text:other+' reported a problem: '+problems[issue.reason]}),
        issue.note && el('p',{text:issue.note}));
      if (issue.response) banner.append(el('strong',{text:'Your side'}),el('p',{text:issue.response}));
      else if (!issue.respondedAt) banner.append(problemForm(r,true));
      row.append(banner);
    }
    if (r.reported) row.append(el('p',{role:'status',text:'Reported. Staff will review it.'}));
    if (r.canReport) {
      const toggle=button('Report a problem',()=>{
        if (toggle.nextElementSibling?.classList.contains('problem-form')) {
          toggle.nextElementSibling.remove();
          toggle.setAttribute('aria-expanded','false');
        } else {
          const form=problemForm(r);
          toggle.after(form);
          toggle.setAttribute('aria-expanded','true');
          form.querySelector('input').focus();
        }
      },'ghost');
      toggle.setAttribute('aria-expanded','false');
      row.append(toggle);
    }
  }

  function order(row,r) {
    const seller=r.incoming, review=r.offer_kind==='gameplay_review';
    const error=el('p',{class:'error',role:'alert'});
    const body=el('section',{class:'order-body'});
    const note=text=>body.append(el('p',{text}));
    let pending=false;
    const run=(label,op,extra=()=>({}),container=body)=>container.append(button(label,async()=>{
      if (pending) return;
      pending=true;
      try {
        await api('unit',{id:r.id,revision:r.revision,op,...extra()});
        await load(r.id);
      } catch(e) {error.textContent=message(e);pending=false;}
    }));
    const segments=el('div',{class:'order-segments','aria-hidden':'true'});
    for (let i=0;i<r.units_total;i++) {
      const fill=el('i');
      fill.style.width=i<r.units_done?'100%':'0%';
      segments.append(el('span',{class:'ds-progress'},fill));
    }
    if (showProgress(r)) body.append(el('strong',{text:tracker(r)}),segments);
    if (r.status==='pending') note(seller?'Waiting for your response.':'Waiting for coach approval.');
    if (r.status==='accepted' && !review) {
      body.append(el('h3',{text:r.offer_kind==='match_pack'?'Next match':'Next session'}));
      if (r.slot) body.append(el('strong',{class:'ds-row'},icon('calendar'),formatSlot(r.slot)));
    }
    if (r.expires && ['pending','accepted'].includes(r.status)) note('Valid until '+formatSlot(r.expires));
    if (review && r.units_done && ![r.coach,r.player].includes('Deleted account')) {
      const history=button('Previous feedback',async()=>{
        try {
          const deliveries=await api('deliveries',{id:r.id});
          history.replaceWith(...deliveries.map((d,i)=>el('p',{text:(i+1)+' · '+d.recording+'\n'+d.feedback})));
        } catch(e) {error.textContent=message(e);}
      });
      body.append(history);
    }
    if (r.status==='accepted' && review) {
      if (!r.recording) {
        note('Share a YouTube, Twitch or Google Drive file link. Feedback is due within '+r.turnaround_days+' days.');
        if (!seller) {
          const link=el('input',{type:'url',placeholder:'https://…',maxlength:'512','aria-label':'Recording link'});
          body.append(link);
          run('Submit recording','submit',()=>({recording:link.value}));
        }
      } else {
        body.append(el('a',{href:r.recording,target:'_blank',rel:'noopener noreferrer',text:r.recording}));
        if (r.feedback) {
          note(r.feedback);
          if (!seller) run('Confirm receipt','confirm');
        } else if (r.due<now()) {
          note('Delivery overdue.');
          if (!seller && !r.paid) run('Cancel overdue review','cancel');
        } else {
          note('Feedback due '+formatSlot(r.due));
          if (seller) {
            const feedback=el('textarea',{rows:'6',maxlength:'4000','aria-label':'Feedback',placeholder:'Written feedback'});
            body.append(feedback);
            run('Deliver feedback','deliver',()=>({feedback:feedback.value}));
          }
        }
      }
    } else if (r.status==='accepted') {
      if (!r.paid) note('Cancel at least 24 hours before the start to reschedule for free. Later cancellations are unavailable.');
      if (r.slot) {
        if (!r.paid && r.slot>=now()+86400) run('Cancel time','cancel');
        if (r.slot<=now()) {
          note('Player · '+(r.player_done?'Confirmed':'Waiting')+' / Coach · '+(r.seller_done?'Confirmed':'Waiting'));
          if (seller?r.seller_done:r.player_done) note('Waiting for the other person to confirm.');
          else run(r.offer_kind==='match_pack'?'Match played':'Session done','done');
        }
      } else if (r.proposal>now()) {
        note('Proposed · '+formatSlot(r.proposal));
        if (r.proposed_by_seller!==seller) run('Accept time','accept');
        run(r.proposed_by_seller===seller?'Withdraw proposal':'Decline time','dismiss');
      } else {
        const time=el('input',{type:'datetime-local',min:toLocalInput(now()+60),max:toLocalInput(r.expires-60)});
        body.append(el('label',{text:'Next time (local)'},time));
        run('Propose time','propose',()=>({slot:fromLocalInput(time.value)}));
      }
    }
    if (r.cancelQuote) {
      note(seller?'Cancelling counts as a strike. The player gets a full refund for an unused booking or a refund for undelivered units.':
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

  function item(request) {
    const incoming = request.incoming === true;
    const kind = request.kind === 'team' ? 'Team' : request.kind === 'solo' ? 'Solo' : String(request.kind ?? 'Session');
    const other = String(incoming ? request.player : request.coach);
    const status = String(request.status);
    const past = Number.isInteger(request.slot) && request.slot <= now();
    const id = String(request.id);

    const title = request.title ? request.title+(incoming?' for ':' with ')+other : incoming ? `${kind} session for ${other}` : `${kind} session with ${other}`;
    const chipText = status === 'pending' && past ? 'Pending · time passed' : (REQUEST_STATUS[status] ?? status);
    const li = el('li', { class: 'request ds-card', id: `coach-request-${id}`, tabindex: '-1' },
      el('div', { class: 'request-top' },
        el('strong', { text: title }),
        el('span', { class: `ds-badge chip ${REQUEST_STATUS[status] ? status : ''}`, text: chipText })),
      el('p', {},
        el('time', { datetime: Number.isInteger(request.slot) ? new Date(request.slot * 1000).toISOString() : undefined, text: request.offer_kind==='gameplay_review'?'Recording review':formatSlot(request.slot) }),
        el('span', { text: ' · '+money(request.price)+(incoming?(request.paid?'':' · You receive '+money(request.price-request.seller_fee)):' + '+money(request.player_fee)+' fee') })),
    );

    const payment=!selected && !incoming && request.returnBy
      ?releaseText(request.returned,request.returnBy):paymentNote(request);
    if (payment) li.append(el('p',{class:'order-receipt',text:payment}));
    if (request.paid_request && status==='pending') li.append(el('small',{
      text:(incoming?'Respond by ':'Coach response due by ')+formatSlot(request.created+86400)}));
    if (request.invoice) li.append(el('p',{class:'order-receipt',
      text:'Paid '+money(request.paid/100)+' · Receipt '+request.invoice}));
    if (selected && request.invoice && request.paymentId) {
      li.append(button('View receipt',()=>viewReceipt(li,api,request.paymentId)));
    }
    if (incoming) li.append(el('small',{class:'ds-muted',text:request.playerReviewCount
      ? '★ '+request.playerRating+' ('+request.playerReviewCount+') as a player':'New player'}));
    if (incoming ? request.playerVerified : request.coachVerified) {
      li.querySelector('strong').append(' ',el('span',{class:'verified ds-badge success'},icon('verified'),'Verified'));
    }
    if (request.offer_kind) {
      if (!selected) li.append(showProgress(request)?el('strong',{text:tracker(request)}):'',button('View booking',()=>{selected=id;render();enter(root,'forward');}));
      else {
        li.append(el('p',{text:[kinds[request.offer_kind],gameName(request.game,games),displayLabel(request.kind)].join(' · ')}));
        order(li,request);
      }
    }
    if (status === 'accepted') {
      const chat=button('Open session chat',()=>openChat({...request,
        slot:request.slot||request.created,kind:request.slot?displayLabel(request.kind):'Booking placed'}));
      chat.prepend(icon('message'));
      li.append(chat);
    }
    if (['completed','expired','cancelled'].includes(status) && !request.returnBy) {
      li.append(button('Chat history',()=>openHistory(request)));
    }
    if (!incoming && status==='pending') {
      const cancel=button('Cancel request',()=>respond(request,'cancelled',[cancel]));
      li.append(cancel);
    }
    if (selected || !request.offer_kind) {
      reviews(li,request,other);
      problemControls(li,request,other);
    } else if (request.problem && !request.problem.respondedAt) {
      li.append(el('small',{class:'ds-muted',text:'Problem reported · Open the booking to add your side.'}));
    }
    if (incoming && status === 'pending') {
      const accept = button('Accept', null, 'primary');
      const decline = button('Decline', null, 'outline');
      accept.setAttribute('aria-label', `Accept ${title}, ${formatSlot(request.slot)}`);
      decline.setAttribute('aria-label', `Decline ${title}, ${formatSlot(request.slot)}`);
      accept.addEventListener('click', () => respond(request, 'accepted', [accept, decline]));
      decline.addEventListener('click', () => respond(request, 'declined', [accept, decline]));
      li.append(el('div', { class: 'actions' }, decline, past?null:accept));
    }
    if (failures.has(request.id)) li.append(el('p', { class: 'error', role: 'alert', text: failures.get(request.id) }));
    return li;
  }

  function group(title, list, empty) {
    const sorted = sortBookings(list);
    return el('div', { class: 'request-group' },
      el('h3', { text: title }),
      sorted.length ? el('ul', { class: 'requests' }, ...sorted.map(item)) : el('p', { class: 'small', text: empty }));
  }

  function render(focusSelector = null) {
    const current=requests.find(r=>r.id===selected);
    if (current) {
      shell(root,heading('Booking details',button(sellerOnly?'All requests':'All bookings',()=>{selected=null;render();enter(root,'back');}),button('Refresh',()=>load())),
        celebrate?el('div',{class:'dir-celebrate'},el('img',{class:'dir-art',src:'./aegi-cheer.webp',alt:''})):null,
        current.status==='pending' && selectedId?.confirmation && selected===selectedId.id?
          el('p',{role:'status',text:selectedId.confirmation}):null,
        booked && selected===selectedId.id?el('p',{role:'status',text:'Booked. Receipt '+booked}):null,
        el('ul',{class:'requests'},item(current)));
      if (celebrate) {
        celebrate=false;
        cheer(root.querySelector('.dir-celebrate img'));
        success();
      }
      return;
    }
    selected=null;
    const incoming = requests.filter((request) => request.incoming === true);
    const outgoing = requests.filter((request) => request.incoming !== true);
    const body = [];
    if (!sellerOnly && !cursor && notices.length) {
      const list=el('section',{class:'ds-card ds-stack','aria-label':'Notices'},el('h3',{text:'Notices'}));
      for (const n of notices) {
        const error=el('p',{role:'alert'});
        const view=button('View',async()=>{
          view.disabled=true;
          try {
            const {mountDirectory}=await import('./coaches.js');
            const initialDetail=await api('detail',{coachId:n.coach});
            if (view.isConnected) mountDirectory(root,{api,user,openDirectory,openApplication,openRequests,initialDetail});
          } catch(e) {error.textContent=message(e);view.disabled=false;}
        },'ghost');
        list.append(el('div',{class:'request-top'},el('span',{text:'A slot opened with @'+n.tag}),view),error);
      }
      body.push(list);
      if (unseen) {
        api('notices_seen').then(data=>{
          notices=data.notices;
          unseen=data.unseen;
          root.dispatchEvent(new CustomEvent('notices-read',{bubbles:true,detail:data.unseen}));
        }).catch(()=>{}); // Retry when the player opens My bookings again.
      }
    }
    if (sellerOnly && user?.username) body.push(alertNudge(api,user.username,'Get an alert when a player books you or sends a message.'));
    if (sellerOnly) body.push(group('Requests to coach you',incoming,'No incoming requests on this page.'));
    else if (!requests.length) {
      body.push(el('p', { text: 'No session requests yet.' }));
      body.push(el('div', { class: 'actions' }, button('Browse coaches', () => openDirectory())));
    } else {
      if (incoming.length) body.push(group('Requests to coach you', incoming, ''));
      body.push(group('Sessions you requested', outgoing, 'You haven’t requested any sessions yet.'));
    }
    shell(root,
      heading(pageTitle,button('Refresh',()=>load()), !sellerOnly && button('Seller tools', () => openApplication(), 'text-link')),
      user?.username ? el('p', { class: 'small', text: `Signed in as ${user.username}. Times are in your local time.` }) : null,
      ...body,
      next?button('Older bookings',()=>{cursor=next;load();}):null,
      cursor?button('Latest bookings',()=>{cursor=null;load();}):null,
    );
    if (focusSelector) root.querySelector(focusSelector)?.focus();
  }

  load();
}
