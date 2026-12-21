import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { PushNotifications } from '@capacitor/push-notifications';

const key = 'aegis.alerts';
const tokenKey = 'aegis.alerts.token';
const platform = Capacitor.getPlatform();
const read = async name => (await Preferences.get({ key: name })).value;
let renewed;

// Android needs the Firebase file in the build, or asking for a token crashes the app.
export async function canAlert(options) {
  return Boolean(options?.[platform]) && (platform === 'ios' || AEGIS_FIREBASE);
}

export async function alertsOn(username) {
  return await read(key) === username && (await PushNotifications.checkPermissions()).receive === 'granted';
}

async function register(api) {
  if (platform === 'android') {
    await PushNotifications.createChannel({ id: 'updates', name: 'Bookings and messages', importance: 4 });
  }
  const token = await new Promise((resolve, reject) => {
    const handles = [];
    const finish = act => value => {
      clearTimeout(timer);
      handles.forEach(handle => handle.then(h => h.remove()));
      act(value);
    };
    const timer = setTimeout(finish(reject), 15000, new Error('No answer'));
    handles.push(PushNotifications.addListener('registration', finish(({ value }) => resolve(value))),
      PushNotifications.addListener('registrationError', finish(reject)));
    Promise.all(handles).then(() => PushNotifications.register()).catch(finish(reject));
  });
  await api('push_register', { platform, token });
  await Preferences.set({ key: tokenKey, value: token });
}

export async function turnOn(api, options, username) {
  if ((await PushNotifications.requestPermissions()).receive !== 'granted') {
    throw new Error('Notifications are turned off for Aegis in your phone settings.');
  }
  try {
    await register(api);
  } catch {
    throw new Error('Could not turn on alerts. Please try again.');
  }
  await Preferences.set({ key, value: username });
  renewed = username;
}

export async function turnOff(api) {
  await Preferences.remove({ key });
  renewed = undefined;
  const token = await read(tokenKey);
  if (!token) return;
  await api('push_unregister', { token });
  await Preferences.remove({ key: tokenKey });
}

// Each sign-in needs its own registration, and phones replace tokens now and then.
export async function renewAlerts(api, username) {
  if (!username) { renewed = undefined; return; }
  if (renewed === username || !await alertsOn(username)) return;
  renewed = username;
  try {
    if (await canAlert(await api('push_options'))) await register(api);
  } catch (error) {
    // Try again on the next screen instead of staying silent until a restart.
    renewed=undefined;
    throw error;
  }
}

export function onAlertTap(open) {
  PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => open(notification.data?.open));
}
