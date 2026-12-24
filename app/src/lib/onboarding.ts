import AsyncStorage from '@react-native-async-storage/async-storage';
import {useSyncExternalStore} from 'react';
import {characters, type Character} from '@/ui/mascot/characters';
import {API_URL} from './api';
import {tokenStore} from './tokens';

export const goalKinds = ['match_pack', 'session', 'weekly_plan', 'gameplay_review'] as const;
export type Goal = typeof goalKinds[number];
/** `game` is null until chosen; an empty slug means all games. */
export type Picks = {goal: Goal | null; game: string | null; gameName: string; companion: Character | null};
export type Draft = Picks & {step: number; solved: boolean};
/** `guest`: seen on this phone before signing up, so the next new account need not see it again. */
type Saved = {done: boolean; guest: boolean; muted: boolean; picks: Picks; draft: Draft | null};
type View = Saved & {status: 'loading' | 'ready'};

const KEY = 'aegis.onboarding';
export const noPicks: Picks = {goal: null, game: null, gameName: '', companion: null};
let view: View = {status: 'loading', done: false, guest: false, muted: false, picks: noPicks, draft: null};
const listeners = new Set<() => void>();
let queue: Promise<unknown> = Promise.resolve();

function readPicks(data: any): Picks {
  const game = typeof data?.game === 'string' && /^[a-z0-9-]{0,60}$/.test(data.game) ? data.game : null;
  return {
    goal: goalKinds.find(g => g === data?.goal) ?? null,
    game, gameName: game && typeof data.gameName === 'string' ? data.gameName.slice(0, 60) : '',
    companion: characters.find(c => c === data?.companion) ?? null,
  };
}
function readDraft(data: any): Draft | null {
  if (!data) return null;
  const picks = readPicks(data);
  // Never resume past a question that has no answer.
  const last = !picks.goal ? 0 : picks.game === null ? 1 : !picks.companion ? 2 : 4;
  const step = Number.isInteger(data.step) ? Math.min(Math.max(data.step, 0), last) : 0;
  return {...picks, step, solved: data.solved === true};
}
function show(next: Partial<View>) {
  view = {...view, ...next};
  listeners.forEach(tell => tell());
}
function save(next: Partial<Saved>) {
  show(next);
  const {status, ...record} = view;
  queue = queue.then(() => AsyncStorage.setItem(KEY, JSON.stringify(record))).catch(() => {});
}

/** People who used Aegis before this screen existed, or who are signed in, have nothing to set up. */
async function established() {
  const session = 'aegis.refresh.' + API_URL.replace(/[^A-Za-z0-9._-]/g, '_');
  const [token, training] = await Promise.all([tokenStore.get(session), AsyncStorage.getItem('aegis.profile')]);
  return !!token || !!training;
}
async function read() {
  try {
    const text = await AsyncStorage.getItem(KEY);
    let data: any = null;
    try {data = text && JSON.parse(text);} catch {}
    const record = {done: data?.done === true, guest: data?.guest === true, muted: data?.muted === true, picks: readPicks(data?.picks), draft: readDraft(data?.draft)};
    show({...record, status: 'ready', done: record.done || await established()});
    if (view.done && !record.done) save({draft: null});
  } catch {
    // Storage that can’t be read must never hold someone at the door.
    show({status: 'ready', done: true});
  }
}
let reading: Promise<void> | undefined;
export const load = () => reading ??= read();

function subscribe(tell: () => void) {
  listeners.add(tell);
  void load();
  return () => {listeners.delete(tell);};
}
export const useOnboarding = () => useSyncExternalStore(subscribe, () => view, () => view);
export const currentPicks = () => view.picks;
export const isMuted = () => view.muted;

export const saveDraft = (draft: Draft) => {if (!view.done) save({draft});};
export const savePicks = (picks: Partial<Picks>) => save({picks: {...view.picks, ...picks}});
export const setMuted = (muted: boolean) => save({muted});
export const finish = ({goal, game, gameName, companion}: Picks, guest: boolean) => save({done: true, guest, draft: null, picks: {goal, game, gameName, companion}});
/** Leaving early keeps what was already remembered, and any answers given so far on a first visit. */
export const skip = (picks: Picks, guest: boolean) => view.done ? undefined : finish(picks, guest);
/** Whether a just-created account should see the onboarding. This phone may have been set up by someone else. */
export function welcomeNewAccount() {
  const seen = view.guest;
  save(seen ? {guest: false} : {picks: noPicks, draft: null});
  return !seen;
}
