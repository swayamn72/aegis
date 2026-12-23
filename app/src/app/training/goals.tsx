import {useState} from 'react';
import {View} from 'react-native';
import {haptic} from '@/lib/haptics';
import {commit} from '@/lib/training/store';
import {Button, Choice, Field, Problem, T} from '@/ui/kit';
import {SheetBody, SheetScreen} from '@/ui/training/Sheet';
import {leave, useSave, type Ready} from '@/ui/training/parts';
import {font} from '@/ui/theme';

function EditGoals({state}: Ready) {
  const [days, setDays] = useState(state.settings.days);
  const [goal, setGoal] = useState(state.week.goal);
  const save = useSave();
  const submit = () => save.run(() => commit(s => {
    s.settings.days = days;
    if (s.week.goal !== goal.trim()) s.week.done = false;
    s.week.goal = goal.trim();
  }), () => {haptic.success(); leave();});
  return (
    <SheetBody title="Weekly goals">
      <View style={{gap: 6}}>
        <T v="small" style={{fontFamily: font.semi}}>Training days per week</T>
        <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 6}}>{[1, 2, 3, 4, 5, 6, 7].map(n => <Choice key={n} on={n === days} label={String(n)} onPress={() => setDays(n)} />)}</View>
      </View>
      <Field label="Personal goal this week" placeholder="Review two of my matches" maxLength={90} value={goal} onChangeText={setGoal} returnKeyType="done" />
      <T v="small">Finish all activities to count a training day. Your personal goal resets on Monday.</T>
      <Problem text={save.error} />
      <Button title="Save goals" busy={save.busy} onPress={submit} />
    </SheetBody>
  );
}
export default function GoalsSheet() {return <SheetScreen of={EditGoals} />;}
