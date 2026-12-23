import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { mountDirectory } from '../web/coaches.js';

class Element extends EventTarget {
  children = [];
  classList = {
    add: (...names) => { this.className = [this.className, ...names].filter(Boolean).join(' '); },
    remove: (...names) => { this.className = (this.className || '').split(' ').filter(n => !names.includes(n)).join(' '); },
    toggle: (name, on) => on ? this.classList.add(name) : this.classList.remove(name),
  };
  style = { setProperty() {} };
  isConnected = true;
  closest() { return null; }
  prepend(...nodes) { this.children.unshift(...nodes); }
  toggleAttribute(key, value) { this[key] = value; }
  getAttribute(key) { return this[key]; }
  dataset = {};
  value = '';
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  get childElementCount() { return this.children.length; }
  get firstElementChild() { return this.children[0]; }
  get lastElementChild() { return this.children.at(-1); }
  setAttribute(key, value) { this[key] = value; }
  removeAttribute(key) { delete this[key]; }
  focus() { document.activeElement = this; }
  click() { this.focus(); this.dispatchEvent(new Event('click')); }
  reset() { this.value = ''; this.children.forEach(child => child.reset()); }
  find(cls) {
    if (this.className?.split(' ').includes(cls) || this.textContent===cls || this.tag===cls) return this;
    for (const child of this.children) {
      const match = child.find?.(cls);
      if (match) return match;
    }
  }
  querySelector(tag) { return this.find(tag); }
  after(node) { this.children.push(node); }
}

let cleanup;
function directory(options={}) {
  globalThis.document = Object.assign(new EventTarget(), {
    createElement: tag => Object.assign(new Element(),{tag}),
    createElementNS: (_,tag) => document.createElement(tag),
  });
  globalThis.window = {scrollTo() {}};
  globalThis.ResizeObserver = class { observe() {} };
  globalThis.Option = Element;
  const root = new Element();
  const calls = [];
  const api = (action, input) => new Promise((resolve, reject) => {
    calls.push({ action, input, resolve, reject });
  });
  cleanup=mountDirectory(root, { api, ...options });
  const form = root.find('dir-filters');
  if (!form) return {root,calls};
  const submit = () => form.dispatchEvent(new Event('submit'));
  const fields = form.children.slice(0, 4).map(label => label.firstElementChild);
  return { root, calls, fields, submit, results: root.find('dir-grid'), pager: root.find('dir-pager') };
}

afterEach(() => {
  cleanup?.();
  cleanup=undefined;
  delete globalThis.document;
  delete globalThis.Option;
  delete globalThis.window;
  delete globalThis.ResizeObserver;
});

const coach = id => ({ id, tag: id, game: 'A', language: 'B', solo: 100, team: 0, slots: [] });

test('load more keeps cards on failure, retries the cursor and restores focus after details', async () => {
  const { root, calls, results, pager } = directory();
  assert.equal(calls[0].action, 'browse');
  assert.deepEqual(calls[0].input, {});
  calls[0].resolve({ coaches: [coach('one')], next: 'opaque' });
  await Promise.resolve();
  const first = results.firstElementChild;
  const more = pager.firstElementChild;
  assert.equal(more.textContent, 'Load more');
  more.click();
  more.click();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].input, { cursor: 'opaque' });
  calls[1].reject(new Error('Offline'));
  await Promise.resolve();
  assert.equal(results.childElementCount, 1);
  assert.equal(more.textContent, 'Try again');
  more.click();
  assert.deepEqual(calls[2].input, calls[1].input);
  calls[2].resolve({ coaches: [coach('two')], next: null });
  await Promise.resolve();
  assert.equal(results.firstElementChild, first);
  assert.equal(results.childElementCount, 2);
  assert.equal(pager.childElementCount, 0);
  const card = results.lastElementChild.firstElementChild;
  assert.equal(document.activeElement, card);
  card.click();
  root.find('dir-back').click();
  assert.equal(document.activeElement, card);
  assert.equal(root.find('dir-grid'), results);
});

