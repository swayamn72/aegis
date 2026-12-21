// Coach application form and session requests list for signed-in users.
// Server data is untrusted: everything is rendered with textContent, never HTML.
import {kinds,formats,focuses,summary,money,fee,tracker} from './offers.js';
import { coachDrafts } from './storage.js';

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
  const section = el('section', { class: 'coach-tools tile' }, ...children);
  root.replaceChildren(section);
  section.querySelector('h2')?.focus({ preventScroll: true });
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
  const held = requests.filter(r => r.status === 'pending' || r.status === 'accepted');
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

export function mountApplication(root, { api, user, openDirectory, openRequests }) {
  const key = 'aegis.coach.' + user.username.toLowerCase();
  const draftNote = el('p', { class: 'small', role: 'status' });
  // A cached client can still be talking to a pre-offer server.
  let data,modern;
  let application = null;
  let requests = [];
  let open = [];
  let draft = emptyDraft();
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
    shell(root, heading('Seller profile'), el('p', { role: 'status', text: 'Loading your application…' }));
    try {
      const mine = await api('mine');
      if (closed) return;
      data=mine;
      modern=!!mine.fees;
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
    resetForm();
    try {
      await draftWrite;
      const saved = readDraft(await coachDrafts.get(key));
      if (saved) {
        draft = saved;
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

  function manager() {
    const list=el('div',{class:'offer-list'});
    const error=el('p',{role:'alert',class:'error'});
    const proof=el('textarea',{maxlength:'1000',rows:'4',placeholder:'Rank, achievements, proof links and a short note'});
    const status=application.pro_status;
    const pro=el('section',{class:'offer-card'},
      el('img',{src:'./aegi-think.webp',alt:'',class:'offer-pose'}),
      el('h3',{text:'Apply to be a pro'}),
      el('p',{text:'Pro status · '+status+'. Staff approval unlocks match packs. ✓ Verified is separate.'}));
    if (['none','rejected'].includes(status)) {
      proof.value=application.proof||'';
      pro.append(el('label',{text:'Private proof for Aegis staff'},proof),
        button('Submit proof',()=>save('pro_apply',{proof:proof.value})));
    }
    async function save(action,input) {
      if (busy) return;
      busy=true;
      try {
        await api(action,input);
        if (!closed) await load();
      } catch(e) {
        error.textContent=message(e);
        error.scrollIntoView({block:'nearest'});
      } finally {busy=false;}
    }
    const incoming=requests.filter(r=>r.incoming && r.status==='pending').length;
    const orders=requests.filter(r=>r.incoming && r.status==='accepted').length;
    list.append(button(incoming+' incoming · '+orders+' active orders',()=>openRequests()));
    const heading=el('h3',{text:'My offers · up to 12 active'});
    const edit=button('Add offer',()=>editor());
    if (data.offers.filter(f=>f.active).length>=12) heading.textContent='12 active offers · Pause one to publish another';
    list.append(heading,edit);
    function append(page) {
      for (const f of page.offers) {
        const remove=button('Delete',()=>{
          remove.replaceWith(button('Confirm delete',()=>save('offer_delete',{id:f.id}),'remove'));
        });
        list.append(el('article',{class:'offer-card'},
          el('small',{text:kinds[f.kind]+' · '+(f.active?'Active':'Paused')}),
          el('h3',{text:f.title}),el('p',{text:summary(f)}),
          el('strong',{text:money(f.price)+' · You receive '+money(f.price-fee(f.price,data.fees.seller))}),
          el('div',{class:'actions'},button('Edit',()=>editor(f)),
            button(f.active?'Pause':'Resume',()=>save('offer_pause',{id:f.id,active:!f.active})),remove)));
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
    return el('div',{class:'offer-list'},list,pro,error);
  }

  async function editor(f={}) {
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
    select('Format','format',formats.map(x=>[x,x]));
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
    for (const tag of focuses) tags.append(el('label',{text:tag.replaceAll('_',' ')},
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
        await api('offer',input);
        if (!closed) load();
      } catch(e) {error.textContent=message(e);submit.disabled=false;}
    };
    try {
      const {games}=await api('games');
      for (const g of games) game.append(new Option(g.name,g.slug));
      game.value=f.game||'';
    } catch(e) {error.textContent=message(e);}
  }

  function showForm(focusSelector = null) {
    const form = el('form', { class: 'coach-form', novalidate: true });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      flush();
      const result = check(draft,modern);
      errors = result.errors ?? [];
      if (errors.length) {
        showForm();
        root.querySelector('.errors')?.focus();
      } else {
        showPreview(result.input);
      }
    });
    if (errors.length) form.append(errorList(errors));
    form.append(draftNote,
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
      slotList(),
      el('button', { type: 'submit', class: 'primary', text: modern?'Preview profile':'Review application' }),
    );
    const edit = () => root.querySelector('#coach-slot-0')?.focus();
    const status = modern ? el('div',{class:'status-card'},
      el('p',{text:application?.status==='rejected'?'Staff have hidden this profile.':
        'Coaching offers go live immediately. Add times for live sessions or leave them blank for recording reviews.'}),
      application?button('Edit availability',edit):null) : statusBlock(application, user, open, edit);
    if (application?.status === 'approved' && requests.length >= 200) {
      status.append(el('p', { class: 'small', text: 'Only the latest 200 requests are available here. Some times may already be reserved.' }));
    }
    shell(root, heading('Seller profile', requestsButton()),status,modern&&application?.status==='approved'?manager():null,form);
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
      await writeDraft(null);
      busy = false;
      errors = [];
      if (!closed) { if (modern) load(); else showDone(); }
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

const REQUEST_STATUS = { completed:'Completed',expired:'Expired', pending: 'Pending', accepted: 'Accepted', declined: 'Declined', cancelled: 'Cancelled' };

export function mountRequests(root, { api, user, openDirectory, openApplication, openChat }) {
  let requests = [];
  let failures = new Map();

  let cursor,next,selected;
  async function load(focusId) {
    shell(root, heading('Session requests'), el('p', { role: 'status', text: 'Loading requests…' }));
    try {
      const mine=await api('mine',cursor?{cursor}:{});
      next=mine.next;
      requests = Array.isArray(mine?.requests) ? mine.requests : [];
    } catch (error) {
      shell(root, heading('Session requests'),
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
      return render(`#${CSS.escape(`coach-request-${request.id}`)}`);
    }
    failures = new Map();
    load(request.id);
  }

  function reviewForm(request, details) {
    const stars = el('fieldset', {}, el('legend', { text: 'Rate your session' }));
    for (let n = 1; n <= 5; n++) {
      const radio = el('input', {
        type: 'radio', name: 'rating', value: String(n), required: true,
        'aria-label': n === 1 ? '1 star' : `${n} stars`,
      });
      stars.append(el('label', {}, radio, el('span', { text: `${n} ★` })));
    }
    const comment = el('textarea', { name: 'text', rows: '3', maxlength: '1200' });
    // HTML counts UTF-16 units. A review can include 600 supplementary characters.
    comment.addEventListener('input', () => {
      comment.setCustomValidity(length(comment.value) > 600 ? 'Enter up to 600 characters.' : '');
    });
    const error = el('p', { class: 'error', role: 'alert' });
    const submit = el('button', { type: 'submit', class: 'primary', text: 'Post review' });
    const form = el('form', { 'aria-label': `Review ${request.coach}, ${formatSlot(request.slot)}` },
      el('p', { class: 'small', text: 'Your tag, rating and comment will be public. You can review this order once.' }),
      stars, el('label', { text: 'Comment (optional, up to 600 characters)' }, comment), error, submit);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const rating = Number(form.elements.rating.value);
      error.textContent = '';
      submit.disabled = stars.disabled = comment.disabled = true;
      submit.textContent = 'Posting…';
      try {
        await api('review', { id: request.id, rating, text: comment.value.trim() });
        request.canReview = false;
        const done = el('p', { text: 'Review posted.', role: 'status', tabindex: '-1' });
        details.replaceWith(done);
        done.focus();
      } catch (failure) {
        error.textContent = message(failure);
        submit.disabled = stars.disabled = comment.disabled = false;
        submit.textContent = 'Post review';
      }
    });
    return form;
  }

  function order(row,r) {
    const seller=r.incoming, review=r.offer_kind==='gameplay_review';
    const error=el('p',{class:'error',role:'alert'});
    const body=el('section',{class:'order-body'});
    const note=text=>body.append(el('p',{text}));
    let pending=false;
    const run=(label,op,extra=()=>({}))=>body.append(button(label,async()=>{
      if (pending) return;
      pending=true;
      try {
        await api('unit',{id:r.id,revision:r.revision,op,...extra()});
        await load(r.id);
      } catch(e) {error.textContent=message(e);pending=false;}
    }));
    body.append(el('strong',{text:tracker(r)}),el('progress',{value:r.units_done,max:r.units_total}));
    if (r.expires) note('Valid until '+formatSlot(r.expires));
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
          if (!seller) run('Cancel overdue review','cancel');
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
      note('Cancel at least 24 hours before the start to reschedule for free. Later cancellations are unavailable.');
      if (r.slot) {
        if (r.slot>=now()+86400) run('Cancel time','cancel');
        if (r.slot<=now()) {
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
    const li = el('li', { class: 'request', id: `coach-request-${id}`, tabindex: '-1' },
      el('div', { class: 'request-top' },
        el('strong', { text: title }),
        el('span', { class: `chip ${REQUEST_STATUS[status] ? status : ''}`, text: chipText })),
      el('p', {},
        el('time', { datetime: Number.isInteger(request.slot) ? new Date(request.slot * 1000).toISOString() : undefined, text: request.offer_kind==='gameplay_review'?'Recording review':formatSlot(request.slot) }),
        el('span', { text: ' · '+money(request.price)+(incoming?' · You receive '+money(request.price-request.seller_fee):' + '+money(request.player_fee)+' fee') })),
    );

    if (incoming ? request.playerVerified : request.coachVerified) {
      li.querySelector('strong').append(el('span',{class:'verified',text:'✓ Aegis Verified'}));
    }
    if (request.offer_kind) {
      if (!selected) li.append(el('strong',{text:tracker(request)}),button('View order',()=>{selected=id;render();}));
      else {
        li.append(el('p',{text:[kinds[request.offer_kind],request.game,request.kind].join(' · ')}));
        order(li,request);
      }
    }
    if (status === 'accepted') li.append(button('Open session chat',()=>openChat({...request,
      slot:request.slot||request.created,kind:request.slot?request.kind:'Order placed'}),'outline'));
    if (['completed','expired'].includes(status)) {
      const history=button('Chat history',async()=>{
        try {
          const {messages}=await api('messages',{id});
          history.replaceWith(el('div',{class:'order-body'},el('small',{text:'Read only · Last 100 messages'}),
            ...messages.map(m=>el('p',{text:m.author+' · '+m.text}))));
        } catch(e) {history.textContent=message(e);}
      });
      li.append(history);
    }
    if (!incoming && status==='pending') {
      const cancel=button('Cancel request',()=>respond(request,'cancelled',[cancel]));
      li.append(cancel);
    }
    if (!incoming && request.canReview) {
      const details = el('details', { class: 'session-review' },
        el('summary', { text: 'Leave a review', 'aria-label': `Leave a review for ${other}, ${formatSlot(request.slot)}` }));
      details.addEventListener('toggle', () => details.append(reviewForm(request, details)), { once: true });
      li.append(details);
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
    const sorted = [...list].sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0));
    return el('div', { class: 'request-group' },
      el('h3', { text: title }),
      sorted.length ? el('ul', { class: 'requests' }, ...sorted.map(item)) : el('p', { class: 'small', text: empty }));
  }

  function render(focusSelector = null) {
    const current=requests.find(r=>r.id===selected);
    if (current) {
      shell(root,heading('Order details',button('All orders',()=>{selected=null;render();}),button('Refresh',()=>load())),
        el('ul',{class:'requests'},item(current)));
      return;
    }
    selected=null;
    const incoming = requests.filter((request) => request.incoming === true);
    const outgoing = requests.filter((request) => request.incoming !== true);
    const body = [];
    if (!requests.length) {
      body.push(el('p', { text: 'No session requests yet.' }));
      body.push(el('div', { class: 'actions' }, button('Browse coaches', () => openDirectory())));
    } else {
      if (incoming.length) body.push(group('Requests to coach you', incoming, ''));
      body.push(group('Sessions you requested', outgoing, 'You haven’t requested any sessions yet.'));
    }
    shell(root,
      heading('My orders',button('Refresh',()=>load()), button('Seller tools', () => openApplication(), 'text-link')),
      user?.username ? el('p', { class: 'small', text: `Signed in as ${user.username}. Times are in your local time.` }) : null,
      ...body,
      next?button('Older orders',()=>{cursor=next;load();}):null,
      cursor?button('Latest orders',()=>{cursor=null;load();}):null,
    );
    if (focusSelector) root.querySelector(focusSelector)?.focus();
  }

  load();
}
