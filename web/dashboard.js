import {loadTraining, saveTraining, marketAPI} from './storage.js';
import {goals} from './app.js';
import {pose, showGoals, showCoaches} from './home.js';
import {dayKey, weekDays, greeting} from './planner.js';
import {setReminder, reminderHint} from './reminders.js';
import {createAssignment, encodeAssignment, decodeAssignment} from './homework.js';
import {openTraining, roll, snapshot, changePlan, toggleTask, addHomework, focuses} from './training.js';
import {openChat} from './chat.js';

const $ = id => document.getElementById(id);
const sheet = $('sheet');
let state, profile, view = 'home', cloud, saving = false;
let leaveMarket, leaveHome;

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
  body.replaceChildren();
  if (template) body.append($(template).content.cloneNode(true));
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
  return body;
}
function edit(title, template, submit) {
  const form = modal(title,template).querySelector('form');
  form.onsubmit = async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    $('sheet-error').textContent = '';
    try { await submit(form.elements); }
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
  saving = true;
  try {
    await saveTraining(copy);
    state = copy;
    $('notice').textContent = '';
    draw();
  } finally { saving = false; }
}
function checked(text, done, handler) {
  const row = action('',handler,'task');
  row.setAttribute('aria-pressed',String(done));
  const tick = node('span','','mark');
  tick.setAttribute('aria-hidden','true');
  row.append(tick,node('strong',text));
  return row;
}

function drawTasks({settings, tasks}) {
  const count = tasks.filter(t => t.done).length;
  $('plan-info').textContent = focuses[settings.focus] + ' · ' + settings.minutes + ' min' +
    (Object.keys(state.today.changes).length ? ' · Today only' : '');
  $('tasks').replaceChildren(...tasks.map(task => {
    const row = checked(task.title, task.done, () => commit(s => toggleTask(s,task.id)).catch(warn));
    row.dataset.task = task.id;
    row.append(node('time',task.start),node('small',task.minutes+' min'),node('span',task.detail,'detail'));
    return row;
  }));
  $('day-meter').max = tasks.length;
  $('day-meter').value = count;
  $('day-summary').textContent = count + ' of ' + tasks.length + ' done';
  const next = tasks.find(t=>!t.done);
  $('nudge').hidden=!count;
  $('nudge').classList.toggle('complete',!next);
  $('nudge').textContent = !next ? 'Training complete. Take a break and enjoy the win.' :
    'Up next, ' + next.title.toLowerCase() + ' for ' + next.minutes + ' minutes.';
}

function drawWeek({weekCount, settings}) {
  const keys = weekDays();
  const minutes = keys.reduce((sum,k)=>sum+(state.log[k]?.minutes || 0),0);
  $('week-info').textContent = weekCount + ' of ' + settings.days + ' days · ' + minutes + ' min logged';
  const history = $('history');
  history.replaceChildren(node('h3','Activity this week'));
  $('days').replaceChildren(...keys.map((key,i) => {
    const date = new Date(key+'T12:00:00');
    const entry = state.log[key];
    const status = entry?.complete ? 'Complete' : entry?.minutes ? 'In progress' : 'No activity';
    const el = node('div','MTWTFSS'[i],key===dayKey()?'current':'');
    el.setAttribute('aria-label',key+' '+status);
    const day = node('span',entry?.complete ? '✓' : date.getDate(),entry?.complete?'trained':entry?.minutes?'partial':'');
    el.append(day);
    if (key<=dayKey()) {
      const row = node('p',date.toLocaleDateString('en',{weekday:'long'}));
      row.append(node('span',entry?.minutes ? status+' · '+entry.minutes+' min' : status));
      history.append(row);
    }
    return el;
  }));
  const goal = state.week.goal;
  $('weekly-note').replaceChildren(goal ?
    checked(goal,state.week.done,()=>commit(s=>{s.week.done=!s.week.done;}).catch(warn)) :
    action('+  Add a personal goal', editWeek, 'text-link'));
}

