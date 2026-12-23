import {Stack, router, useLocalSearchParams} from 'expo-router';
import {useState} from 'react';
import {View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {letters, otherSide, problems, useAct, useBooking} from '@/lib/booking';
import {when} from '@/lib/format';
import {Area, CloseSheet} from '@/ui/booking/parts';
import {Bone, Button, Choice, Notice, Problem, T} from '@/ui/kit';
import {color, edge} from '@/ui/theme';

export default function ProblemForm() {
  const {id, reply} = useLocalSearchParams<{id: string; reply?: string}>();
  const {bottom} = useSafeAreaInsets();
  const {order: r, loading} = useBooking(id);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [wrong, setWrong] = useState('');
  const send = useAct<void>(reply ? 'problem_response' : 'problem',
    () => reply ? {id: r?.problem?.id, response: note.trim()} : {requestId: id, reason, note: note.trim()}, () => router.back());
  const options = <Stack.Screen options={{title: reply ? 'Your side' : 'Report a problem', presentation: 'modal', headerRight: () => <CloseSheet onPress={() => router.back()} />}} />;
  const allowed = reply ? r?.problem && !r.problem.respondedAt : r?.canReport;
  if (!r || (!allowed && !send.isPending && !send.isSuccess)) {
    return (
      <View style={{padding: edge}}>{options}{loading ? <Bone height={200} />
        : <Notice title="Not available" text={reply ? 'You’ve already answered, or this report is closed.' : 'Problems can be reported once, up to 3 days after a booking ends.'}
            action="Go back" onPress={() => router.back()} />}</View>
    );
  }
  const required = !!reply || reason === 'other' || reason === 'conditions_not_met';
  function submit() {
    if (!reply && !reason) return setWrong('Choose what happened.');
    if (required && !note.trim()) return setWrong(reply ? 'Add your side.' : 'Add a note about what happened.');
    if (letters(note) > 500) return setWrong('Enter up to 500 characters.');
    setWrong('');
    send.mutate();
  }
  return (
    <KeyboardAwareScrollView bottomOffset={90} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentContainerStyle={{padding: edge, paddingBottom: bottom + 24, gap: 14}}>
      {options}
      <T tint={color.muted}>{[r.title, otherSide(r), r.slot && when(r.slot)].filter(Boolean).join(' · ')}</T>
      {reply ? <T>{otherSide(r)} reported: {problems[r.problem?.reason ?? 'other']}</T> : <>
        <T v="strong" accessibilityRole="header">What happened?</T>
        <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
          {Object.entries(problems).map(([key, text]) => <Choice key={key} on={key === reason} label={text} onPress={() => {setReason(key); setWrong('');}} />)}
        </View>
      </>}
      <Area label={reply ? 'Your side' : required ? 'Note (required)' : 'Note (optional)'} max={500} value={note} onChangeText={text => {setNote(text); setWrong('');}} />
      <T v="small">{reply ? 'You can respond once. Our team will read it, and the person who reported can get a copy.'
        : `${otherSide(r)} will see the reason and note. Leave out personal and financial details.`}</T>
      <Problem text={wrong || send.error?.message} />
      <Button title={reply ? 'Send your side' : 'Send report'} busy={send.isPending} onPress={submit} />
    </KeyboardAwareScrollView>
  );
}