test('filters reset the cursor, ignore stale results and carry through to the next page', async () => {
  const { root, calls, fields, submit, results, pager } = directory();
  calls[0].resolve({ coaches: [coach('one')], next: 'old' });
  await Promise.resolve();
  pager.firstElementChild.click();
  const [game, kind, language, budget] = fields;
  game.value = ' A ';
  kind.value = 'solo';
  language.value = 'B';
  budget.value = '100';
  submit();
  const filters = { game: 'A', kind: 'solo', language: 'B', budget: 100 };
  assert.deepEqual(calls[2].input, filters);
  calls[2].resolve({ coaches: [coach('match')], next: 'new' });
  calls[1].resolve({ coaches: [coach('stale')], next: null });
  await Promise.resolve();
  assert.equal(results.childElementCount, 1);
  assert.equal(results.firstElementChild.firstElementChild.dataset.coach, 'match');
  pager.firstElementChild.click();
  assert.deepEqual(calls[3].input, { ...filters, cursor: 'new' });
  root.find('dir-filters').find('dir-ghost').click();
  assert.deepEqual(calls[4].input, {});
  assert.equal(document.activeElement, game);
});

const words=node=>typeof node==='string'?node:[node.textContent,...node.children.map(words)].filter(Boolean).join(' ');
const profile={id:'mira',tag:'Mira',verified:true,pro:false,game:'VALORANT',language:'English, Hindi',
  specialty:'Aim & mechanics',achievement:'Immortal 3 peak',bio:'<b>Warm up</b>'};
const session={id:'live',revision:1,kind:'session',title:'Aim & mechanics',game:'valorant',format:'solo',
  units:1,price:475,valid_days:30,focus:['aim']};
const recording={...session,id:'vod',kind:'gameplay_review',title:'Gameplay review',price:220,turnaround_days:2};
const detail={profile,offers:[recording,session],fees:{player:5},reviews:[],reviewCount:0,unitsCompleted:24,
  get slots() {return [Math.floor(Date.now()/86400000)*86400+2*86400];}};
const listing={...profile,price:475,offer_game:'valorant'};
const catalog={games:[{slug:'valorant',name:'VALORANT'}]};

function browseDirectory() {
  return directory({onExplore() {},nav:{explore() {},profile() {},bookings() {},inbox() {},recruit() {}}});
}

test('search during loading keeps the placeholder, then matches CS2 locally without extra requests',async ()=>{
  const {root,calls,results}=browseDirectory();
  const query=root.find('dir-search').find('input');
  query.value='Cs2';
  query.dispatchEvent(new Event('input'));
  assert.ok(results.find('ds-skeleton'));
  calls[0].resolve({coaches:[listing,{...listing,id:'second',tag:'Rift',offer_game:'counter-strike-2'}],fees:detail.fees});
  await setImmediate();
  calls[1].resolve({games:[...catalog.games,{slug:'counter-strike-2',name:'Counter-Strike 2'}]});
  await setImmediate();
  assert.equal(results.childElementCount,1);
  assert.equal(results.find('dir-card').dataset.coach,'second');
  assert.equal(root.find('dir-beta').hidden,false);
  assert.doesNotMatch(words(results),/₹/);
  query.value='  mira ';
  query.dispatchEvent(new Event('input'));
  assert.equal(results.find('dir-card').dataset.coach,'mira');
  assert.deepEqual(calls.map(c=>c.action),['browse','games']);
});

test('a paid directory hides the beta label and preserves fee display across pages',async ()=>{
  const {root,calls,results,pager}=browseDirectory();
  calls[0].resolve({coaches:[listing],fees:detail.fees,payments:'fake',next:'next'});
  await setImmediate();
  calls[1].resolve(catalog);
  await setImmediate();
  assert.equal(root.find('dir-beta').hidden,true);
  assert.match(words(results.find('dir-price')),/From ₹475\s+\+ ₹24 fee/);
  pager.firstElementChild.click();
  assert.deepEqual(calls[2].input,{cursor:'next'});
  calls[2].resolve({coaches:[{...listing,id:'second',price:200}],fees:detail.fees});
  await setImmediate();
  assert.equal(root.find('dir-beta').hidden,true);
  assert.match(words(results.lastElementChild.find('dir-price')),/From ₹200\s+\+ ₹10 fee/);
});