function due(item) {
  const label = item.done ? 'Done' : item.due < dayKey() ? 'Overdue' : 'Due';
  return '@'+item.coach+' · '+item.minutes+' min · '+label+' '+item.due;
}
function showWork(item) {
  const body = modal(item.created ? 'Share homework':'Assignment');
  body.append(node('h3',item.title),node('p',due(item)), node('p',item.notes,'notes'));
  if (item.created) {
    const code = node('textarea','');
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
    },'primary');
    body.append(node('p','Send this code privately. Anyone with it can read the assignment.'),code,copy);
  } else {
    body.append(action(item.done ? 'Mark incomplete':'Mark as done',async () => {
      try {
        await commit(s=>{s.homework.find(h=>h.id===item.id).done=!item.done;});
        sheet.close();
      } catch(error) { warn(error); }
    },'primary'));
  }
  const remove = action('Remove assignment', () => {
    remove.textContent='Confirm removal';
    remove.onclick=async () => {
      try {
        await commit(s=>{s.homework=s.homework.filter(h=>h.id!==item.id);});
        sheet.close();
      } catch (error) { warn(error); }
    };
  },'remove');
  body.append(remove);
}

function drawWork({homework}) {
  function entry(item) {
    const row = action('',()=>showWork(item),'assignment');
    row.append(node('strong',item.title),node('span',due(item)));
    return row;
  }
  const coach = profile.goal === 'teach';
  const created = state.homework.filter(h=>h.created);
  $('create-work').hidden = !coach;
  $('created').replaceChildren();
  if (created.length) $('created').append(node('h3','Created by you'), ...created.map(entry));
  $('assignments').replaceChildren(...homework.map(entry));
  if (!homework.length) {
    const empty = node('div','','empty');
    empty.append(node('p',coach ? 'Create a drill and send the code to your player.' :
      'Have a code from your coach? Add it here to track your assignment.'));
    if (!coach) empty.append(action('Enter code', importWork,'outline'));
    $('assignments').append(empty);
  }
}

function chooseGoal(value) {
  if (value==='coach') return go('coaches');
  if (value==='teach') return go('coaches',{start:'apply'});
  if (value==='teammates') return go('coaches',{start:'teammates'});
  const body=modal('Coming soon');
  const image=node('img','','thinking');
  image.src='./aegi-think.webp';
  image.alt='Aegi';
  body.append(image,node('p','Aegi is still building practice with a pro. It’s coming soon.'),
    action('OK',()=>sheet.close(),'primary'));
}

function greet() {
  $('welcome').textContent=greeting(profile);
  const src=pose(profile.mascot);
  if ($('buddy').getAttribute('src')!==src) $('buddy').src=src;
}

function draw() {
  const data = snapshot(state);
  const home = view==='home';
  $('home').dataset.view = view;
  document.querySelectorAll('nav [data-view]').forEach(button=>{
    if (button.dataset.view===view) {
      button.setAttribute('aria-current','page');
      document.title='Aegis · '+button.textContent.trim();
    } else button.removeAttribute('aria-current');
  });
  $('salute').hidden=$('discovery').hidden=$('today-panel').hidden=!home;
  $('week-panel').hidden=view!=='week';
  $('work-panel').hidden=view!=='work';
  $('profile').textContent=profile.handle.slice(0,2).toUpperCase();
  $('profile').title='@'+profile.handle;
  $('alerts').classList.toggle('active',!!state.reminder);
  if (home) {
    greet();
    drawTasks(data);
  }
  if (view==='week') drawWeek(data);
  if (view==='work') drawWork(data);
}

