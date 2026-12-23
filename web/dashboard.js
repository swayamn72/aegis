import {loadTraining, saveTraining, marketAPI} from './storage.js';
import {goals} from './app.js';
import {pose, showGoals, showCoaches, icon, nextAction, weekSummary} from './home.js';
import {dayKey, weekDays, greeting, clockLabel} from './planner.js';
import {setReminder, reminderHint} from './reminders.js';
import {createAssignment, encodeAssignment, decodeAssignment} from './homework.js';
import {openTraining, roll, snapshot, changePlan, toggleTask, addHomework, focuses} from './training.js';
import {openChat} from './chat.js';
import {enter,wave,cheer} from './motion.js';
import {tap,success} from './haptics.js';
import {canAlert,alertsOn,turnOn,turnOff,renewAlerts,onAlertTap} from './push.js';

const $ = id => document.getElementById(id);
const sheet = $('sheet');
let state, profile, view = 'home', cloud, saving = false;
let leaveMarket, leaveHome, openProfile, sessions=[];

function node(tag, text, cls) {
  const el = document.createElement(tag);
  el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function action(label, handler, cls) {
  const el = node('button',label,cls);
  el.onclick = handler;
  return el;
}
function warn(error) {
  const target = sheet.open ? $('sheet-error') : $('notice');
  target.textContent = error.message || 'Could not save your changes. Try again.';
  target.scrollIntoView({block:'nearest'});
}
function modal(title, template) {
  $('sheet-heading').textContent = title;
  $('sheet-error').textContent = '';
  const body = $('sheet-body');
  body.classList.toggle('profile-menu',template==='profile-menu');
  body.replaceChildren();
  if (template) body.append($(template).content.cloneNode(true));
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
  return body;
}
const heading = () => $('home').querySelector(':scope > :not([hidden]) h1');
// A slow save may finish after its sheet was dismissed. Leave any newer sheet open.
function closeSheet(from) {
  if (!from.isConnected) return;
  sheet.close();
  if (document.activeElement===document.body) heading()?.focus({preventScroll:true});
}
function edit(title, template, submit) {
  const form = modal(title,template).querySelector('form');
  form.onsubmit = async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    $('sheet-error').textContent = '';
    try {
      await submit(form.elements);
      closeSheet(form);
    }
    catch (error) { warn(error); }
    finally { button.disabled = false; }
  };
  return form.elements;
}

// Stage a change against a copy. A failed write leaves the last good view intact.
async function commit(change) {
  if (saving) throw new Error('Saving the last change. Try again in a moment.');
  if (state.today.key !== dayKey()) {
    refresh();
    throw new Error('A new day has started. Check today’s plan and retry.');
  }
  const copy = JSON.parse(JSON.stringify(state));
  change(copy);
  $('training-save').textContent='Saving…';
  try {
    saving = saveTraining(copy);
    await saving;
    state = copy;
    $('training-save').textContent='Saved';
    $('notice').textContent = '';
    draw();
  } catch (error) {
    $('training-save').textContent='Change not saved';
    if (error instanceof TypeError) throw new Error('Could not connect. Your previous plan is intact. Reconnect and retry.');
    throw error;
  } finally { saving = false; }
}
function mark() {
  const tick = node('span','','mark');
  tick.append(icon('check'));
  return tick;
}

function checked(text, done, handler) {
  const row = action('',handler,'task');
  row.setAttribute('aria-pressed',String(done));
  row.append(mark(),node('strong',text));
  return row;
}

async function toggle(row, change) {
  try {
    const parent = row.parentElement;
    const selector = row.dataset.task ? '[data-task="'+row.dataset.task+'"]' :
      row.dataset.homeTask ? '[data-home-task="'+row.dataset.homeTask+'"]' : '.task';
    const reached=()=>{const {weekCount,settings}=snapshot(state);return weekCount>=settings.days;};
    const before=reached();
    await commit(change);
    const current = parent.querySelector(selector);
    if (current?.getAttribute('aria-pressed')==='true') {
      current.classList.add('just-done');
      if (!before && reached()) {
        success();
        if (view==='week') {
          $('week-guide').scrollIntoView({block:'nearest'});
          cheer($('week-guide').querySelector('img'));
        } else if (view==='home') cheer($('buddy'));
      } else tap();
    }
    if (document.activeElement===document.body) current?.focus({preventScroll:true});
  } catch(error) { warn(error); }
}