async function openCoach(data=detail,options={}) {
  const view=directory({initialCoach:listing,initialKind:'session',...options});
  view.calls[0].resolve(catalog);
  await setImmediate();
  if (!options.initialDetail) {
    assert.equal(view.calls[1].action,'detail');
    view.calls[1].resolve(data);
    await setImmediate();
  }
  return view;
}

test('direct coach page uses the published copy and quoted session, then returns to Explore',async ()=>{
  let back=0;
  const {root,calls}=await openCoach(detail,{initialCoach:{...listing,bio:'outdated'},onExplore:()=>back++});
  const page=root.find('carbon-coach');
  assert.equal(words(page.find('pp-kicker')),'Coach');
  assert.equal(words(page.find('pp-bio')),profile.bio);
  assert.equal(words(page.find('pp-record')),'Aim & mechanics\nImmortal 3 peak');
  assert.match(words(page),/Verified.*24 sessions completed/s);
  assert.match(words(page),/Coaching offers.*1 recording · Feedback in 2 days.*1-on-1 session · 60 min.*Free during beta/s);
  assert.doesNotMatch(words(page),/₹|service fee|Pro player|outdated/);
  assert.equal(page.find('pp-offers').children[1].firstElementChild.checked,true);
  page.find('pp-cta').click();
  assert.equal(calls[2].action,'detail');
  calls[2].resolve(detail);
  await setImmediate();
  assert.ok(root.find('carbon-booking'));
  assert.equal(root.find('bk-time').firstElementChild.value,String(detail.slots[0]));
  root.find('dir-back').click();
  calls[3].resolve(detail);
  await setImmediate();
  root.find('pp-back').click();
  assert.equal(back,1);
  assert.ok(!calls.some(c=>c.action==='request'));
});

test('coach session checks fresh availability, waitlist and untimed review booking independently',async ()=>{
  const {root,calls}=await openCoach(detail,{user:{username:'Zoya'}});
  root.find('pp-cta').click();
  root.find('pp-cta').click();
  assert.equal(calls.length,3);
  calls[2].resolve({...detail,slots:[],fullyBooked:true});
  await setImmediate();
  assert.match(words(root.find('pro-update')),/Availability changed/);
  assert.equal(root.find('pp-cta').disabled,true);
  const wait=root.find('pp-outline');
  assert.equal(words(wait),'Join waitlist');
  wait.click();
  assert.equal(calls[3].action,'waitlist_join');
  calls[3].resolve({waitlisted:true});
  await setImmediate();
  assert.equal(words(wait),'Leave waitlist');
  const radio=root.find('pp-offers').firstElementChild.firstElementChild;
  radio.checked=true;
  radio.dispatchEvent(new Event('change'));
  assert.match(words(root.find('pp-opening')),/No time slot needed/);
  assert.equal(root.find('pp-cta').disabled,false);
  root.find('pp-cta').click();
  calls[4].resolve({...detail,slots:[]});
  await setImmediate();
  assert.match(words(root.find('carbon-booking')),/Share your gameplay/);
  assert.equal(root.find('bk-times'),undefined);
});

test('coach reviews use the first page before paging, retain literal text and retry failed reads',async ()=>{
  const reviews=[{tag:'Zoya',rating:5,text:'My drill'},{tag:'Aman',rating:4,text:'<img> practice'}];
  const {root,calls}=await openCoach({...detail,reviewCount:3,reviews,rating:4.7,nextReview:'cursor'});
  const section=root.find('pp-reviews');
  const more=section.find('pp-link');
  assert.equal(section.open,true);
  assert.match(words(section),/Zoya/);
  assert.doesNotMatch(words(section),/Aman/);
  more.click();
  assert.match(words(section),/<img> practice/);
  assert.equal(calls.length,2);
  more.click();
  assert.deepEqual(calls[2].input,{coachId:'mira',reviewCursor:'cursor'});
  calls[2].reject(new Error('Offline'));
  await setImmediate();
  assert.equal(words(section.find('pp-error')),'Offline');
  more.click();
  calls[3].resolve({reviews:[{tag:'Sam',rating:5,text:'Clear'}]});
  await setImmediate();
  assert.equal(section.find('ul').children.length,3);
  assert.equal(more.hidden,true);
  assert.match(words(document.activeElement),/Sam/);
});

