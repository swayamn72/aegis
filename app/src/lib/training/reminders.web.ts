export const reminderHint = 'The reminder may arrive a few minutes late to save battery.';
export async function setReminder(time: string | null, _ask = false) {
  if (time !== null) throw new Error('Reminders need the phone app.');
}
