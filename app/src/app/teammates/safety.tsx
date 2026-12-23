import {useMutation} from '@tanstack/react-query';
import {Stack, router, useLocalSearchParams} from 'expo-router';
import {useState} from 'react';
import {Alert, Platform, View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {api} from '@/lib/api';
import {haptic} from '@/lib/haptics';
import {client} from '@/lib/queries';
import {leave} from '@/lib/teammates';
import {Button, Choice, Field, Line, Problem, T} from '@/ui/kit';
import {Chips, Private} from '@/ui/teammates/parts';
import {color, edge} from '@/ui/theme';

const reasons = [['Harassment', 'harassment'], ['Scam or payment issue', 'scam_or_payment'], ['Inappropriate conduct', 'inappropriate'], ['No-show', 'no_show'], ['Other', 'other']];

/** Report or block one person, from a teammate (`tag`) or a booking (`requestId`). `leave` also closes the screen below. */
export default function Safety() {
  const p = useLocalSearchParams<{name: string; tag?: string; requestId?: string; blocked?: string; leave?: string}>();
  const {bottom} = useSafeAreaInsets();
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const target = p.tag ? {target: p.tag} : {requestId: p.requestId};
  const report = useMutation({
    mutationFn: () => api<{duplicate: boolean}>('report', {...target, reason, note: note.trim()}),
    onSuccess: () => haptic.success(), onError: () => haptic.error(),
  });
  const block = useMutation({
    mutationFn: () => api(p.blocked ? 'unblock' : 'block', target),
    onSuccess: () => {
      haptic.success();
      if (p.leave && router.canDismiss()) router.dismiss(2);
      else leave('/inbox');
      // A block changes matches, requests, chats and pending bookings.
      void client.invalidateQueries();
    },
    onError: () => haptic.error(),
  });
  const ask = () => Platform.OS === 'web' || p.blocked ? block.mutate() : Alert.alert(`Block ${p.name}?`,
    'You won’t be able to message each other or send new requests. Pending free bookings between you will be cancelled. Accepted sessions stay on your schedule.' +
      (p.tag ? ' You’ll disappear from each other’s matches and requests.' : ''),
    [{text: 'Cancel', style: 'cancel'}, {text: 'Block', style: 'destructive', onPress: () => block.mutate()}]);
  const busy = report.isPending || block.isPending;
  return (
    <KeyboardAwareScrollView bottomOffset={90} keyboardShouldPersistTaps="handled" contentContainerStyle={{padding: edge, paddingTop: 24, paddingBottom: Math.max(bottom, 16), gap: 16}}>
      <Stack.Screen options={{presentation: 'formSheet', sheetAllowedDetents: [0.75, 1], sheetGrabberVisible: true, headerShown: false, contentStyle: {backgroundColor: color.surface}}} />
      <T v="slant" accessibilityRole="header" style={{fontSize: 30, lineHeight: 34}}>Report or block</T>
      {report.data ? <>
        <T accessibilityLiveRegion="polite">{report.data.duplicate ? 'You already have an open report for this.' : 'Report sent. Our team will review it privately.'}</T>
        <Button title="Done" onPress={() => leave('/inbox')} />
      </> : <>
        <Chips label={`Why are you reporting ${p.name}?`}>{reasons.map(([label, value]) => <Choice key={value} on={reason === value} label={label} onPress={() => setReason(value)} />)}</Chips>
        <Field label="Note (optional)" value={note} onChangeText={setNote} multiline maxLength={500} placeholder="What happened?" style={{minHeight: 76, textAlignVertical: 'top'}} />
        <Private text="Leave out personal and financial details." />
        <Problem text={report.error?.message} />
        <Button title="Send report" busy={report.isPending} disabled={!reason || busy} onPress={() => report.mutate()} />
      </>}
      <Line />
      <View style={{gap: 10}}>
        <Problem text={block.error?.message} />
        <Button outline title={(p.blocked ? 'Unblock ' : 'Block ') + p.name} busy={block.isPending} disabled={busy} onPress={ask} />
      </View>
    </KeyboardAwareScrollView>
  );
}
