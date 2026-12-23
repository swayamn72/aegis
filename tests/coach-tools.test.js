import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';

globalThis.location = { origin: 'https://example.test' };
const {sortBookings, mountApplication } = await import('../web/coach-tools.js');
const {isBookingComplete,bookingNoun} = await import('../web/my-bookings.js');
delete globalThis.location;

test('the completion screen requires a finished scheduled order and every unit',()=>{
  for (const [kind,count,noun] of [['match_pack',1,'Match'],['match_pack',5,'Pack'],
    ['session',1,'Session'],['weekly_plan',4,'Plan'],['monthly_plan',8,'Plan']]) {
    const r={offer_kind:kind,status:'completed',units_total:count,units_done:count};
    assert.equal(bookingNoun(r),noun);
    assert.equal(isBookingComplete(r),true);
    assert.equal(isBookingComplete({...r,units_done:count-1,canReview:true}),false);
    for (const status of ['accepted','cancelled','expired']) {
      assert.equal(isBookingComplete({...r,status}),false);
    }
  }
  const order={status:'completed',units_total:1,units_done:1};
  assert.equal(isBookingComplete(order),false);
  assert.equal(isBookingComplete({...order,offer_kind:'gameplay_review'}),false);
});

class Element extends EventTarget {
  children = [];
  dataset = {};
  style = {};
  classList = {add: name=>{this.className=(this.className||'')+' '+name;}};
  closest() { return null; }
  constructor(tag) {
    super();
    this.tag = tag;
    if (tag==='textarea') this.value='';
  }
  append(...nodes) {
    for (const node of nodes) {
      if (typeof node==='string') this.textContent=(this.textContent||'')+node;
      else {this.children.push(node);node.parent=this;}
    }
  }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  prepend(...nodes) { this.children.unshift(...nodes); }
  remove() { if (this.parent) this.parent.children=this.parent.children.filter(c=>c!==this); }
  replaceWith(node) {
    this.parent.children[this.parent.children.indexOf(this)] = node;
    node.parent = this.parent;
  }
  setAttribute(key, value) { this[key] = value; }
  focus() { document.activeElement = this; }
  click() { this.onclick?.(); this.dispatchEvent(new Event('click')); }
  input(value) { this.value = value; this.dispatchEvent(new Event('input')); }
  querySelector(selector) {
    if (selector.startsWith('.') && this.className?.split(' ').includes(selector.slice(1))) return this;
    if ([this.tag, '#' + this.id, this.textContent].includes(selector)) return this;
    for (const child of this.children) {
      const found = child.querySelector(selector);
      if (found) return found;
    }
  }
  // Enough for the form's '.slots input' check: matches on the last tag only.
  validity = {};
  querySelectorAll(selector) {
    const tag = selector.split(' ').at(-1);
    return this.children.flatMap(child => [...(child.tag === tag ? [child] : []), ...child.querySelectorAll(selector)]);
  }
}

const allText = node => [node.textContent, ...node.children.map(allText)].join(' ');

const fields = {
  game: 'Arena', language: 'English', specialty: 'Aim', bio: 'VOD reviews\nfor beginners',
  achievement: 'Finalist', evidence: 'Private proof', solo: '400', team: '0',
};
const start = new Date(2026, 0, 6, 10).getTime() / 1000;
const approved = { ...fields, solo: 400, team: 0, status: 'approved', slots: [start] };
let store, writes, calls, leave;

function setup(t) {
  globalThis.CSS={escape:String};
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(Date, 'now', () => (start - 86400) * 1000);
  globalThis.document = Object.assign(new EventTarget(), {
    createElement: tag => new Element(tag),createElementNS: (_,tag) => new Element(tag),
  });
  store = new Map();
  writes = 0;
  calls = [];
  globalThis.window = Object.assign(new EventTarget(), { scrollTo() {},localStorage: {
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
      delete globalThis.CSS;
    }
  });
}

