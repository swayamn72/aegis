import {Stack} from 'expo-router';
import {useState} from 'react';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {haptic} from '@/lib/haptics';
import {MAX_CODE_LENGTH, decodeAssignment, type Assignment} from '@/lib/training/homework';
import {commit} from '@/lib/training/store';
import {addHomework} from '@/lib/training/training';
import {Button, Field, Problem, T} from '@/ui/kit';
import {Summary} from '@/ui/training/Assignment';
import {Gate, Panel, leave, useSave} from '@/ui/training/parts';
import {edge} from '@/ui/theme';

function Add() {
  const [code, setCode] = useState('');
  const [item, setItem] = useState<Assignment>();
  const save = useSave();
  return (
    <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{padding: edge, gap: 16}}>
      {item ? <>
        <Panel><Summary item={item} /></Panel>
        <T v="small">Coach tags are unverified. Accept only codes you trust.</T>
        <Problem text={save.error} />
        <Button title="Accept assignment" busy={save.busy} onPress={() => save.run(() => commit(s => addHomework(s, item, false)), () => {haptic.success(); leave();})} />
        <Button outline title="Use another code" onPress={() => setItem(undefined)} />
      </> : <>
        <Field label="Code from your coach" placeholder="AEGIS1.…" autoFocus multiline maxLength={MAX_CODE_LENGTH} autoCapitalize="none" autoCorrect={false} spellCheck={false}
          value={code} onChangeText={setCode} style={{minHeight: 110, maxHeight: 220, textAlignVertical: 'top'}} />
        <Problem text={save.error} />
        <Button title="Preview homework" disabled={!code.trim()} onPress={() => save.run(async () => setItem(decodeAssignment(code)))} />
      </>}
    </KeyboardAwareScrollView>
  );
}
export default function AddHomework() {
  return <><Stack.Screen options={{title: 'Add homework', presentation: 'modal'}} /><Gate of={Add} /></>;
}
