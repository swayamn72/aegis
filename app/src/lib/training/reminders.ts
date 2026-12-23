import * as Notifications from 'expo-notifications';
import {Platform} from 'react-native';

export const reminderHint = 'The reminder may arrive a few minutes late to save battery.';
// One fixed id means rescheduling always replaces the previous reminder.
const identifier = 'aegis-training', channelId = 'training';

/** Only a change made by the player may ask for permission. A refusal leaves the previous reminder as it was. */
export async function setReminder(time: string | null, ask = false) {
  if (time === null) return Notifications.cancelScheduledNotificationAsync(identifier).catch(() => {throw new Error('Could not update your training reminder.');});
  const [, hour, minute] = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time) ?? [];
  if (!hour) throw new Error('Choose a reminder time like 18:30.');
  let allowed: Notifications.NotificationPermissionsStatus;
  try {
    if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync(channelId, {name: 'Training reminders', importance: Notifications.AndroidImportance.DEFAULT});
    allowed = await Notifications.getPermissionsAsync();
    if (!allowed.granted && allowed.canAskAgain && ask) allowed = await Notifications.requestPermissionsAsync({ios: {allowAlert: true, allowSound: true}});
  } catch {throw new Error('Could not ask for notification permission.');}
  if (!allowed.granted) throw new Error('Notifications are turned off for Aegis in your device settings.');
  try {
    await Notifications.scheduleNotificationAsync({
      identifier, content: {title: 'Aegis', body: 'Time for today’s training.'},
      trigger: {type: Notifications.SchedulableTriggerInputTypes.DAILY, hour: +hour, minute: +minute, channelId},
    });
  } catch {throw new Error('Could not update your training reminder.');}
}
