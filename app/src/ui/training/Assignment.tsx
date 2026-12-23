import {Alert, Platform, Share, View} from 'react-native';
import {useState} from 'react';
import {haptic} from '@/lib/haptics';
import {encodeAssignment, type Assignment as Item} from '@/lib/training/homework';
import {commit} from '@/lib/training/store';
import type {Work} from '@/lib/training/training';
import {Button, Line, Problem, T} from '@/ui/kit';
import {color} from '@/ui/theme';
import {Panel, dueText, useSave} from './parts';

export const Summary = ({item}: {item: Item & {done?: boolean}}) => <>
  <T v="title">{item.title}</T>
  <T tint={!item.done && dueText(item).includes('Overdue') ? color.error : color.muted}>{dueText(item)}</T>
  {!!item.notes && <T selectable>{item.notes}</T>}
</>;

export function Assignment({item, onDone}: {item: Work; onDone: () => void}) {
  const save = useSave();
  const [copied, setCopied] = useState(false);
  const erase = () => save.run(() => commit(s => {s.homework = s.homework.filter(h => h.id !== item.id);}), onDone);
  const remove = () => Platform.OS === 'web' ? erase() : Alert.alert('Remove this assignment?', item.created ? 'Codes you already sent keep working.' : 'You can add it again with the same code.', [
    {text: 'Keep it', style: 'cancel'}, {text: 'Remove', style: 'destructive', onPress: erase},
  ]);
  const code = item.created ? encodeAssignment(item) : '';
  const share = () => save.run(async () => {
    if (Platform.OS === 'web') {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } else await Share.share({message: code});
  });
  const mark = () => save.run(() => commit(s => {
    const found = s.homework.find(h => h.id === item.id);
    if (found) found.done = !item.done;
  }), () => {if (!item.done) haptic.success(); onDone();});
  return (
    <View style={{gap: 16}}>
      <Summary item={item} />
      <Line />
      {item.created ? <>
        <T v="small">Send this code privately. Anyone with it can read the assignment.</T>
        <Panel style={{backgroundColor: color.surface}}><T selectable v="small" accessibilityLabel="Homework code" numberOfLines={6} tint={color.ivory}>{code}</T></Panel>
        <Button title={copied ? 'Copied' : 'Share code'} onPress={share} />
      </> : <Button title={item.done ? 'Mark incomplete' : 'Mark as done'} busy={save.busy} onPress={mark} />}
      <Problem text={save.error} />
      <Button outline title="Remove assignment" onPress={remove} />
    </View>
  );
}