function refresh() {
  if (!state || $('home').hidden || saving) return;
  if (state.today.key!==dayKey()) {
    sheet.close();
    roll(state);
    draw();
  } else if (view==='home') greet();
}
function go(to,options) {
  refresh();
  if (to==='chat') {
    openChat({modal, commit, get:()=>state, cloud, warn});
    return;
  }
  leaveMarket?.();
  leaveMarket=undefined;
  leaveHome?.();
  leaveHome=undefined;
  if (to==='home') leaveHome=showCoaches($('new-coaches'),marketAPI,()=>go('coaches'));
  $('market').hidden=to!=='coaches';
  if(to==='coaches'){
    const root=node('div','Opening coaches…');
    $('market').replaceChildren(root);
    import('./market.js').then(({mountMarket})=>{
      if (root.isConnected && view==='coaches' && !$('home').hidden) leaveMarket=mountMarket(root,profile,options);
    }).catch(warn);
  }
  view=to;
  draw();
  window.scrollTo(0,0);
}
function editWeek() {
  const fields = edit('Weekly goals','goal-form',async f=>{
    await commit(s=>{
      s.settings.days=f.days.valueAsNumber;
      if (s.week.goal!==f.goal.value.trim()) s.week.done=false;
      s.week.goal=f.goal.value.trim();
    });
    sheet.close();
  });
  fields.days.value=state.settings.days;
  fields.goal.value=state.week.goal;
}
$('edit-week').onclick=editWeek;
$('edit-plan').onclick=()=>{
  const fields=edit('Edit training plan','plan-form',async f=>{
    await commit(s=>changePlan(s,{start:f.start.value,minutes:f.minutes.valueAsNumber,focus:f.focus.value},f.once.checked));
    sheet.close();
  });
  const settings=snapshot(state).settings;
  for (const name of ['start','minutes','focus']) fields.namedItem(name).value=settings[name];
  fields.once.checked=Object.keys(state.today.changes).length>0;
};
$('alerts').onclick=()=>{
  const fields=edit('Daily reminder','reminder-form',async f=>{
    const value=f.enabled.checked ? f.time.value : null;
    const previous=state.reminder;
    try {
      await setReminder(value,true);
      await commit(s=>{s.reminder=value;});
      sheet.close();
    } catch(error) {
      await setReminder(previous).catch(()=>{});
      throw error;
    }
  });
  fields.enabled.checked=!!state.reminder;
  fields.time.value=state.reminder||state.settings.start;
  fields.time.disabled=!state.reminder;
  fields.enabled.onchange=()=>{fields.time.disabled=!fields.enabled.checked;};
  $('sheet-body').querySelector('p').textContent=reminderHint;
};
function importWork() {
  edit('Add coach homework','import-form',async fields=>{
    const item=decodeAssignment(fields.code.value);
    const body=modal('Preview homework');
    body.append(node('h3',item.title),node('p',due(item)),node('p',item.notes,'notes'),
      node('p','Coach tags are unverified. Accept only codes you trust.'),
      action('Accept assignment',async ()=>{
        try {
          await commit(s=>addHomework(s,item,false));
          sheet.close();
        } catch(error) {warn(error);}
      },'primary'));
  });
}
$('import-work').onclick=importWork;
$('create-work').onclick=()=>{
  const fields=edit('New assignment','assignment-form',async f=>{
    const item=createAssignment({coach:profile.handle,title:f.namedItem('title').value,
      due:f.due.value,minutes:f.minutes.valueAsNumber,notes:f.notes.value});
    await commit(s=>addHomework(s,item,true));
    showWork({...item,created:true});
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
  if (sheet.open) sheet.close();
  else if (view!=='home') go('home');
  else return;
  event.preventDefault();
});

export async function openHome(saved, onProfile, reloadProfile) {
  profile=saved;
  $('onboarding').hidden=true;
  $('home').hidden=false;
  $('home').setAttribute('aria-busy','true');
  $('notice').textContent='Opening Aegis…';
  $('profile').onclick=()=>{leaveHome?.();leaveMarket?.();onProfile();};
  try {
    if (reloadProfile && !await reloadProfile()) return;
    const doc=await loadTraining();
    cloud=doc.cloud;
    state=openTraining(doc.data,profile);
    $('notice').textContent='';
    $('home').removeAttribute('aria-busy');
    $('home').classList.remove('failed');
    showGoals($('goals'),goals,profile.goal,chooseGoal);
    if (reloadProfile && view==='coaches') draw();
    else {
      go('home');
      $('welcome').focus({preventScroll:true});
    }
    try {await setReminder(state.reminder);}
    catch (error) {warn(error);}
  } catch (error) {
    state=null;
    $('home').removeAttribute('aria-busy');
    $('home').classList.add('failed');
    $('notice').replaceChildren(node('p','Could not load training. Your saved progress is untouched.'),
      action('Try again',()=>openHome(saved,onProfile,reloadProfile),'outline'));
  }
}
