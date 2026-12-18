import { LocalNotifications } from '@capacitor/local-notifications';

export const reminderHint = 'The reminder may arrive a few minutes late to save battery.';

// One fixed id means rescheduling always replaces the previous reminder.
const id = 7301;

function parseTime(time) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!match) throw new Error('Choose a reminder time like 18:30.');
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

async function native(call) {
  try {
    return await call();
  } catch {
    throw new Error('Could not update your training reminder.');
  }
}

export async function setReminder(time, ask = false) {
  const on = time === null ? null : parseTime(time);
  await native(() => LocalNotifications.cancel({ notifications: [{ id }] }));
  if (!on) return;

  let { display } = await native(() => LocalNotifications.checkPermissions());
  if (display !== 'granted' && display !== 'denied' && ask) {
    ({ display } = await native(() => LocalNotifications.requestPermissions()));
  }
  if (display !== 'granted') {
    throw new Error(display === 'denied'
      ? 'Notifications are turned off for Aegis in your device settings.'
      : 'Allow notifications to get a training reminder.');
  }

  // Inexact daily repeat: no exact alarm permission is needed on Android.
  await native(() => LocalNotifications.schedule({
    notifications: [{
      id,
      isExactNotification: false,
      title: 'Aegis',
      body: 'Time for today\'s training.',
      schedule: { on, repeats: true, allowWhileIdle: false },
    }],
  }));
}
