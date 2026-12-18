// Browser reminders only fire while an Aegis tab is open; there is no background service.
export const reminderHint = 'Browser reminders only appear while Aegis is open in a tab.';

const firedKey = 'aegis.reminder.fired';
const timeKey = 'aegis.reminder.time';
let timer = null;
let lastStamp = null;

function parseTime(time) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!match) throw new Error('Choose a reminder time like 18:30.');
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function dayKey(date) {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function storage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export async function setReminder(time, ask = false) {
  if (timer !== null) clearInterval(timer);
  timer = null;
  lastStamp = null;
  const { hour, minute } = time === null ? {} : parseTime(time);
  // Shared setting lets older open tabs notice a change or disable.
  try {
    storage()?.setItem(timeKey, time ?? 'off');
  } catch {
    // Without storage each tab only follows its own setting.
  }
  if (time === null) return;

  const Notify = globalThis.Notification;
  if (typeof Notify !== 'function') throw new Error('This browser does not support reminders.');
  let permission = Notify.permission;
  if (permission === 'default' && ask) {
    try {
      permission = await Notify.requestPermission();
    } catch {
      throw new Error('Could not ask for notification permission.');
    }
  }
  if (permission !== 'granted') {
    throw new Error(permission === 'denied'
      ? 'Notifications are blocked for Aegis in your browser settings.'
      : 'Allow notifications to get a training reminder.');
  }

  // Anything due before now is skipped, so enabling after today's time stays quiet.
  const armedAt = Date.now();
  const check = () => {
    const now = new Date();
    const due = new Date(now);
    due.setHours(hour, minute, 0, 0);
    if (now < due || due.getTime() < armedAt || Notify.permission !== 'granted') return;
    const stamp = `${dayKey(now)} ${time}`;
    if (stamp === lastStamp) return;
    lastStamp = stamp;
    // Shared stamp keeps other open tabs from repeating today's reminder.
    const store = storage();
    try {
      const current = store?.getItem(timeKey);
      if ((current && current !== time) || store?.getItem(firedKey) === stamp) return;
      store?.setItem(firedKey, stamp);
    } catch {
      // Storage can be unavailable; this tab still fires only once a day.
    }
    try {
      new Notify('Aegis', { body: 'Time for today\'s training.', tag: 'aegis-reminder' });
    } catch {
      // Some mobile browsers only allow notifications from a service worker.
    }
  };
  timer = setInterval(check, 30_000);
}
