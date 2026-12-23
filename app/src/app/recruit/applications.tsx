import {useMutation, useQuery} from '@tanstack/react-query';
import {Stack, router, useLocalSearchParams} from 'expo-router';
import {useState} from 'react';
import {Alert, Platform, ScrollView, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {api} from '@/lib/api';
import {mascotFor} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {client, useMe} from '@/lib/queries';
import {ago, invitesQuery, openPlayer, openTeamChat, teamChatsQuery, type Invite} from '@/lib/teammates';
import {inviting, myPostsQuery, postTitle, recruitChanged, rolesAndRank, visit} from '@/lib/recruit';
import {usePull} from '@/ui/Screen';
import {Avatar, Bone, Button, Icon, Notice, Problem, T, Tap} from '@/ui/kit';
import {More} from '@/ui/recruit/PostCard';
import {Fact, Tabs} from '@/ui/recruit/bits';
import {color, edge, font} from '@/ui/theme';

type Tab = 'received' | 'sent' | 'accepted';

function Request({r, incoming}: {r: Invite; incoming?: boolean}) {
  const answer = useMutation({
    mutationFn: (status: 'accepted' | 'declined') => api('team_respond', {id: r.id, status}),
    onSuccess: (_, status) => {
      haptic.success();
      client.setQueryData(invitesQuery.queryKey, box => box && {...box, incoming: box.incoming.filter(i => i.id !== r.id)});
      if (status === 'accepted') openTeamChat(r.id, r.tag);
    },
    onError: () => haptic.error(), onSettled: recruitChanged,
  });
  const decline = () => Platform.OS === 'web' ? answer.mutate('declined') : Alert.alert(`Decline @${r.tag}?`, 'This can’t be undone. We won’t tell them.', [
    {text: 'Not now', style: 'cancel'}, {text: 'Decline', style: 'destructive', onPress: () => answer.mutate('declined')},
  ]);
  return (
    <View style={{paddingVertical: 14, gap: 10, borderBottomWidth: 1, borderColor: color.line}}>
      <View style={{flexDirection: 'row', alignItems: 'center', gap: 10}}>
        <Avatar who={mascotFor(r.tag)} size={44} />
        <T v="strong" numberOfLines={1} style={{flexShrink: 1}}>@{r.tag}</T>
        {!!r.role && <Tap hitSlop={6} accessibilityLabel={'View player card of ' + r.tag} onPress={() => openPlayer(r.tag)}
          style={{flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 44}}><T v="small" tint={color.ivory}>View card</T><Icon name="right" size={16} /></Tap>}
        <View style={{flex: 1}} />
        <More tag={r.tag} />
      </View>
      {!incoming && <T v="small">{r.post ? 'Tryout · ' + rolesAndRank(r.post) : 'Teammate request'}</T>}
      {r.note ? <T>{r.note}</T> : <T tint={color.dim}>No message added.</T>}
      <Problem text={answer.error?.message} />
      {incoming ? <View style={{flexDirection: 'row', gap: 10}}>
        <Button outline title="Decline" disabled={answer.isPending} onPress={decline} style={{flex: 1}} />
        <Button title="Accept" busy={answer.isPending} onPress={() => answer.mutate('accepted')} style={{flex: 1}} />
      </View> : <T v="small" tint={color.yellow} style={{fontFamily: font.semi}}>Waiting for reply</T>}
    </View>
  );
}

export default function Applications() {
  const params = useLocalSearchParams<{tab?: string}>();
  const [tab, setTab] = useState<Tab>(params.tab === 'sent' || params.tab === 'accepted' ? params.tab : 'received');
  const {bottom} = useSafeAreaInsets();
  const me = useMe();
  const on = {enabled: !!me.data, refetchInterval: 30_000, staleTime: 0};
  const box = useQuery({...invitesQuery, ...on});
  const threads = useQuery({...teamChatsQuery, ...on});
  const mine = useQuery({...myPostsQuery, enabled: !!me.data});
  const q = tab === 'accepted' ? threads : box;
  const refresh = usePull(() => Promise.all([box.refetch(), threads.refetch(), mine.refetch()]));
  // Newest first, one group per post, including posts that have since closed.
  const groups = new Map<string, Invite[]>();
  for (const r of box.data?.incoming ?? []) groups.set(r.postId ?? '', [...(groups.get(r.postId ?? '') ?? []), r]);
  return <>
    <Stack.Screen options={{title: 'Applications'}} />
    <ScrollView contentInsetAdjustmentBehavior="automatic" refreshControl={me.data ? refresh : undefined} contentContainerStyle={{paddingHorizontal: edge, paddingBottom: bottom + 24}}>
      {me.isSuccess && !me.data ? <Notice title="See who wants to play" text="Sign in to answer applications and follow the ones you sent." action="Sign in" onPress={() => router.push('/sign-in')} /> : <>
        <Tabs items={[['received', 'Received'], ['sent', 'Sent'], ['accepted', 'Accepted']]} value={tab} onChange={setTab} />
        {q.isError && !q.data ? <Notice title="Couldn’t load these" text={q.error.message} action="Try again" onPress={() => void q.refetch()} />
          : !q.data ? <View style={{gap: 12, paddingTop: 14}}><Bone height={130} /><Bone height={130} /></View>
          : tab === 'received' ? !box.data?.incoming.length
            ? <Notice title="No requests yet" text="Applications to your tryouts show up here." action={mine.data?.length ? undefined : 'Post a tryout'} onPress={() => visit('/recruit/new')} />
            : <>
              {[...groups].map(([id, list]) => {
                const post = mine.data?.find(p => p.id === id);
                const about = list[0]?.post;
                return (
                  <View key={id} style={{paddingTop: 18}}>
                    {about ? <View style={{gap: 6}}>
                      <Fact glyph="game" text={(post ? post.game + ' · ' : '') + (post && inviting(post) ? 'Tryout invites' : 'Tryout applications')} />
                      <T v="title" accessibilityRole="header">{post ? postTitle(post) : rolesAndRank(about)}</T>
                    </View> : <T v="title" accessibilityRole="header">Teammate requests</T>}
                    {list.map(r => <Request key={r.id} r={r} incoming />)}
                  </View>
                );
              })}
              <View style={{paddingTop: 16}}><Fact glyph="lock" text="Accepting opens a private chat." /></View>
            </>
          : tab === 'sent' ? !box.data?.outgoing.length
            ? <Notice title="Nothing sent yet" text="Apply for a tryout and follow it here." action="See tryouts" onPress={() => router.dismissTo('/recruit')} />
            : <>
              {box.data.outgoing.map(r => <Request key={r.id} r={r} />)}
              <T v="small" style={{paddingTop: 16}}>Requests stay open for up to 14 days. If one is accepted, the chat shows up under Accepted.</T>
            </>
          : !threads.data?.length ? <Notice title="No chats yet" text="A chat opens when a request is accepted." />
          : threads.data.map(t => (
            <Tap key={t.id} accessibilityLabel={(t.unread ? 'Unread chat with ' : 'Chat with ') + t.tag} onPress={() => openTeamChat(t.id, t.tag)}
              style={{flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderColor: color.line}}>
              <Avatar who={mascotFor(t.tag)} size={52} />
              <View style={{flex: 1, minWidth: 0}}>
                <T v="strong" numberOfLines={1}>@{t.tag}</T>
                <T v="small" tint={t.unread ? color.ivory : color.muted} numberOfLines={1}>{t.text || 'Say hello!'}</T>
              </View>
              <View style={{alignItems: 'flex-end', gap: 6}}>
                <T v="small">{ago(t.at)}</T>
                {t.unread && <View style={{width: 10, height: 10, borderRadius: 5, backgroundColor: color.yellow}} />}
              </View>
            </Tap>
          ))}
      </>}
    </ScrollView>
  </>;
}
