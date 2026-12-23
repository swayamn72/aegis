import {useMutation, useQuery} from '@tanstack/react-query';
import {Stack, router, useLocalSearchParams} from 'expo-router';
import {useState} from 'react';
import {View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {api} from '@/lib/api';
import {haptic} from '@/lib/haptics';
import {cardQuery, invitesQuery} from '@/lib/teammates';
import {inviting, oneLine, playTimes, postQuery, postTitle, recruitChanged} from '@/lib/recruit';
import {useMe} from '@/lib/queries';
import {Bone, Button, Choice, Field, Line, Notice, Problem, T} from '@/ui/kit';
import {Author} from '@/ui/recruit/PostCard';
import {Fact} from '@/ui/recruit/bits';
import {color, edge} from '@/ui/theme';

export default function Apply() {
  const {id, game} = useLocalSearchParams<{id: string; game?: string}>();
  const {bottom} = useSafeAreaInsets();
  const me = useMe();
  const q = useQuery(postQuery(id, game));
  const invites = useQuery({...invitesQuery, enabled: !!me.data});
  const card = useQuery({...cardQuery, enabled: !!me.data});
  const [note, setNote] = useState('');
  const post = q.data;
  const invite = !!post && inviting(post);
  const left = invites.data?.remaining;
  const send = useMutation({
    mutationFn: () => api('team_invite', {recipient: post?.tag, post: post?.id, note: note.trim()}),
    onSuccess: () => haptic.success(), onError: () => haptic.error(), onSettled: recruitChanged,
  });
  const title = invite ? 'Invite to tryout' : 'Apply for tryout';
  const seen = card.data?.card?.visible ? 'username, player card and message' : 'username and message';
  return <>
    <Stack.Screen options={{presentation: 'formSheet', headerShown: false, sheetAllowedDetents: [0.75, 1], sheetGrabberVisible: true}} />
    <KeyboardAwareScrollView bottomOffset={90} keyboardShouldPersistTaps="handled" contentContainerStyle={{padding: edge, paddingBottom: Math.max(bottom, 16), gap: 14, paddingTop: 24}}>
      {me.isSuccess && !me.data ? <Notice title="Sign in to continue" action="Sign in" onPress={() => router.replace('/sign-in')} />
        : send.isSuccess ? <Notice title={invite ? 'Invite sent' : 'Application sent'} text={`A private chat opens if @${post?.tag} accepts.`} action="Done" onPress={() => router.back()}>
            <Button outline title="See sent requests" onPress={() => router.dismissTo({pathname: '/recruit/applications', params: {tab: 'sent'}})} />
          </Notice>
        : q.isError && !post ? <Notice title="This tryout isn’t available" text={q.error.message} action="Close" onPress={() => router.back()} />
        : !post ? <><Bone height={52} /><Bone height={140} /></>
        : <>
          <T v="slant" accessibilityRole="header" style={{fontSize: 30, lineHeight: 34}}>{title}</T>
          <Author post={post} />
          <T v="title">{postTitle(post)}</T>
          <Fact glyph="clock" text={post.schedule || playTimes(post.times)} />
          <Line />
          <Field label="Your message (optional)" value={note} onChangeText={t => setNote(oneLine(t))} maxLength={140} multiline submitBehavior="blurAndSubmit" returnKeyType="done"
            placeholder={invite ? 'Say what your team is about' : 'Your rank, role and when you can play'} style={{minHeight: 88, textAlignVertical: 'top'}} />
          <T v="small" style={{alignSelf: 'flex-end', marginTop: -6}}>{note.length} / 140</T>
          <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
            {[invite ? 'Want to try out?' : 'I’d like to try out.', 'When can we play?'].map(t => <Choice key={t} on={note === t} label={t} onPress={() => setNote(t)} />)}
          </View>
          <Fact glyph="lock" text={`@${post.tag} will see your ${seen}. Chat opens if they accept.`} />
          <Problem text={send.error?.message} />
          {left !== undefined && <T v="small" tint={left ? color.muted : color.error} style={{textAlign: 'center'}}>
            {left ? `${left} of 5 requests left today` : 'You’ve used all 5 requests. Each one comes back after 24 hours.'}</T>}
          <Button title={invite ? 'Send invite' : 'Send application'} icon="arrow" busy={send.isPending} disabled={left === 0} onPress={() => send.mutate()} />
        </>}
    </KeyboardAwareScrollView>
  </>;
}