function drawTasks({settings, tasks}) {
  const count = tasks.filter(t => t.done).length;
  $('plan-info').textContent = focuses[settings.focus] + ' · ' + settings.minutes + ' min' +
    (Object.keys(state.today.changes).length ? ' · Today only' : '');
  $('tasks').replaceChildren(...tasks.map(task => {
    const row = checked(task.title, task.done, () => toggle(row,s => toggleTask(s,task.id)));
    row.dataset.task = task.id;
    row.append(node('time',clockLabel(task.start)),node('small',task.minutes+' min'),node('span',task.detail,'detail'));
    return row;
  }));
  $('day-meter').max = tasks.length;
  $('day-meter').value = count;
  $('day-summary').textContent = count + ' of ' + tasks.length + ' done';
  const next = tasks.find(t=>!t.done);
  $('nudge').hidden=!count || !next;
  $('nudge').textContent = next ? 'Up next, ' + next.title.toLowerCase() + ' for ' + next.minutes + ' minutes.' : '';
}

function dayCount({weekCount,settings}) {
  return weekCount+' of '+settings.days+(settings.days===1?' day':' days');
}

function weekMeter(id, {weekCount,settings}) {
  $(id).max=settings.days;
  $(id).value=weekCount;
}

function drawWeek(data) {
  const {weekCount, settings, tasks} = data;
  drawTasks(data);
  weekMeter('week-meter',data);
  const keys = weekDays();
  const minutes = keys.reduce((sum,k)=>sum+(state.log[k]?.minutes || 0),0);
  $('week-info').textContent = dayCount(data) + ' · ' + minutes + ' min logged';
  const history = $('history');
  history.replaceChildren(node('h2','Activity this week'));
  const today=dayKey();
  $('days').replaceChildren(...keys.map(key => {
    const date = new Date(key+'T12:00:00');
    const entry = state.log[key];
    const status = entry?.complete ? 'Complete' : entry?.minutes ? 'In progress' :
      key===today && tasks.length ? 'Planned' : key<today ? 'No activity' : '';
    const el = node('div',date.toLocaleDateString('en',{weekday:'short'}),key===today?'current':'');
    el.setAttribute('aria-label',key+' '+status);
    if (key===today) el.setAttribute('aria-current','date');
    const day = node('span',date.getDate(),entry?.complete?'trained':entry?.minutes?'partial':'');
    if (entry?.complete) day.replaceChildren(icon('check'));
    el.append(day);
    if (key<=today) {
      const row = node('p',date.toLocaleDateString('en',{weekday:'long'}));
      row.append(node('span',entry?.minutes ? status+' · '+entry.minutes+' min' : status));
      history.append(row);
    }
    return el;
  }));
  const goal = state.week.goal;
  const note = goal ? checked(goal,state.week.done,()=>toggle(note,s=>{s.week.done=!s.week.done;})) :
    action('Add a personal goal', editWeek, 'text-link');
  if (!goal) note.prepend(icon('plus'));
  $('weekly-note').replaceChildren(note);
  const met=weekCount>=settings.days;
  const guide=$('week-guide');
  guide.hidden=!met && tasks.some(t=>!t.done);
  if (!guide.hidden) {
    guide.querySelector('img').src=met?'./aegi-cheer.webp':'./aegi-sleep.webp';
    guide.querySelector('p').textContent=met?'Nice work! You reached your weekly goal.':'Time for a well-earned break.';
  }
}

