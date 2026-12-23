import {Stack, router, useLocalSearchParams} from 'expo-router';
import {useState} from 'react';
import {View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {ask, failure, letters, useBooking, useUnit} from '@/lib/booking';
import {when} from '@/lib/format';
import {Recording} from '@/ui/booking/Delivery';
import {Area, CloseSheet} from '@/ui/booking/parts';
import {Bone, Button, Notice, Problem, T} from '@/ui/kit';
import {color, edge} from '@/ui/theme';

export default function Feedback() {
  const {id} = useLocalSearchParams<{id: string}>();
  const {bottom} = useSafeAreaInsets();
  const {order: r, loading} = useBooking(id);
  const [text, setText] = useState('');
  const unit = useUnit(r, () => router.back());
  const typed = !!text.trim();
  const close = () => typed ? ask('Discard this feedback?', 'It hasn’t been sent yet.', 'Discard', () => router.back()) : router.back();
  const options = <Stack.Screen options={{title: 'Feedback', presentation: 'modal', gestureEnabled: !typed, headerRight: () => <CloseSheet onPress={close} />}} />;
  if (!r?.recording || r.feedback || !r.incoming) {
    return <View style={{padding: edge}}>{options}{loading ? <Bone height={200} /> : <Notice title="Nothing to review" text="This booking has changed." action="Go back" onPress={() => router.back()} />}</View>;
  }
  const used = letters(text);
  return (
    <KeyboardAwareScrollView bottomOffset={90} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentContainerStyle={{padding: edge, paddingBottom: bottom + 24, gap: 14}}>
      {options}
      <T tint={color.muted}>For {r.player}. Due {when(r.due ?? 0)}.</T>
      <Recording url={r.recording} />
      <Area label="Written feedback" max={4000} height={220} value={text} onChangeText={setText} placeholder="What went well? What should they practise next?" />
      <Problem text={failure(unit.error)} />
      <Button title="Deliver feedback" busy={unit.isPending} disabled={!typed || used > 4000}
        onPress={() => ask('Deliver this feedback?', 'You can’t change it afterwards.', 'Deliver', () => unit.mutate({op: 'deliver', feedback: text.trim()}), false)} />
    </KeyboardAwareScrollView>
  );
}
