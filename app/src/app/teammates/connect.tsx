import {useMutation, useQuery} from '@tanstack/react-query';
import {Stack, useLocalSearchParams} from 'expo-router';
import {useState} from 'react';
import {View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {api} from '@/lib/api';
import {mascotFor} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {client} from '@/lib/queries';
import {cardQuery, invitesQuery, leave, matchesQuery, oneLine, refreshTeam} from '@/lib/teammates';
import {Avatar, Button, Choice, Field, Problem, T} from '@/ui/kit';
import {Private} from '@/ui/teammates/parts';
import {color, edge} from '@/ui/theme';

export default function Connect() {
  const {tag, detail, post, kind} = useLocalSearchParams<{tag: string; detail?: string; post?: string; kind?: string}>();
  const {bottom} = useSafeAreaInsets();
  const [note, setNote] = useState('');
  const card = useQuery(cardQuery).data?.card;
  const left = useQuery(invitesQuery).data?.remaining;
  const recruiting = kind === 'need_team', applying = !!post && !recruiting;
  const quick = recruiting ? ['Want to try out?', 'When can we play?'] : applying ? ['I’d like to try out.', 'When can we play?']
    : ['Duo tonight?', 'Want to scrim this week?', 'Need a teammate for ranked?'];
  const send = useMutation({
    mutationFn: () => api('team_invite', {recipient: tag, note: note.trim(), ...(post && {post})}),
    onSuccess: () => {
      haptic.success();
      client.setQueryData(matchesQuery.queryKey, old => old?.filter(m => m.tag !== tag));
      leave();
    },
    onError: () => haptic.error(),
    onSettled: () => {void refreshTeam();},
  });
  const valid = oneLine(note, 140);
  return (
    <KeyboardAwareScrollView bottomOffset={90} keyboardShouldPersistTaps="handled" contentContainerStyle={{padding: edge, paddingTop: 24, paddingBottom: Math.max(bottom, 16), gap: 16}}>
      <Stack.Screen options={{presentation: 'formSheet', sheetAllowedDetents: [0.68, 1], sheetGrabberVisible: true, headerShown: false, contentStyle: {backgroundColor: color.surface}}} />
      <View style={{flexDirection: 'row', alignItems: 'center', gap: 14}}>
        <Avatar who={mascotFor(tag)} size={64} />
        <View style={{flex: 1}}>
          <T v="slant" accessibilityRole="header" style={{fontSize: 30, lineHeight: 34}} numberOfLines={2}>{recruiting ? 'Invite' : applying ? 'Apply to' : 'Connect with'} @{tag}</T>
          {!!detail && <T v="small">{detail}</T>}
        </View>
      </View>
      <Field label={`Your message (optional) · ${[...note].length} / 140`} value={note} onChangeText={setNote} placeholder="Say what you want to play" returnKeyType="done" autoCapitalize="sentences" />
      <Problem text={valid ? undefined : 'Use up to 140 characters on one line.'} />
      <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>{quick.map(q => <Choice key={q} on={q === note} label={q} onPress={() => setNote(q === note ? '' : q)} />)}</View>
      <Private text={`@${tag} will see your username${card?.visible ? ', player card' : ''} and message. Chat opens if they accept.`} />
      <Problem text={send.error?.message} />
      <Button title={applying ? 'Send application' : 'Send invitation'} icon="arrow" busy={send.isPending} disabled={!valid || left === 0} onPress={() => send.mutate()} style={{backgroundColor: color.yellow}} />
      {left !== undefined && <T v="small" style={{textAlign: 'center'}}>{left ? `${left} of 5 requests left` : 'No requests left. Each one comes back after 24 hours.'}</T>}
    </KeyboardAwareScrollView>
  );
}