async function open(username = 'Ace', mine = {}, apply = () => {}, request) {
  leave?.();
  const root = new Element('main');
  const api = async (action, input) => {
    calls.push(action);
    if (action === 'mine') return mine;
    return await apply(input) ?? { status: 'pending' };
  };
  const noop=()=>{};
  const nav={explore:noop,recruit:noop,bookings:noop,inbox:noop,profile:noop};
  leave = mountApplication(root, { api, user: { username }, request, nav });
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
  for (const bad of ['{', JSON.stringify({ ...fields, slots: Array(901).fill('') })]) {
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

function fillRange(form, from, to, first, last) {
  for (const [name, value] of Object.entries({ from, to, first, last })) form('#coach-bulk-' + name).input(value);
  form('#coach-bulk-add').click();
}

coachTest('adds hourly times over several days without saving, one day shown at a time', async () => {
  const mine = { fees: {}, offers: [], application: approved };
  const form = await open('Ace', mine, undefined, 'availability');
  form('#coach-add-slot').click();
  assert.equal(form('#coach-bulk-from').value, '2026-01-06');
  // 10:00 on 6 January is already published.
  fillRange(form, '2026-01-06', '2026-01-08', '10:00', '19:00');
  assert.match(form('#coach-bulk-note').textContent, /^Added 29 times\. Skipped 1 already listed\. Not saved yet\.$/);
  assert.equal(form('#coach-times-pending').textContent,'29 unsaved changes');
  assert.equal(form('.av-week').children.length, 7);
  assert.equal(form('.av-list').children.length, 10);
  assert.equal(form('time').datetime, '2026-01-06T10:00');
  form('.av-week').children.find(b=>b['data-day']==='2026-01-07').click();
  assert.equal(form('time').datetime, '2026-01-07T10:00');
  assert.equal(form('.av-list').children.length, 10);
  form('#coach-remove-day').click();
  form('Confirm removal').click();
  assert.ok(form('.av-empty'));
  assert.equal(form('#coach-times-pending').textContent,'19 unsaved changes');

  form('#coach-add-slot').click();
  fillRange(form, '2026-01-06', '2026-01-06', '10:30', '10:30');
  assert.match(form('#coach-bulk-note').textContent, /No times added\. Skipped 1 overlapping/);
  assert.deepEqual(calls, ['mine']);

  const restored = await open('Ace', mine, undefined, 'availability');
  assert.equal(restored('#coach-times-pending').textContent,'19 unsaved changes');
  restored('Clear all times').click();
  restored('Confirm clear').click();
  assert.ok(restored('.av-empty'));
  assert.equal(restored('time'),undefined);
  assert.equal(restored('#coach-times-pending').textContent,'1 unsaved change');
});

coachTest('invalid ranges and ranges over the limit add nothing, and a full draft is restored', async () => {
  const mine = { fees: {}, offers: [] };
  const form = await open('Ace', mine, undefined, 'availability');
  for (const [range, field] of [
    [['', '2026-01-08', '10:00', '19:00'], 'from'],
    [['2026-01-04', '2026-01-08', '10:00', '19:00'], 'from'],
    [['2026-01-08', '2026-01-07', '10:00', '19:00'], 'to'],
    [['2026-01-08', '2026-06-08', '10:00', '19:00'], 'to'],
    [['2026-01-06', '2026-01-08', '', '19:00'], 'first'],
    [['2026-01-06', '2026-01-08', '19:00', '10:00'], 'last'],
    [['2026-01-06', '2026-04-04', '09:00', '19:00'], 'to'],
  ]) {
    fillRange(form, ...range);
    assert.equal(form('#coach-bulk-note').className, 'error');
    assert.equal(document.activeElement, form('#coach-bulk-' + field));
    assert.equal(form('#coach-slot-0').value, '');
  }
  // 89 days of 10 times.
  fillRange(form, '2026-01-06', '2026-04-04', '10:00', '19:00');
  assert.match(form('#coach-bulk-note').textContent, /Added 890 times\. Not published yet/);
  assert.equal(form('.slots').children.length, 10);
  const restored = await open('Ace', mine, undefined, 'availability');
  assert.match(restored('#coach-times-pending').textContent, /^890 times in your draft/);
});

const later = start + 7200;
const sellerWith = request => ({
  fees: {}, offers: [], payments: true,
  application: { ...approved, booking_mode: 'approve_first', slots: [start, later] },
  requests: [{ id: 'r1', slot: start, status: 'pending', incoming: true, player: 'SecretPlayer', ...request }],
});

async function openProfile(apply) {
  const mine = { ...sellerWith({}), profileOwner: 'Ace', profileRevision: 'v1' };
  const form = await open('Ace', mine, apply);
  form('main').querySelectorAll('button').find(control => control['aria-label'] === 'Coach profile').click();
  await setImmediate();
  form('#coach-bio').input('A new approach to aim training');
  return form;
}

coachTest('publishing profile text keeps reserved starts and restores edits after a failure', async () => {
  let publish;
  const form = await openProfile(input => { publish = input; throw new Error('Offline'); });
  form('form').dispatchEvent(new Event('submit'));
  assert.match(allText(form('main')), /\(reserved\)/);
  assert.doesNotMatch(allText(form('main')), /SecretPlayer|Private proof/);
  form('Publish profile').click();
  await setImmediate();
  assert.deepEqual(publish.slots, [start, later]);
  assert.equal(publish.username, 'Ace');
  assert.equal(publish.profileRevision, 'v1');
  assert.ok(form('Offline'));
  form('Edit').click();
  assert.equal(form('#coach-bio').value, publish.bio);
});

coachTest('a start that expires during preview requires another review before publishing', async () => {
  let publish;
  const form = await openProfile(input => { publish = input; throw new Error('Offline'); });
  form('form').dispatchEvent(new Event('submit'));
  Date.now.mock.mockImplementation(() => (start + 60) * 1000);
  form('Publish profile').click();
  assert.equal(publish, undefined);
  assert.match(allText(form('main')), /start time passed/);
  assert.equal(form('#coach-bio').value, 'A new approach to aim training');
  form('form').dispatchEvent(new Event('submit'));
  form('Publish profile').click();
  await setImmediate();
  assert.deepEqual(publish.slots, [later]);
});

coachTest('a different signed-in account cannot load the editor or its drafts', async () => {
  const form = await open('Ace', { ...sellerWith({}), profileOwner: 'SomeoneElse' });
  assert.match(allText(form('main')), /signed-in account changed/);
  assert.equal(form('#coach-game'), undefined);
  assert.doesNotMatch(allText(form('main')), /SecretPlayer|VOD reviews/);
});

coachTest('the editor warns when device storage fails and still previews in-memory edits', async t => {
  window.localStorage = null;
  const form = await openProfile();
  t.mock.timers.tick(1000);
  await setImmediate();
  assert.match(allText(form('main')), /Could not save this draft/);
  form('form').dispatchEvent(new Event('submit'));
  assert.ok(form('Publish profile'));
  assert.match(allText(form('main')), /A new approach to aim training/);
});

coachTest('overview skips a time held by a paid request and explains the hold', async () => {
  const form = await open('Ace', sellerWith({ paid_request: true }));
  const next = new Date(later*1000).toLocaleTimeString(undefined, {
    hour:'numeric',minute:'2-digit',timeZoneName:'short',
  });
  assert.ok(form('Next open · Tomorrow, ' + next));
  assert.match(allText(form('main')), /first verified payment reserves the time.*up to 24 hours/);
});

coachTest('dashboard respects server capacity even when a listed time looks free', async () => {
  const mine=sellerWith({paid_request:true});
  const full=await open('Ace',{...mine,nextOpen:null});
  assert.ok(full('No open times'));
  const next=await open('Ace',{...mine,nextOpen:later+86400});
  assert.match(allText(next('main')),/Next open · /);
  assert.doesNotMatch(allText(next('main')),/Next open · Tomorrow/);
});

coachTest('booking requests count only incoming orders and close decisions at the free slot', async t => {
  const current=start-86400;
  const mine=sellerWith({created:current,slot:current+70,title:'Aim training',kind:'solo'});
  mine.payments=false;
  mine.next='older';
  mine.requests.push({...mine.requests[0],id:'other',player:'Buyer',incoming:false});
  const form=await open('Ace',mine);
  form('main').querySelectorAll('button').find(b=>b['aria-label']==='Pending requests').click();
  await setImmediate();
  assert.ok(form('1 pending · 0 active on this page'));
  assert.ok(!form('#coach-request-other'));
  assert.ok(form('Expires in 1m'));
  const accept=form('Accept'),decline=form('Decline');
  assert.equal(accept.disabled,false);
  Date.now.mock.mockImplementation(()=>1000*(current+11));
  t.mock.timers.tick(11000);
  assert.ok(form('Expires in under a minute'));
  Date.now.mock.mockImplementation(()=>1000*(current+70));
  t.mock.timers.tick(59000);
  assert.ok(accept.disabled && decline.disabled);
  assert.match(allText(form('main')),/Response window closed/);
  accept.click();
  await setImmediate();
  assert.ok(!calls.includes('respond'));
});

coachTest('paid holds retain the 24 hour deadline and cannot be accepted after the start', async t => {
  const current=start-86400;
  const mine=sellerWith({created:current-7200,slot:current+90,paid_request:true,
    price:300,seller_fee:45,reserved:30000});
  const form=await open('Ace',mine);
  form('main').querySelectorAll('button').find(b=>b['aria-label']==='Pending requests').click();
  await setImmediate();
  assert.ok(form('Expires in 22h 0m'));
  assert.match(allText(form('main')),/reserved.*collected only if you accept/);
  Date.now.mock.mockImplementation(()=>1000*(current+90));
  t.mock.timers.tick(90000);
  assert.equal(form('Accept').disabled,true);
  assert.equal(form('Decline').disabled,false);
  assert.ok(form('Expires in 21h 58m'));
});

coachTest('chat and history return to the same incoming booking, page and filter', async t => {
  document.head=new Element('head');
  document.querySelector=()=>null;
  const {mountMarket}=await import('../web/market.js');
  const root=new Element('main');
  const order={incoming:true,player:'Kai',coach:'Ace',kind:'solo',offer_kind:'session',
    status:'accepted',price:300,seller_fee:45,units_total:1,units_done:0,slot:start};
  const recent=[{...order,id:'new'}];
  const older=[{...order,id:'old'},{...order,id:'second',slot:later},
    {...order,id:'finished',status:'completed',units_done:1}];
  const mine={application:approved,offers:[],fees:{},requests:recent,next:'older'};
  const chatIds=[];
  t.mock.method(globalThis,'fetch',async (_,options)=>{
    const {action,id,cursor}=JSON.parse(options.body);
    if (action==='messages') chatIds.push(id);
    const responses={
      me:{username:'Ace',adult:true},games:{games:[]},notices:{unseen:0},
      mine:cursor==='older'?{...mine,requests:older,next:null}:mine,
      messages:{messages:[]},push_options:{},
    };
    return Response.json(responses[action]??{}, {status:action==='ticket'?503:200});
  });
  const find=selector=>root.querySelector(selector);
  const click=async label=>{
    const button=root.querySelectorAll('button').find(b=>(b['aria-label']||b.textContent)===label);
    assert.ok(button,'Missing button '+label);
    button.click();
    await setImmediate();
  };
  globalThis.Option=class extends Element { constructor() {super('option');} };
  try {
    leave=mountMarket(root,{}, {start:'apply'});
    await setImmediate();
    await click('Active bookings');
    await click('Older bookings');
    assert.ok(!find('#coach-request-finished'));
    for (const [id,action,filter] of [['second','Open session chat','Active'],['finished','Chat history','All']]) {
      if (filter==='All') await click('All');
      find('#coach-request-'+id).querySelector('View booking').click();
      await click(action);
      assert.equal(chatIds.at(-1),id);
      await click('Back to bookings');
      assert.ok(find('#coach-request-'+id).querySelector('.order-body'));
      await click('All requests');
      assert.equal(document.activeElement,find('#coach-request-'+id));
      assert.equal(find(filter)['aria-pressed'],'true');
      assert.ok(find('Latest bookings'));
      assert.ok(!find('#coach-request-new'));
    }
  } finally {delete globalThis.Option;}
});

coachTest('a paid request keeps its time listed through saves until the seller removes it', async () => {
  const saves = [];
  const form = await open('Ace', sellerWith({ paid_request: true }), input => {
    saves.push(input.slots);
    return { slots: input.slots };
  }, 'availability');
  assert.equal(form('.av-list').children.length,2);
  assert.ok(form('Reserved'));
  assert.match(allText(form('main')), /Reserved while a paid request is pending: 1 time\./);
  assert.match(allText(form('main')), /If you remove it, you can't accept that request/);
  assert.doesNotMatch(allText(form('main')), /SecretPlayer/);
  assert.equal(form('time').datetime, '2026-01-06T10:00');
  form('#coach-add-slot').click();
  form('#av-start').input('2026-01-07T10:00');
  form('#av-apply').click();
  assert.equal(form('#coach-times-pending').textContent,'1 unsaved change');
  form('form').dispatchEvent(new Event('submit'));
  await setImmediate();
  assert.deepEqual(saves[0], [start, later, start + 86400]);
  form('.av-week').children.find(b=>b['data-day']==='2026-01-06').click();
  assert.equal(form('time').datetime, '2026-01-06T10:00');
  assert.ok(form('Reserved'));
  form('.av-row').children.at(-1).click();
  form('form').dispatchEvent(new Event('submit'));
  await setImmediate();
  assert.deepEqual(saves[1], [later, start + 86400]);
  assert.doesNotMatch(allText(form('main')), /Reserved while/);
});

coachTest('an unpaid pending request still leaves its time out of open and editable times', async () => {
  const form = await open('Ace', sellerWith({}), undefined, 'availability');
  assert.equal(form('.av-list').children.length,1);
  assert.equal(form('time').datetime, '2026-01-06T12:00');
  assert.doesNotMatch(allText(form('main')), /Reserved while/);
  form('#coach-add-slot').click();
  form('#av-start').input('2026-01-06T10:00');
  form('#av-apply').click();
  assert.ok(form('This time overlaps a reserved session.'));
  assert.equal(form('#coach-times-pending'),undefined);
});

coachTest('a removed paid hold can be restored exactly, without a phantom draft',async()=>{
  const mine=sellerWith({paid_request:true});
  const form=await open('Ace',mine,undefined,'availability');
  form('.av-row').children.at(-1).click();
  assert.equal(form('#coach-times-pending').textContent,'1 unsaved change');
  form('#coach-add-slot').click();
  form('#av-start').input('2026-01-06T10:15');
  form('#av-apply').click();
  assert.ok(form('This time overlaps a reserved session.'));
  form('#av-start').input('2026-01-06T10:00');
  form('#av-apply').click();
  assert.ok(form('Reserved'));
  assert.equal(form('#coach-times-pending'),undefined);
  const reopened=await open('Ace',mine,undefined,'availability');
  assert.ok(reopened('Reserved'));
  assert.equal(store.size,0);
  assert.deepEqual(calls,['mine','mine']);
});

coachTest('a moved time stays one edit on reload and a schedule changed elsewhere wins',async()=>{
  const mine={fees:{},offers:[],application:approved};
  const form=await open('Ace',mine,undefined,'availability');
  form('#av-edit-1000').click();
  form('#av-start').input('');
  form('#av-apply').click();
  assert.ok(form('Choose a complete, valid date and time.'));
  form('#av-start').input('2026-01-06T10:30');
  form('#av-apply').click();
  const restored=await open('Ace',mine,undefined,'availability');
  assert.ok(restored('Edited'));
  assert.equal(restored('#coach-times-pending').textContent,'1 unsaved change');
  const other=await open('Ace',{...mine,application:{...approved,slots:[later]}},undefined,'availability');
  assert.equal(other('time').datetime,'2026-01-06T12:00');
  assert.match(other('#coach-times-note').textContent,/changed somewhere else/);
  assert.equal(other('#coach-times-pending'),undefined);
});

coachTest('a new confirmed booking is excluded when restoring a local draft',async()=>{
  const mine={fees:{},offers:[],application:approved};
  const form=await open('Ace',mine,undefined,'availability');
  form('#coach-add-slot').click();
  form('#av-start').input('2026-01-06T12:00');
  form('#av-apply').click();
  const refreshed=await open('Ace',{...mine,requests:[{slot:start,status:'accepted'}]},undefined,'availability');
  assert.equal(refreshed('.av-list').children.length,1);
  assert.equal(refreshed('time').datetime,'2026-01-06T12:00');
  assert.match(refreshed('#coach-times-note').textContent,/newly reserved/);
});

coachTest('a start that passes during editing does not prevent saving future times',async t=>{
  const saved=[];
  const form=await open('Ace',{fees:{},offers:[],application:approved},input=>{
    saved.push(input.slots);
    return {slots:input.slots};
  },'availability');
  form('#coach-add-slot').click();
  form('#av-start').input('2026-01-06T12:00');
  Date.now.mock.mockImplementation(()=>(start+60)*1000);
  form('#av-apply').click();
  assert.equal(form('time').datetime,'2026-01-06T12:00');
  form('form').dispatchEvent(new Event('submit'));
  await setImmediate();
  assert.deepEqual(saved,[[later]]);
});

const proof='Peak rank 1, example.test/results';
const ownAccount=()=>({...sellerWith({}),profileOwner:'Ace'});
const applications=()=>calls.filter(action=>action==='pro_apply').length;

async function openVerification(form) {
  form('main').querySelectorAll('button').find(control=>control['aria-label']==='Verification').click();
  await setImmediate();
}

async function submitProof(form) {
  form('#vp-proof').input(proof);
  form('form').dispatchEvent(new Event('submit'));
  await setImmediate();
}

coachTest('opening Verification after the account changes shows none of the other owner’s data',async()=>{
  const mine=ownAccount();
  const form=await open('Ace',mine);
  mine.profileOwner='SomeoneElse';
  mine.application={...mine.application,pro_status:'rejected',proof:'Other owner proof'};
  await openVerification(form);
  assert.match(allText(form('main')),/signed-in account changed/);
  assert.equal(form('#vp-proof'),undefined);
  assert.doesNotMatch(allText(form('main')),/Other owner proof/);
});

coachTest('failed proof stays in memory and never joins the saved profile draft',async t=>{
  const form=await openProfile(()=>{throw new Error('Offline');});
  form('Dashboard').click();
  await setImmediate();
  await openVerification(form);
  await submitProof(form);
  assert.equal(form('#vp-error').textContent,'Offline');
  assert.equal(form('#vp-proof').value,proof);
  document.hidden=true;
  document.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(1000);
  await setImmediate();
  const saved=[...store.values()].join();
  assert.match(saved,/A new approach to aim training/);
  assert.ok(!saved.includes(proof));

  form('Dashboard').click();
  await setImmediate();
  await openVerification(form);
  assert.equal(form('#vp-proof').value,proof);
  const reopened=await open('Ace',ownAccount());
  await openVerification(reopened);
  assert.equal(reopened('#vp-proof').value,'');
});

coachTest('a second submit while proof is sending creates only one application',async()=>{
  const mine=ownAccount();
  let sent,finish;
  const form=await open('Ace',mine,input=>{
    sent=input;
    return new Promise(resolve=>{finish=resolve;});
  });
  await openVerification(form);
  await submitProof(form);
  form('form').dispatchEvent(new Event('submit'));
  await setImmediate();
  assert.equal(applications(),1);
  assert.deepEqual(sent,{username:'Ace',proof});
  mine.application={...mine.application,pro_status:'pending'};
  finish();
  await setImmediate();
  assert.equal(form('#vp-pro-status').textContent,'Pending review');
  assert.equal(form('#vp-proof'),undefined);
  assert.equal(applications(),1);
});

coachTest('an application sent from another tab replaces the form and discards the typed proof',async()=>{
  const mine=ownAccount();
  const form=await open('Ace',mine,()=>{
    mine.application={...mine.application,pro_status:'pending'};
    throw Object.assign(new Error('Already submitted'),{status:409});
  });
  await openVerification(form);
  await submitProof(form);
  assert.equal(form('#vp-pro-status').textContent,'Pending review');
  assert.equal(form('#vp-proof'),undefined);

  // A later rejection must offer the proof staff reviewed, not this tab's old text.
  mine.application={...mine.application,pro_status:'rejected',proof:'Sent from the other tab'};
  form('Dashboard').click();
  await setImmediate();
  await openVerification(form);
  assert.equal(form('#vp-proof').value,'Sent from the other tab');
});

coachTest('a hidden profile cannot submit and the same owner can recover unsent proof after restoration',async()=>{
  const mine=ownAccount();
  const form=await open('Ace',mine,()=>{
    mine.application={...mine.application,status:'rejected'};
    throw Object.assign(new Error('Check your profile'),{status:409});
  });
  await openVerification(form);
  await submitProof(form);
  assert.equal(form('#vp-proof'),undefined);
  assert.match(allText(form('main')),/hidden your coach profile/);
  assert.ok(!allText(form('main')).includes(proof));
  assert.equal(store.size,0);
  form('Dashboard').click();
  await setImmediate();
  mine.application={...mine.application,status:'approved'};
  await openVerification(form);
  assert.equal(form('#vp-proof').value,proof);
  assert.equal(applications(),1);
});

coachTest('switching accounts during submission removes the typed proof for good',async()=>{
  const mine=ownAccount();
  const form=await open('Ace',mine,()=>{
    mine.profileOwner='SomeoneElse';
    throw Object.assign(new Error('Sign in again'),{status:401});
  });
  await openVerification(form);
  await submitProof(form);
  assert.match(allText(form('main')),/signed-in account changed/);
  assert.equal(form('#vp-proof'),undefined);
  assert.ok(!allText(form('main')).includes(proof));
  assert.equal(store.size,0);

  mine.profileOwner='Ace';
  form('Try again').click();
  await setImmediate();
  assert.equal(form('#vp-proof').value,'');
});

test('bookings that need attention come first, then the latest finished ones',()=>{
  const list=[{id:'old',status:'completed',slot:10},{id:'review',status:'accepted',slot:null,created:5},
    {id:'cancelled',status:'cancelled',slot:null,created:30},{id:'later',status:'accepted',slot:90},{id:'soon',status:'pending',slot:50}];
  assert.deepEqual(sortBookings(list).map(b=>b.id),['soon','later','review','cancelled','old']);
});
