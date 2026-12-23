import {useState} from 'react';
import {View} from 'react-native';
import {haptic} from '@/lib/haptics';
import type {Focus} from '@/lib/training/planner';
import {commit} from '@/lib/training/store';
import {changePlan, focuses} from '@/lib/training/training';
import {Button, Choice, Problem, T} from '@/ui/kit';
import {SheetBody, SheetScreen} from '@/ui/training/Sheet';
import {Stepper, TimeField, Toggle, leave, nudge, useSave, type Ready} from '@/ui/training/parts';
import {font} from '@/ui/theme';

function EditPlan({state, data}: Ready) {
  const [focus, setFocus] = useState(data.settings.focus);
  const [start, setStart] = useState(data.settings.start);
  const [minutes, setMinutes] = useState(data.settings.minutes);
  const [once, setOnce] = useState(Object.keys(state.today.changes).length > 0);
  const save = useSave();
  return (
    <SheetBody title="Edit training plan">
      <View style={{gap: 6}}>
        <T v="small" style={{fontFamily: font.semi}}>Training focus</T>
        <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
          {(Object.keys(focuses) as Focus[]).map(f => <Choice key={f} on={f === focus} label={focuses[f]} onPress={() => setFocus(f)} />)}
        </View>
      </View>
      <TimeField label="Start time" value={start} onChange={setStart} />
      <Stepper label="Session length" value={minutes + ' min'} onStep={way => setMinutes(n => Math.min(180, Math.max(10, nudge(n, way, 5))))} />
      <Toggle label="Only change today’s plan" on={once} onChange={setOnce} />
      <Problem text={save.error} />
      <Button title="Save plan" busy={save.busy} onPress={() => save.run(() => commit(s => changePlan(s, {start, minutes, focus}, once)), () => {haptic.success(); leave();})} />
    </SheetBody>
  );
}
export default function PlanSheet() {return <SheetScreen of={EditPlan} />;}
