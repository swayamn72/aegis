import {useState} from 'react';
import {Linking, Platform} from 'react-native';
import {haptic} from '@/lib/haptics';
import {reminderHint, setReminder} from '@/lib/training/reminders';
import {commit} from '@/lib/training/store';
import {Button, Problem, T} from '@/ui/kit';
import {SheetBody, SheetScreen} from '@/ui/training/Sheet';
import {TimeField, Toggle, leave, useSave, type Ready} from '@/ui/training/parts';

function EditReminder({state}: Ready) {
  const [on, setOn] = useState(!!state.reminder);
  const [time, setTime] = useState(state.reminder ?? state.settings.start);
  const save = useSave();
  const submit = () => save.run(async () => {
    const value = on ? time : null, before = state.reminder;
    await setReminder(value, true);
    try {await commit(s => {s.reminder = value;});}
    catch (error) {
      await setReminder(before).catch(() => {});
      throw error;
    }
  }, () => {haptic.success(); leave();});
  return (
    <SheetBody title="Training reminder">
      <Toggle label="Remind me every day" on={on} onChange={setOn} />
      {on && <TimeField label="Local time" value={time} onChange={setTime} />}
      <T v="small">{reminderHint}</T>
      <Problem text={save.error} />
      {save.error.includes('settings') && Platform.OS !== 'web' && <Button outline title="Open settings" onPress={() => void Linking.openSettings()} />}
      <Button title="Save reminder" busy={save.busy} onPress={submit} />
    </SheetBody>
  );
}
export default function ReminderSheet() {return <SheetScreen of={EditReminder} />;}