function due(item) {
  const label = !item.done && item.due < dayKey() ? 'Overdue' : 'Due';
  return '@'+item.coach+' · '+item.minutes+' min · '+label+' '+item.due;
}
function showWork(item) {
  const body = modal(item.created ? 'Share homework':'Assignment');
  body.append(node('h3',item.title),node('p',due(item)), node('p',item.notes,'notes'));
  if (item.created) {
    const code = node('textarea','','ds-input');
    code.readOnly = true;
    code.rows = 3;
    code.value = encodeAssignment(item);
    code.setAttribute('aria-label','Homework code');
    const copy = action('Copy code',async () => {
      try {
        await navigator.clipboard.writeText(code.value);
        copy.textContent = 'Copied';
      } catch {
        code.focus();
        code.select();
        copy.textContent = 'Select and copy the code above';
      }
    },'ds-btn primary');
    body.append(node('p','Send this code privately. Anyone with it can read the assignment.'),code,copy);
  } else {
    const change = action(item.done ? 'Mark incomplete':'Mark as done',async () => {
      try {
        const done=!item.done;
        await commit(s=>{s.homework.find(h=>h.id===item.id).done=done;});
        if (done) tap();
        closeSheet(change);
      } catch(error) { warn(error); }
    },'ds-btn primary');
    body.append(change);
  }
  const remove = action('Remove assignment', () => {
    remove.textContent='Confirm removal';
    remove.onclick=async event => {
      if (event.detail>1) return; // A double-click must not confirm its own prompt.
      try {
        await commit(s=>{s.homework=s.homework.filter(h=>h.id!==item.id);});
        closeSheet(remove);
      } catch (error) { warn(error); }
    };
  },'remove');
  body.append(remove);
}

function drawWork({homework}) {
  function entry(item) {
    const row = action('',()=>showWork(item),'assignment');
    if (!item.created) {
      row.classList.toggle('done',item.done);
      row.append(mark());
      if (item.done) row.setAttribute('aria-label','Completed · '+item.title+' · '+due(item));
    }
    const copy=node('span','','assignment-copy');
    copy.append(node('strong',item.title),node('small',due(item)));
    row.append(copy,icon('chevron-right'));
    return row;
  }
  const coach = profile.goal === 'teach';
  const created = state.homework.filter(h=>h.created);
  $('create-work').hidden = !coach;
  $('created').replaceChildren();
  if (created.length) $('created').append(node('h2','Created by you'), ...created.map(entry));
  const add=$('import-work');
  $('assignments').replaceChildren(...homework.map(entry));
  $('work-panel').querySelector('.heading').append(add);
  add.classList.toggle('ds-btn',!homework.length);
  add.classList.toggle('primary',!homework.length);
  if (!homework.length) {
    const empty = node('div','','empty ds-aegi');
    const image=node('img');
    image.src='./aegi-think.webp';
    image.alt='Aegi';
    empty.append(image,node('h2','No homework yet'),node('p','Add a code from your coach to track your next assignment.'),add);
    $('assignments').append(empty);
  }
}

function chooseGoal(value) {
  if (value==='coach') return go('coaches');
  if (value==='teach') return go('coaches',{start:'apply'});
  if (value==='teammates') return go('coaches',{start:'teammates',teams:{onMatchBack:()=>go('home')}});
  if (value==='pro') return go('coaches',{start:'pro'});
}

function greet() {
  $('welcome').textContent=greeting(profile);
  const src=pose(profile.mascot);
  if ($('buddy').getAttribute('src')!==src) $('buddy').src=src;
}

function showNext(data) {
  const next=nextAction(profile,data,sessions);
  $('next-label').textContent=next.label;
  $('next-title').textContent=next.title;
  $('next-detail').textContent=next.detail;
  const button=$('next-action-button');
  button.querySelector('span').textContent=next.button;
  button.onclick=()=>{
    if (next.to==='profile') return openProfile();
    if (next.to==='sessions') return go('coaches',{start:'sessions'});
    go(next.to);
    if (next.assignment) showWork(next.assignment);
  };
}

function drawHome(data) {
  greet();
  const {tasks,settings}=data;
  const count=tasks.filter(task=>task.done).length;
  $('training-focus').textContent=focuses[settings.focus]+' · '+settings.minutes+' min';
  $('training-count').textContent=count+' of '+tasks.length+' done';
  $('training-meter').max=tasks.length;
  $('training-meter').value=count;
  $('training-tasks').replaceChildren(...tasks.map(task=>{
    const row=checked(task.title,task.done,()=>toggle(row,s=>toggleTask(s,task.id)));
    row.dataset.homeTask=task.id;
    row.append(node('small',task.minutes+' min'));
    return row;
  }));
  $('reminder-time').textContent='Reminders · '+(state.reminder?clockLabel(state.reminder):'Off');
  showNext(data);
  weekMeter('strip-meter',data);
  const {done,remaining,open,completed}=weekSummary(state,data);
  $('strip-days').textContent=dayCount(data);
  const planned=data.tasks.length;
  $('strip-training').textContent=done+(done===1?' activity':' activities')+' done · '+(planned-remaining)+' of '+planned+' today';
  $('strip-work').textContent='Homework · '+open+' open · '+completed+' done';
}

