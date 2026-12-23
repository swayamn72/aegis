import {randomUUID} from 'expo-crypto';
import {Stack} from 'expo-router';
import {useState} from 'react';
import {View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {haptic} from '@/lib/haptics';
import {createAssignment} from '@/lib/training/homework';
import {dayKey} from '@/lib/training/planner';
import {commit} from '@/lib/training/store';
import {addHomework, type Work} from '@/lib/training/training';
import {Button, Choice, Field, Problem} from '@/ui/kit';
import {Assignment} from '@/ui/training/Assignment';
import {Gate, Stepper, leave, nudge, showDate, useSave, type Ready} from '@/ui/training/parts';
import {edge} from '@/ui/theme';

const from = (key: string, days: number) => {
  const date = new Date(key + 'T12:00:00');
  date.setDate(date.getDate() + days);
  return dayKey(date);
};

function Create({profile}: Ready) {
  const today = dayKey();
  const [title, setTitle] = useState('');
  const [due, setDue] = useState(() => from(today, 2));
  const [minutes, setMinutes] = useState(15);
  const [notes, setNotes] = useState('');
  const [made, setMade] = useState<Work>();
  const save = useSave();
  const submit = () => save.run(async () => {
    const item = createAssignment({id: randomUUID(), coach: profile.handle, title, due, minutes, notes});
    await commit(s => addHomework(s, item, true));
    setMade({...item, created: true, done: false});
  }, haptic.success);
  return (
    <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{padding: edge, paddingBottom: 40, gap: 16}}>
      {made ? <Assignment item={made} onDone={leave} /> : <>
        <Field label="Assignment" placeholder="Review your last match" maxLength={70} value={title} onChangeText={setTitle} returnKeyType="done" />
        <Stepper label="Due date" value={showDate(due)} onStep={way => setDue(d => way < 0 && d <= today ? today : from(d, way))} />
        <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
          {([['Today', 0], ['Tomorrow', 1], ['In a week', 7]] as const).map(([label, n]) => <Choice key={label} on={due === from(today, n)} label={label} onPress={() => setDue(from(today, n))} />)}
        </View>
        <Stepper label="Time needed" value={minutes + ' min'} onStep={way => setMinutes(n => Math.min(180, Math.max(5, nudge(n, way, 5))))} />
        <Field label="Instructions (optional)" multiline maxLength={300} value={notes} onChangeText={setNotes} style={{minHeight: 100, textAlignVertical: 'top'}} />
        <Problem text={save.error} />
        <Button title="Create homework code" busy={save.busy} disabled={!title.trim()} onPress={submit} />
      </>}
    </KeyboardAwareScrollView>
  );
}
export default function CreateHomework() {
  return <><Stack.Screen options={{title: 'New assignment', presentation: 'modal'}} /><Gate of={Create} /></>;
}
