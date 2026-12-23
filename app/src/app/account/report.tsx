import {useMutation} from '@tanstack/react-query';
import {Stack, router, useLocalSearchParams} from 'expo-router';
import {useState} from 'react';
import {View} from 'react-native';
import {blocksChanged, confirm} from '@/lib/account';
import {api} from '@/lib/api';
import {mascotFor} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {Gate, Page} from '@/ui/account/parts';
import {Avatar, Button, Choice, Field, Notice, Problem, T, Tap} from '@/ui/kit';
import {color, font} from '@/ui/theme';

const reasons = [['harassment', 'Harassment'], ['scam_or_payment', 'Scam or payment'], ['inappropriate', 'Inappropriate content'], ['no_show', 'No-show'], ['other', 'Something else']];

/** Report or block one person: give `name`, plus `requestId` when they share a booking with you. */
function Report() {
  const {name = '', requestId} = useLocalSearchParams<{name: string; requestId?: string}>();
  const who = requestId ? {requestId} : {target: name};
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const act = useMutation({
    mutationFn: (block: boolean) => block ? api('block', who) : api('report', {...who, reason, note: note.trim()}),
    onSuccess: (_, block) => {
      haptic.success();
      if (block) blocksChanged();
    },
    onError: () => haptic.error(),
  });
  if (act.isSuccess) {
    return act.variables
      ? <Notice title={name + ' is blocked'} text="You can unblock them under Profile, Blocked people." action="Done" onPress={() => router.back()} />
      : <Notice title={act.data?.duplicate ? 'Already reported' : 'Report sent'} text={act.data?.duplicate ? 'Your earlier report is still open.' : 'Staff review reports privately.'} action="Done" onPress={() => router.back()}>
          <Tap onPress={() => confirm(`Block ${name}?`, 'You won’t be able to message each other.', 'Block', () => act.mutate(true))} style={{minHeight: 44, justifyContent: 'center'}}><T tint={color.error} style={{fontFamily: font.semi}}>Block {name} too</T></Tap>
        </Notice>;
  }
  return <>
    <View style={{flexDirection: 'row', alignItems: 'center', gap: 14}}><Avatar who={mascotFor(name)} /><T v="title" numberOfLines={1} style={{flex: 1}}>@{name}</T></View>
    <View style={{gap: 10}}>
      <T v="strong" accessibilityRole="header">What happened?</T>
      <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>{reasons.map(([id, text]) => <Choice key={id} on={reason === id} label={text} onPress={() => setReason(id)} />)}</View>
    </View>
    <Field label="Note (optional)" value={note} onChangeText={setNote} multiline maxLength={500} style={{minHeight: 96, textAlignVertical: 'top'}} />
    <T v="small">Staff review reports privately. Leave out personal and financial details.</T>
    <Problem text={act.error?.message} />
    <Button title="Send report" busy={act.isPending} disabled={!reason} onPress={() => act.mutate(false)} />
    <Tap disabled={act.isPending} onPress={() => confirm(`Block ${name}?`, 'You won’t be able to message each other.', 'Block', () => act.mutate(true))}
      style={{minHeight: 44, alignItems: 'center', justifyContent: 'center'}}><T tint={color.error} style={{fontFamily: font.semi}}>Block {name}</T></Tap>
  </>;
}
export default function ReportSheet() {
  return <><Stack.Screen options={{presentation: 'formSheet', sheetAllowedDetents: [0.75, 1], sheetGrabberVisible: true}} /><Gate title="Report or block">{() => <Page title="Report or block"><Report /></Page>}</Gate></>;
}