function enterHome() {
  const clear=showCoaches($('new-coaches'),marketAPI,()=>go('coaches'));
  let active=true;
  sessions=[];
  marketAPI('me').then(user=>{
    renewAlerts(marketAPI,user?.adult===false?null:user?.username).catch(()=>{}); // Try again next launch.
    if (active && user && user.adult!==false) return marketAPI('mine');
  }).then(data=>{
    if (!active || !Array.isArray(data?.requests)) return;
    sessions=data.requests.map(({status,offer_kind,slot,title,incoming,coach,player})=>
      ({status,offer_kind,slot,title,incoming,coach,player}));
    showNext(snapshot(state));
  }).catch(()=>{}); // Local training still works without the marketplace.
  return ()=>{active=false;sessions=[];clear();};
}

function draw() {
  const data = snapshot(state);
  $('home').dataset.view = view;
  document.querySelectorAll('.topline nav [data-view]').forEach(button=>{
    if (button.dataset.view===view) {
      button.setAttribute('aria-current','page');
      document.title='Aegis · '+(view==='home'?'Training':button.textContent.trim());
    } else button.removeAttribute('aria-current');
  });
  $('discovery').hidden=view!=='home';
  $('week-panel').hidden=view!=='week';
  $('work-panel').hidden=view!=='work';
  $('ask').hidden=view!=='chat';
  $('profile').textContent=profile.handle.slice(0,2).toUpperCase();
  $('profile').title='@'+profile.handle;
  $('profile').setAttribute('aria-label','My profile, @'+profile.handle);
  $('alerts').classList.toggle('active',!!state.reminder);
  if (view==='home') drawHome(data);
  if (view==='week') drawWeek(data);
  if (view==='work') drawWork(data);
}

function refresh() {
  if (!state || $('home').hidden || saving) return;
  if (state.today.key!==dayKey()) {
    sheet.close();
    roll(state);
    draw();
    $('ask').replaceChildren();
    if (view==='chat') startChat();
  } else if (view==='home') {
    greet();
    if (sessions.length) showNext(snapshot(state));
  }
}

function startChat() {
  const body=$('ask');
  // Keep in-flight replies and the selected conversation when changing tabs.
  if (body.firstChild) return;
  body.replaceChildren($('chat-panel').content.cloneNode(true));
  openChat({body, commit, get:()=>state, cloud, warn});
}

function go(to,options) {
  refresh();
  leaveMarket?.();
  leaveMarket=undefined;
  leaveHome?.();
  leaveHome=undefined;
  $('market').hidden=to!=='coaches' && to!=='staff';
  $('market').setAttribute('aria-label',to==='staff'?'Staff':'Coaches');
  view=to;
  if (to==='home') leaveHome=enterHome();
  if (to==='staff') {
    document.title='Aegis - Staff';
    const root=node('div');
    $('market').replaceChildren(root);
    leaveMarket=()=>root.remove();
    import('./staff.js').then(({mountStaff})=>{
      if (root.isConnected && view==='staff' && !$('home').hidden) mountStaff(root,marketAPI);
    }).catch(warn);
  }
  if (to==='coaches') {
    const root=node('div');
    root.append(node('p','Opening coaches…','ds-skeleton'));
    if (options?.start==='pro') root.dataset.directory='pro';
    $('market').replaceChildren(root);
    import('./market.js').then(({mountMarket})=>{
      if (!root.isConnected || view!=='coaches' || $('home').hidden) return;
      const unmount=mountMarket(root,profile,options);
      leaveMarket=unmount;
    }).catch(warn);
  }
  draw();
  if (to==='chat') startChat();
  // The marketplace animates its own first screen once it has loaded.
  enter(['discovery','week-panel','work-panel','ask'].map($).filter(el=>!el.hidden));
  if (to==='home') wave($('buddy'));
  heading()?.focus({preventScroll:true});
  window.scrollTo(0,0);
}