test('a changed coach offer needs another decision and a fresh Pro decision switches profiles',async ()=>{
  const {root,calls}=await openCoach();
  root.find('pp-cta').click();
  calls[2].resolve({...detail,offers:[{...session,revision:2}]});
  await setImmediate();
  assert.match(words(root.find('pro-update')),/offer changed/);
  root.find('pp-cta').click();
  calls[3].resolve({...detail,profile:{...profile,pro:true,verified:false},offers:[{...session,revision:2}]});
  await setImmediate();
  assert.equal(root.find('carbon-coach'),undefined);
  assert.equal(words(root.find('pp-kicker')),'Pro player');
  assert.match(words(root.find('carbon-pro')),/Play with Mira.*₹499/s);
  assert.doesNotMatch(words(root),/Verified/);
});

test('slot notices reuse public detail and a coach cannot book or report their own page',async ()=>{
  let edited;
  const {root,calls}=await openCoach(detail,{initialDetail:detail,initialCoach:null,user:{username:'Mira'},
    openApplication:tab=>{edited=tab;}});
  assert.equal(calls.length,1);
  assert.equal(root.find('safety'),undefined);
  assert.equal(words(root.find('pp-cta')),'Edit availability');
  root.find('pp-cta').click();
  assert.equal(edited,'availability');
});

test('guest sign-in rechecks recording order capacity without sending a request',async ()=>{
  const pendingBooking={id:recording.id,revision:recording.revision,slot:null};
  const {root,calls}=await openCoach({...detail,ordersFull:true},{pendingBooking,user:{username:'Zoya'}});
  assert.equal(root.find('carbon-booking'),undefined);
  assert.equal(root.find('pp-cta').disabled,true);
  assert.match(words(root.find('pp-opening')),/Full/);
  assert.equal(calls.length,2);
});

test('waitlist sign-in preserves the selected session and restores filters with one game list',async ()=>{
  const origin={filters:{game:'valorant',language:'English, Hindi'},query:'Mir'};
  const listedReview={...listing,price:recording.price};
  let resume;
  const guest=await openCoach({...detail,slots:[]},{initialCoach:listedReview,initialKind:'',
    signInToBook:(_,selection)=>{resume=selection;}});
  const live=guest.root.find('pp-offers').lastElementChild.firstElementChild;
  live.checked=true;
  live.dispatchEvent(new Event('change'));
  guest.root.find('pp-outline').click();
  assert.deepEqual(resume,{profileOnly:true,id:session.id});
  cleanup();
  const {root,calls}=await openCoach({...detail,slots:[]},{initialCoach:listedReview,initialKind:'',
    directoryReturn:origin,pendingBooking:resume,user:{username:'Zoya'}});
  assert.equal(root.find('pp-offers').lastElementChild.firstElementChild.checked,true);
  assert.equal(root.find('pp-waitlist').hidden,false);
  assert.equal(calls.length,2,'no automatic join or booking');
  root.find('pp-back').click();
  assert.deepEqual(calls[2].input,origin.filters);
  calls[2].resolve({coaches:[listing],fees:detail.fees});
  await setImmediate();
  assert.equal(root.find('dir-search').lastElementChild.value,'Mir');
  assert.equal(root.find('dir-games').childElementCount,2);
  assert.equal(calls.filter(c=>c.action==='games').length,1);
});

test('opening from directory retries failure, restores the selected card and ignores a late response',async ()=>{
  const {root,calls,results}=directory();
  calls[0].resolve({coaches:[listing]});
  await setImmediate();
  const card=results.firstElementChild.firstElementChild;
  card.click();
  calls[1].reject(new Error('Offline'));
  await setImmediate();
  assert.equal(root.find('ds-error').textContent,'Offline');
  root.find('Try again').click();
  calls[2].resolve(detail);
  await setImmediate();
  root.find('pp-cta').click();
  root.find('pp-back').click();
  calls[3].resolve(detail);
  await setImmediate();
  assert.equal(root.find('dir-grid'),results);
  assert.equal(document.activeElement,card);
  assert.equal(root.find('carbon-booking'),undefined);
});
