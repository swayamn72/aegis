import type {Assignment} from './homework';
import {dayKey, weekKey, weekDays, defaults, plan, type Focus, type Preferences, type Settings, type Task} from './planner';

export type Work = Assignment & {created: boolean; done: boolean};
export type ChatMessage = {role: 'user' | 'assistant'; content: string; change?: Partial<Settings>; source?: 'local' | 'claude' | 'fallback'; applied?: boolean};
export type Thread = {id: string; messages: ChatMessage[]};
export type State = {
  version: 1; settings: Settings; reminder: string | null; homework: Work[]; threads: Thread[]; cloud: boolean; profileDefaults: Settings;
  log: Record<string, {tasks: Record<string, number>; complete?: boolean; minutes?: number}>;
  week: {key: string; goal: string; done: boolean}; today: {key: string; changes: Partial<Settings>};
};
export type Snapshot = {tasks: (Task & {done: boolean})[]; settings: Settings; homework: Work[]; weekCount: number};

export const focuses: Record<Focus, string> = {mechanics:'Mechanics', teamwork:'Teamwork', decisions:'Decisions', review:'Review'};
export const maxChats = 3;
export const maxTurns = 6;
const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
const whole = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

export function checkedSettings({start, minutes, focus, days}: Settings): Settings {
  if (!clock.test(start) || !whole(minutes,10,180) || !Object.hasOwn(focuses,focus) || !whole(days,1,7)) {
    throw new Error('Check the time, duration, focus and weekly target.');
  }
  return {start, minutes, focus, days};
}

export function openTraining(record: State | null | undefined, profile: Preferences, date = new Date()): State {
  const initial = defaults(profile);
  const state = record ?? ({
    version:1, settings: initial, reminder:null, log:{}, homework:[], week:null,
    today:null, threads:[], cloud:false, profileDefaults:initial,
  } as unknown as State);
  if (state.version !== 1 || !state.log || !Array.isArray(state.homework) || !Array.isArray(state.threads)) {
    throw new Error('Could not read saved progress. Your records have been kept.');
  }
  // Carry profile edits through only where the player kept the suggested preference.
  for (const key of Object.keys(initial) as (keyof Settings)[]) {
    if (state.settings[key] === state.profileDefaults?.[key]) Object.assign(state.settings, {[key]: initial[key]});
  }
  state.profileDefaults = initial;
  checkedSettings(state.settings);
  roll(state, date);
  return state;
}

export function roll(state: State, date = new Date()) {
  const key = dayKey(date);
  if (state.today?.key !== key) {
    state.today = {key, changes:{}};
    state.threads = [];
    const cutoff = new Date(date);
    cutoff.setDate(cutoff.getDate() - 365);
    for (const old of Object.keys(state.log)) if (old < dayKey(cutoff)) delete state.log[old];
  }
  if (state.week?.key !== weekKey(date)) {
    state.week = {key:weekKey(date), goal:'', done:false};
  }
}

export function snapshot(state: State, date = new Date()): Snapshot {
  const settings = checkedSettings({...state.settings,...state.today.changes});
  const log: Record<string, number> = state.log[dayKey(date)]?.tasks ?? {};
  const tasks = plan(settings,date).map(task => ({...task, done:!!log[task.id]}));
  const weekCount = weekDays(date).filter(key => state.log[key]?.complete).length;
  const homework = state.homework.filter(item=>!item.created).sort((a,b) =>
    Number(a.done)-Number(b.done) || a.due.localeCompare(b.due));
  return {tasks, settings, homework, weekCount};
}

function reconcile(state: State, date: Date) {
  const entry = state.log[dayKey(date)];
  if (!entry) return;
  const {tasks} = snapshot(state,date);
  entry.complete = tasks.every(task => task.done);
  entry.minutes = Object.values(entry.tasks).reduce((a,b) => a+b,0);
}

export function toggleTask(state: State, id: string, date = new Date()) {
  const key = dayKey(date);
  const task = snapshot(state,date).tasks.find(t => t.id === id);
  if (!task) throw new Error('Check today’s plan and try again.');
  const entry = state.log[key] ??= {tasks:{}};
  if (task.done) delete entry.tasks[id];
  else entry.tasks[id] = task.minutes;
  reconcile(state,date);
}

export function changePlan(state: State, settings: Partial<Settings>, todayOnly = false, date = new Date()) {
  const next = checkedSettings({...snapshot(state,date).settings, ...settings});
  if (!todayOnly) {
    state.settings = next;
    state.today.changes = {};
  } else {
    const {days, ...changes} = next;
    state.settings.days = days;
    state.today.changes = changes;
  }
  reconcile(state,date);
}

export function addHomework(state: State, assignment: Assignment, created: boolean) {
  if (state.homework.some(item => item.id === assignment.id)) throw new Error('This assignment is already saved.');
  if (state.homework.length >= 100) throw new Error('Remove an old assignment before adding another.');
  state.homework.push({...assignment, created, done:false});
}

export function recordTurn(state: State, id: string, user: string, reply: {text: string; change?: Partial<Settings>; source?: ChatMessage['source']}) {
  let thread = state.threads.find(t=>t.id===id);
  if (!thread) {
    if (state.threads.length >= maxChats) throw new Error('You’ve used today’s three chats.');
    thread = {id, messages:[]};
    state.threads.push(thread);
  }
  if (thread.messages.length >= maxTurns*2) throw new Error('This chat is full.');
  thread.messages.push({role:'user',content:user}, {role:'assistant',content:reply.text,
    change:reply.change, source:reply.source});
}
