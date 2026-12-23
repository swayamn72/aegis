import {useMutation} from '@tanstack/react-query';
import {Stack, router, useLocalSearchParams} from 'expo-router';
import {useState} from 'react';
import {View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {api} from '@/lib/api';
import {ask, letters, reportReasons} from '@/lib/booking';
import {haptic} from '@/lib/haptics';
import {client, useMe} from '@/lib/queries';
import {Area, CloseSheet} from '@/ui/booking/parts';
import {Button, Choice, Line, Notice, Problem, T} from '@/ui/kit';
import {edge} from '@/ui/theme';

/** Report or block a coach from their public profile. */
export default function Report() {
  const {coachId, name = 'this coach'} = useLocalSearchParams<{coachId: string; name?: string}>();
  const {bottom} = useSafeAreaInsets();
  const me = useMe();
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [wrong, setWrong] = useState('');
  const act = useMutation({
    mutationFn: (action: 'report' | 'block') => api<{duplicate?: boolean}>(action, {targetId: coachId, ...(action === 'report' && {reason, note: note.trim()})}),
    onError: () => haptic.error(),
    onSuccess: (_, action) => {
      haptic.success();
      if (action === 'report') return;
      for (const key of ['detail', 'browse', 'directory', 'mine', 'blocks']) void client.invalidateQueries({queryKey: [key]});
    },
  });
  const options = <Stack.Screen options={{title: 'Report or block', presentation: 'modal', headerRight: () => <CloseSheet onPress={() => router.back()} />}} />;
  if (me.isSuccess && !me.data) return <View>{options}<Notice title="Sign in to report" action="Sign in" onPress={() => router.replace('/sign-in')} /></View>;
  if (act.isSuccess) {
    return (
      <View>{options}
        {act.variables === 'block' ? <Notice title={'You blocked ' + name} text="You won’t see each other’s profiles or be able to book each other." action="Back to Explore" onPress={() => router.dismissTo('/')} />
          : <Notice title={act.data.duplicate ? 'Already reported' : 'Report sent'} text={act.data.duplicate ? 'You already have an open report for this.' : 'Our team reviews reports privately.'} action="Done" onPress={() => router.back()} />}
      </View>
    );
  }
  function submit() {
    if (!reason) return setWrong('Choose a reason.');
    if (letters(note) > 500) return setWrong('Enter up to 500 characters.');
    setWrong('');
    act.mutate('report');
  }
  return (
    <KeyboardAwareScrollView bottomOffset={90} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentContainerStyle={{padding: edge, paddingBottom: bottom + 24, gap: 14}}>
      {options}
      <T v="strong" accessibilityRole="header">Why are you reporting {name}?</T>
      <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
        {Object.entries(reportReasons).map(([key, text]) => <Choice key={key} on={key === reason} label={text} onPress={() => {setReason(key); setWrong('');}} />)}
      </View>
      <Area label="Note (optional)" max={500} value={note} onChangeText={setNote} />
      <T v="small">Our team reviews reports privately. Leave out personal and financial details.</T>
      <Problem text={wrong || act.error?.message} />
      <Button title="Send report" busy={act.isPending && act.variables === 'report'} disabled={act.isPending} onPress={submit} />
      <Line gap={6} />
      <Button outline title={'Block ' + name} busy={act.isPending && act.variables === 'block'} disabled={act.isPending}
        onPress={() => ask(`Block ${name}?`, 'You won’t be able to see or book each other.', 'Block', () => act.mutate('block'))} />
    </KeyboardAwareScrollView>
  );
}
