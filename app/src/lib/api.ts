import {Platform} from 'react-native';
import {tokenStore} from './tokens';

const configured = process.env.EXPO_PUBLIC_API_URL ?? 'https://16-179-232-219.sslip.io';
export const API_URL = Platform.OS === 'web' ? location.origin : configured;
export const SOCKET_URL = API_URL.replace(/^http/, 'ws') + '/api/live';

const OFFLINE = 'Could not reach Aegis. Check your connection and try again.';
const refreshKey = 'aegis.refresh.' + API_URL.replace(/[^A-Za-z0-9._-]/g, '_');
const signIns = new Set(['register', 'login', 'recover', 'google_register']);
const label = Platform.OS === 'ios' ? 'iPhone' : 'Android phone';

export class ApiError extends Error {
  constructor(message: string, readonly status = 0) {super(message);}
}

type Reply = {status: number; data: any};

async function send(action: string, input: object, bearer: string): Promise<Reply> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 15000);
  try {
    const res = await fetch(API_URL + (action === 'photo_save' ? '/api/photo' : '/api/market'), {
      method: 'POST',
      credentials: 'omit',
      headers: {
        'Content-Type': 'application/json',
        'x-aegis-client': 'native',
        ...(bearer ? {Authorization: 'Bearer ' + bearer} : {}),
      },
      body: JSON.stringify({...input, action}),
      signal: stop.signal,
    });
    return {status: res.status, data: await res.json().catch(() => null)};
  } finally {clearTimeout(timer);}
}

// The bearer stays in memory. Parallel 401s must never present the same refresh token twice.
let bearer = '';
let rotation: Promise<boolean> | null = null;
let generation = 0;

async function setSession(data: any) {
  bearer = data?.token || '';
  const next = data?.refreshToken;
  if (data) {
    delete data.token;
    delete data.refreshToken;
  }
  if (bearer && next) await tokenStore.set(refreshKey, next);
  else await tokenStore.clear(refreshKey);
}

async function rotate() {
  const before = generation;
  const refreshToken = await tokenStore.get(refreshKey);
  if (!refreshToken || before !== generation) return false;
  const {status, data} = await send('refresh', {refreshToken}, '');
  if (before !== generation) return false;
  if (status !== 200 || !data?.token || !data.refreshToken) {
    if (status === 401) await setSession(null);
    return false;
  }
  await setSession(data);
  return true;
}
const refresh = () => rotation ??= rotate().finally(() => {rotation = null;});

let restored = false;
// An offline launch keeps the stored token and tries again on the next call.
async function restore() {
  if (restored || bearer) return;
  await refresh();
  restored = true;
}

async function withSession(run: (bearer: string) => Promise<Reply>, action = ''): Promise<Reply> {
  await restore();
  const before = generation;
  const used = bearer;
  let res = await run(used);
  // The public `me` action reports an expired session as null.
  const expired = () => res.status === 401 || (action === 'me' && res.status === 200 && !res.data);
  if (!used || !expired() || before !== generation) return res;
  if (bearer === used) await refresh();
  if (before !== generation) return res;
  if (bearer && bearer !== used) res = await run(bearer);
  if (expired() && before === generation) {
    generation++;
    await setSession(null);
  }
  return res;
}

export async function api<T = any>(action: string, input: object = {}): Promise<T> {
  let reply: Reply;
  try {
    if (signIns.has(action)) reply = await send(action, {...input, label}, '');
    else reply = await withSession(token => send(action, action === 'google_finish' ? {...input, label} : input, token), action);
  } catch {throw new ApiError(OFFLINE);}
  const {status, data} = reply;
  if (action === 'logout' && status === 401 && !bearer) return {} as T;
  if (status !== 200) throw new ApiError(data?.error || OFFLINE, status);
  if (typeof data?.token === 'string') {
    generation++;
    restored = true;
    await setSession(data);
  }
  return data;
}

/** A signed-in call to a server route outside the marketplace. Every status is returned; only network failures throw. */
export function signedFetch(path: '/api/training' | '/api/chat', init: {body?: object; headers?: Record<string, string>; timeout?: number} = {}): Promise<Reply> {
  return withSession(async token => {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), init.timeout ?? 15000);
    try {
      const res = await fetch(API_URL + path, {
        method: init.body ? 'POST' : 'GET', credentials: 'omit', signal: stop.signal,
        headers: {'Content-Type': 'application/json', 'x-aegis-client': 'native', ...init.headers, ...(token && {Authorization: 'Bearer ' + token})},
        ...(init.body && {body: JSON.stringify(init.body)}),
      });
      return {status: res.status, data: await res.json().catch(() => null)};
    } finally {clearTimeout(timer);}
  });
}