function profileMenu() {
  modal('@'+profile.handle,'profile-menu');
  $('player-profile').onclick=()=>{sheet.close();openProfile();};
  const account=$('manage-account');
  const signOut=$('sign-out');
  account.onclick=()=>{sheet.close();go('coaches',{start:'account'});};
  signOut.onclick=()=>{sheet.close();go('coaches',{start:'logout'});};
  marketAPI('me').then(user=>{
    if (!account.isConnected) return;
    account.querySelector('span').textContent=user?'Manage account':'Sign in';
    signOut.hidden=!user;
    if (user?.staff && !window.Capacitor?.isNativePlatform?.()) {
      const staff=$('staff-tools');
      staff.hidden=false;
      staff.onclick=()=>{sheet.close();go('staff');};
    }
  }).catch(()=>{}); // The account link can still open the marketplace error or retry flow.
}

function editWeek() {
  const fields = edit('Weekly goals','goal-form',async f=>{
    await commit(s=>{
      s.settings.days=f.days.valueAsNumber;
      if (s.week.goal!==f.goal.value.trim()) s.week.done=false;
      s.week.goal=f.goal.value.trim();
    });
  });
  fields.days.value=state.settings.days;
  fields.goal.value=state.week.goal;
}
$('edit-week').onclick=editWeek;
$('plan-shortcut').onclick=$('edit-plan').onclick=()=>{
  const fields=edit('Edit training plan','plan-form',async f=>{
    await commit(s=>changePlan(s,{start:f.start.value,minutes:f.minutes.valueAsNumber,focus:f.focus.value},f.once.checked));
  });
  const settings=snapshot(state).settings;
  for (const name of ['start','minutes','focus']) fields.namedItem(name).value=settings[name];
  fields.once.checked=Object.keys(state.today.changes).length>0;
};
$('reminder-shortcut').onclick=$('alerts').onclick=()=>{
  const fields=edit('Notifications','reminder-form',async f=>{
    const value=f.enabled.checked ? f.time.value : null;
    const previous=state.reminder;
    try {
      await setReminder(value,true);
      await commit(s=>{s.reminder=value;});
    } catch(error) {
      await setReminder(previous).catch(()=>{});
      throw error;
    }
  });
  fields.enabled.checked=!!state.reminder;
  fields.time.value=state.reminder||state.settings.start;
  fields.time.disabled=!state.reminder;
  fields.enabled.onchange=()=>{fields.time.disabled=!fields.enabled.checked;};
  $('sheet-body').querySelector('form p').textContent=reminderHint;
  showAlertSwitch().catch(()=>{}); // Training reminders still work without the marketplace.
};

async function showAlertSwitch() {
  const section=$('alert-settings');
  const toggle=$('alert-switch');
  const user=await marketAPI('me');
  if (!user || user.adult===false) return;
  const options=await marketAPI('push_options');
  if (!await canAlert(options)) return;
  toggle.checked=await alertsOn(user.username);
  toggle.onchange=async ()=>{
    toggle.disabled=true;
    $('sheet-error').textContent='';
    try {await (toggle.checked?turnOn(marketAPI,options,user.username):turnOff(marketAPI));}
    catch(error) {warn(error);}
    toggle.checked=await alertsOn(user.username);
    toggle.disabled=false;
  };
  section.hidden=false;
}

function openAlert(target) {
  // Alerts about teammates open the Inbox. Recruit has its own start.
  const start=target==='teammates'?'inbox':target==='team_chats'?'chats':'sessions';
  if ($('home').classList.contains('browsing')) {
    document.dispatchEvent(new CustomEvent('aegis-open',{detail:start}));
  } else if (state && !$('home').hidden) {
    if (sheet.open) sheet.close();
    go('coaches',{start});
  } else sessionStorage.setItem('aegis.open',start);
}
onAlertTap(openAlert);
function importWork() {
  edit('Add coach homework','import-form',async fields=>{
    const item=decodeAssignment(fields.code.value);
    const body=modal('Preview homework');
    const accept=action('Accept assignment',async ()=>{
      try {
        await commit(s=>addHomework(s,item,false));
        closeSheet(accept);
      } catch(error) {warn(error);}
    },'ds-btn primary');
    body.append(node('h3',item.title),node('p',due(item)),node('p',item.notes,'notes'),
      node('p','Coach tags are unverified. Accept only codes you trust.'),accept);
  });
}
$('import-work').onclick=importWork;
$('create-work').onclick=()=>{
  const fields=edit('New assignment','assignment-form',async f=>{
    const item=createAssignment({coach:profile.handle,title:f.namedItem('title').value,
      due:f.due.value,minutes:f.minutes.valueAsNumber,notes:f.notes.value});
    await commit(s=>addHomework(s,item,true));
    if (f.notes.isConnected) showWork({...item,created:true});
  });
  fields.due.min=dayKey();
  fields.due.value=dayKey();
};

