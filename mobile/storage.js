import { App } from '@capacitor/app';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

const key = 'aegis.profile';
const trainingKey = 'aegis.training';
// Keep the bearer token only in process memory on mobile.
let token='';
export const socketURL = AEGIS_API_URL.replace(/^https:/,'wss:')+'/api/live';
export async function marketAPI(action,input={}) {
  if (!AEGIS_API_URL) throw new Error('This is the offline build. Coach services require an Aegis server.');
  const {status,data}=await CapacitorHttp.post({
    url:AEGIS_API_URL+'/api/market', data:{...input,action},
    headers:{'Content-Type':'application/json','x-aegis-client':'native', ...(token?{Authorization:'Bearer '+token}:{})},
    connectTimeout:6000, readTimeout:15000,
  });
  if(status!==200) throw new Error(data?.error || 'Could not reach the marketplace.');
  if(typeof data?.token==='string') {token=data.token;delete data.token;}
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
  const res = await CapacitorHttp.post({
    url: AEGIS_API_URL + '/api/chat', data: body, connectTimeout: 6000, readTimeout: 30000,
    headers: {'Content-Type':'application/json', 'x-aegis-device':value,'x-aegis-client':'native', ...(token?{Authorization:'Bearer '+token}:{})},
  });
  if (res.status !== 200 || !res.data?.text) throw new Error('Cloud reply unavailable.');
  return res.data.text;
}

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
    if (back.hidden) App.minimizeApp();
    else back.click();
  });
}
