import AsyncStorage from '@react-native-async-storage/async-storage';
import {useSyncExternalStore} from 'react';
import {AppState} from 'react-native';
import {dayKey} from './planner';
import {readProfile, type Profile} from './profile';
import {setReminder} from './reminders';
import {readTimer, type Timer} from './timer';
import {openTraining, roll, type State} from './training';

const keys = {profile: 'aegis.profile', training: 'aegis.training', timer: 'aegis.training.timer'};
type View = {status: 'loading' | 'failed' | 'ready'; profile: Profile | null; state: State | null; timer: Timer | null};

let view: View = {status: 'loading', profile: null, state: null, timer: null};
let saved: State | null = null;
let started = false;
let queue: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();
const copy = <V,>(value: V): V => JSON.parse(JSON.stringify(value));
const show = (next: Partial<View>) => {
  view = {...view, ...next};
  listeners.forEach(tell => tell());
};
const parse = (text: string | null) => {
  try {return text ? JSON.parse(text) : null;} catch {return null;}
};

export async function load() {
  started = true;
  show({status: 'loading'});
  try {
    const [who, record, clock] = await Promise.all([keys.profile, keys.training, keys.timer].map(key => AsyncStorage.getItem(key)));
    const profile = readProfile(parse(who));
    // A damaged record must fail loudly here, never be replaced by a new plan.
    const state = profile && openTraining(record ? JSON.parse(record) : null, profile);
    const timer = readTimer(parse(clock));
    saved = state;
    show({status: 'ready', profile, state, timer: timer?.day === dayKey() ? timer : null});
    if (state?.reminder) setReminder(state.reminder).catch(() => {});
  } catch {show({status: 'failed'});}
}

/** Start the new day while the app stays open. */
function refresh() {
  if (!view.state || view.state.today.key === dayKey()) return;
  const state = copy(view.state);
  roll(state);
  show({state, timer: null});
}

function subscribe(tell: () => void) {
  listeners.add(tell);
  if (!started) void load();
  else refresh();
  const every = setInterval(refresh, 30_000);
  const app = AppState.addEventListener('change', now => {if (now === 'active') refresh();});
  return () => {
    listeners.delete(tell);
    clearInterval(every);
    app.remove();
  };
}
export const useTraining = () => useSyncExternalStore(subscribe, () => view, () => view);
export const current = () => view.state;

/** Shows the change at once and saves behind it. A failed save goes back to the last saved record. */
export async function commit(change: (state: State) => void) {
  if (!view.state) throw new Error('Set up your training first.');
  if (view.state.today.key !== dayKey()) {
    refresh();
    throw new Error('A new day has started. Check today’s plan and retry.');
  }
  const state = copy(view.state);
  change(state);
  show({state});
  await save(state);
}
function save(state: State) {
  const write = queue.then(async () => {
    try {
      await AsyncStorage.setItem(keys.training, JSON.stringify(state));
      saved = state;
    } catch {
      // A later change includes this one and will be saved next.
      if (view.state !== state) return;
      show({state: saved});
      throw new Error('Could not save your changes. Try again.');
    }
  });
  queue = write.catch(() => {});
  return write;
}

export async function saveProfile(input: Profile) {
  const profile = readProfile(input);
  if (!profile) throw new Error('Check your answers and try again.');
  // Keep an existing plan even when its profile was damaged. An unreadable one stops here, untouched.
  let state: State;
  try {
    const record = view.state ? null : await AsyncStorage.getItem(keys.training);
    state = openTraining(view.state ? copy(view.state) : record ? JSON.parse(record) : null, profile);
  } catch {throw new Error('Could not read saved progress. Your records have been kept.');}
  try {await AsyncStorage.setItem(keys.profile, JSON.stringify(profile));}
  catch {throw new Error('Could not save your changes. Try again.');}
  show({profile, state});
  await save(state);
}

export function setTimer(timer: Timer | null) {
  show({timer});
  (timer ? AsyncStorage.setItem(keys.timer, JSON.stringify(timer)) : AsyncStorage.removeItem(keys.timer)).catch(() => {});
}
