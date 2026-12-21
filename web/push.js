// Browser alerts. The phone app replaces this file with mobile/push.js.
const key='aegis.alerts';
const store={
  get:()=>{try {return localStorage.getItem(key);} catch {return null;}},
  set:value=>{try {value?localStorage.setItem(key,value):localStorage.removeItem(key);} catch { /* Private window. */ }},
};
let renewed;

const bytes=text=>Uint8Array.from(atob(text.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));

export async function canAlert(options) {
  return Boolean(options?.web && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window);
}

export const alertsOn=async username=>store.get()===username && Notification.permission==='granted';

async function register(api,options) {
  const worker=await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const wanted=bytes(options.web);
  let subscription=await worker.pushManager.getSubscription();
  const current=subscription?.options.applicationServerKey;
  // A new server key makes the old subscription useless.
  if (current && String(new Uint8Array(current))!==String(wanted)) {
    await subscription.unsubscribe();
    subscription=null;
  }
  subscription??=await worker.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:wanted});
  const {endpoint,keys}=subscription.toJSON();
  await api('push_register',{platform:'web',token:endpoint,...keys});
}

export async function turnOn(api,options,username) {
  if (await Notification.requestPermission()!=='granted') {
    throw new Error('Notifications are blocked for Aegis. Allow them in your browser’s site settings.');
  }
  try {await register(api,options);}
  catch(error) {
    if (error?.name) console.warn('Alerts:',error.name);
    throw new Error('Could not turn on alerts. Please try again.');
  }
  store.set(username);
  renewed=username;
}

export async function turnOff(api) {
  store.set(null);
  renewed=undefined;
  const worker=await navigator.serviceWorker.getRegistration('/sw.js');
  const subscription=await worker?.pushManager.getSubscription();
  if (!subscription) return;
  // Unsubscribe first: even if the server can't be reached, nothing arrives.
  await subscription.unsubscribe();
  await api('push_unregister',{token:subscription.endpoint});
}

// Each sign-in needs its own registration. Once per page load is enough.
export async function renewAlerts(api,username) {
  if (!username) {renewed=undefined;return;}
  if (renewed===username || !('Notification' in window) || !await alertsOn(username)) return;
  renewed=username;
  try {
    const options=await api('push_options');
    if (await canAlert(options)) await register(api,options);
  } catch (error) {
    // Try again on the next screen instead of staying silent until a restart.
    renewed=undefined;
    throw error;
  }
}

export function onAlertTap(open) {
  navigator.serviceWorker?.addEventListener('message',({data})=>{if (data?.open) open(data.open);});
}