$('dismiss').onclick=()=>sheet.close();
sheet.onclose=()=>{if (!sheet.open) $('sheet-body').replaceChildren();};
document.querySelectorAll('button[data-view]').forEach(b=>{b.onclick=()=>go(b.dataset.view);});
setInterval(refresh,30000);
document.addEventListener('visibilitychange',refresh);
document.addEventListener('aegis-back',event=>{
  if ($('home').hidden) return;
  const dialog=[...document.querySelectorAll('dialog[open]')].at(-1);
  const back=[...document.querySelectorAll('#home button')].find(b=>b.getClientRects().length &&
    (b.classList.contains('back') || b.querySelector('use[href="#i-arrow-left"]')));
  if (dialog) {
    if (dialog.dispatchEvent(new Event('cancel',{cancelable:true}))) dialog.close();
  } else if (back) back.click();
  else if (view!=='home') go('home');
  else return;
  event.preventDefault();
});

// Google sign-in returns to /?google=<ticket>. Keep the ticket for this tab only and
// take it out of the address bar and history.
const googleReturn=new URLSearchParams(location.search).get('google');
if (googleReturn) {
  sessionStorage.setItem('aegis.google.ticket',googleReturn);
  history.replaceState(null,'',location.pathname+location.hash);
}
const alertTarget=new URLSearchParams(location.search).get('open');
if (alertTarget) {
  openAlert(alertTarget);
  history.replaceState(null,'',location.pathname+location.hash);
}
document.addEventListener('aegis-google',()=>{
  if (state && !$('home').hidden) go('coaches',{start:'google'});
});

export async function openHome(saved, onProfile, reloadProfile) {
  profile=saved;
  $('ask').replaceChildren();
  $('onboarding').hidden=true;
  $('home').hidden=false;
  $('home').setAttribute('aria-busy','true');
  $('notice').replaceChildren(node('p','Opening Aegis…','ds-skeleton'));
  openProfile=()=>{leaveHome?.();leaveMarket?.();onProfile();};
  $('profile').onclick=()=>state ? profileMenu() : openProfile();
  try {
    // Load only after a pending save settles, or its older copy would replace the loaded plan.
    if (saving) await Promise.resolve(saving).catch(()=>{});
    if (reloadProfile && !await reloadProfile()) return;
    const doc=await loadTraining();
    cloud=doc.cloud;
    state=openTraining(doc.data,profile);
    $('training-save').textContent=window.Capacitor?.isNativePlatform?.()?'On this device':
      doc.data?'Saved progress':'New plan';
    $('notice').textContent='';
    $('home').removeAttribute('aria-busy');
    $('home').classList.remove('failed');
    showGoals($('goals'),goals,profile.goal,chooseGoal);
    if (reloadProfile && view==='coaches') draw();
    else if (sessionStorage.getItem('aegis.google.ticket')) go('coaches',{start:'google'});
    else if (sessionStorage.getItem('aegis.open')) go('coaches',{start:sessionStorage.getItem('aegis.open')});
    else go('home');
    sessionStorage.removeItem('aegis.open');
    // This browser may not allow reminders another device turned on. Changing the switch reports it.
    try {await setReminder(state.reminder);} catch {}
  } catch (error) {
    state=null;
    $('home').removeAttribute('aria-busy');
    $('home').classList.add('failed');
    $('notice').replaceChildren(node('p','Could not load training. Your saved progress is untouched.'),
      action('Try again',()=>openHome(saved,onProfile,reloadProfile),'outline'));
  }
}
