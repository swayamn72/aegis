import { App } from '@capacitor/app';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

const key = 'aegis.profile';
const trainingKey = 'aegis.training';
export const socketURL = AEGIS_API_URL.replace(/^https:/,'wss:')+'/api/live';

// Refresh token storage. Swap sandboxed Preferences for iOS Keychain / Android Keystore here.
const refreshKey='aegis.refresh.'+AEGIS_API_URL;
const tokenStore={
  get:async ()=>(await Preferences.get({key:refreshKey})).value,
  set:value=>Preferences.set({key:refreshKey,value}),
  clear:()=>Preferences.remove({key:refreshKey}),
};

// Bearers stay in memory. Concurrent 401s must never present the same refresh token twice.
let token='', rotation, generation=0;
const headers=bearer=>({'Content-Type':'application/json','x-aegis-client':'native',
  ...(bearer?{Authorization:'Bearer '+bearer}:{})});

function marketRequest(action,input,bearer) {
  return CapacitorHttp.post({
    url:AEGIS_API_URL+'/api/market', data:{...input,action},
    headers:headers(bearer),
    connectTimeout:6000, readTimeout:15000,
  });
}

async function setSession(data) {
  token=data.token;
  const refresh=data.refreshToken;
  delete data.token;
  delete data.refreshToken;
  if (token && refresh) await tokenStore.set(refresh);
  else await tokenStore.clear();
}

async function rotate() {
  const before=generation;
  const refreshToken=await tokenStore.get();
  if (!refreshToken || before!==generation) return false;
  const {status,data}=await marketRequest('refresh',{refreshToken});
  if (before!==generation) return false;
  if (status!==200 || !data?.token || !data.refreshToken) {
    if (status===401) await setSession({token:''});
    return false;
  }
  await setSession(data);
  return true;
}

function refresh() {
  return rotation??=rotate().finally(()=>{rotation=null;});
}

// An offline launch should still open training and keep the stored token for a later launch.
const ready=AEGIS_API_URL && refresh().catch(()=>false);

async function withSession(send,action) {
  await ready;
  const before=generation, bearer=token;
  let res=await send(bearer);
  // The public me action reports an expired session as null.
  const expired=()=>res.status===401 || (action==='me' && res.status===200 && !res.data);
  if (!bearer || !expired() || before!==generation) return res;
  if (token===bearer) await refresh().catch(()=>false);
  if (before!==generation) return res;
  if (token && token!==bearer) res=await send(token);
  if (expired() && before===generation) {
    generation++;
    await setSession({token:''});
  }
  return res;
}

export async function marketAPI(action,input={}) {
  if (!AEGIS_API_URL) throw new Error('This is the offline build. Coach services require an Aegis server.');
  await ready;
  const signIn=['register','login','recover','google_register'].includes(action);
  const label=Capacitor.getPlatform()==='ios'?'iPhone':'Android phone';
  // google_finish may sign in (needs a device label) or confirm the current session (needs the bearer).
  const body=action==='google_finish'?{...input,label}:input;
  const {status,data}=await (signIn?marketRequest(action,{...input,label}):
    withSession(bearer=>marketRequest(action,body,bearer),action))
    .catch(()=>{throw new Error('Could not reach the marketplace.');});
  if (action==='logout' && status===401 && !token) return {};
  if(status!==200) throw Object.assign(new Error(data?.error || 'Could not reach the marketplace.'),{status});
  if (typeof data?.token==='string') {
    generation++;
    await setSession(data);
  }
  return data;
}

export async function loadTraining() {
  const {value} = await Preferences.get({key:trainingKey});
  return {data: value ? JSON.parse(value) : null, cloud: !!AEGIS_API_URL};
}

export async function saveTraining(data) {
  await Preferences.set({key:trainingKey, value:JSON.stringify(data)});
}

export async function askClaude(body) {
  if (!AEGIS_API_URL) throw new Error('No server configured.');
  const key = 'aegis.installation';
  let {value} = await Preferences.get({key});
  if (!value) {
    value = crypto.randomUUID();
    await Preferences.set({key, value});
  }
  const res = await withSession(bearer=>CapacitorHttp.post({
    url: AEGIS_API_URL + '/api/chat', data: body, connectTimeout: 6000, readTimeout: 30000,
    headers: {...headers(bearer),'x-aegis-device':value},
  }));
  if (res.status === 401) throw new Error('Sign in to use cloud replies.');
  if (res.status !== 200 || !res.data?.text) throw new Error('Cloud reply unavailable.');
  return res.data.text;
}

export const canDownload = false;

export function draftStorage() {
  return window.localStorage;
}

export const coachDrafts = {
  get: async key => (await Preferences.get({key})).value,
  set: (key, value) => Preferences.set({key, value}),
  remove: key => Preferences.remove({key}),
};

export async function loadProfile() {
  const { value } = await Preferences.get({ key });
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    // Keep a damaged value untouched until the player saves a replacement.
    return null;
  }
}

export async function saveProfile(profile) {
  await Preferences.set({ key, value: JSON.stringify(profile) });
  return profile;
}

if (Capacitor.getPlatform() === 'android') {
  App.addListener('backButton', () => {
    if (!document.dispatchEvent(new Event('aegis-back', { cancelable: true }))) return;
    const back = document.querySelector('#back');
    if (back.hidden || !back.getClientRects().length) App.minimizeApp();
    else back.click();
  });
}

// The bundled legal pages have no address a browser could open, so show them in the app.
document.addEventListener('click', async event => {
  const link = event.target.closest?.('a[href]');
  const page = link?.getAttribute('href').match(/^(?:\.\/)?((?:terms|privacy|rules|refunds|grievance)\.html)$/)?.[1];
  if (!page) return;
  event.preventDefault();
  const html = await (await fetch('./' + page)).text();
  const main = new DOMParser().parseFromString(html, 'text/html').querySelector('main');
  main.querySelector('header').remove();
  let dialog = document.querySelector('#legal-page');
  if (!dialog) {
    dialog = Object.assign(document.createElement('dialog'), { id: 'legal-page', className: 'ds-sheet' });
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
  }
  dialog.setAttribute('aria-label', main.querySelector('h1').textContent);
  const close = Object.assign(document.createElement('button'), { className: 'ds-btn', textContent: 'Close', type: 'button' });
  close.onclick = () => dialog.close();
  const style = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: './legal.css' });
  dialog.replaceChildren(style, close, main);
  dialog.scrollTop = 0;
});

// Google sign-in runs in the system browser (Google blocks it inside app web views)
// and returns through the app.aegis.play://google link with a one-time ticket.
export function openExternalSignIn(url) {
  location.href=url.startsWith('/')?AEGIS_API_URL+url:url;
}

App.addListener('appUrlOpen',({url})=>{
  if (!url.startsWith('app.aegis.play://google')) return;
  const params=new URL(url).searchParams;
  sessionStorage.setItem('aegis.google.ticket',params.get('ticket')||'failed');
  document.dispatchEvent(new Event('aegis-google'));
});
