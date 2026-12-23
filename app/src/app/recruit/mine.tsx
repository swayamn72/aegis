import {useMutation, useQuery} from '@tanstack/react-query';
import {Stack, router} from 'expo-router';
import {Alert, Platform, ScrollView, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {api} from '@/lib/api';
import {haptic} from '@/lib/haptics';
import {client, useMe} from '@/lib/queries';
import {MAX_POSTS, expiry, inviting, myPostsQuery, playTimes, postTitle, recruitChanged, rolesAndRank, visit, type Post} from '@/lib/recruit';
import {ago, cardQuery, invitesQuery, openCard, openTeammates} from '@/lib/teammates';
import {usePull} from '@/ui/Screen';
import {Bone, Button, Line, Notice, Problem, T} from '@/ui/kit';
import {Fact, Message, Shortcuts} from '@/ui/recruit/bits';
import {color, edge} from '@/ui/theme';

function OwnPost({p, waiting, cardVisible}: {p: Post; waiting: number; cardVisible: boolean}) {
  const close = useMutation({
    mutationFn: () => api('team_post_close', {id: p.id}),
    onSuccess: () => {
      haptic.success();
      client.setQueryData(myPostsQuery.queryKey, list => list?.filter(o => o.id !== p.id));
    },
    onError: () => haptic.error(), onSettled: recruitChanged,
  });
  const ask = () => Platform.OS === 'web' ? close.mutate() : Alert.alert('Close this tryout?', 'It comes off the board and can’t be reopened. Requests you already have stay open.', [
    {text: 'Keep tryout', style: 'cancel'}, {text: 'Close tryout', style: 'destructive', onPress: () => close.mutate()},
  ]);
  const noun = inviting(p) ? 'invites' : 'applications';
  return (
    <View style={{backgroundColor: color.surface, borderRadius: 16, borderCurve: 'continuous', padding: 16, gap: 10}}>
      <T v="small">{p.game} · Posted {ago(p.created).toLowerCase()}</T>
      <T v="title">{postTitle(p)}</T>
      {!!p.schedule && <Fact glyph="clock" text={p.schedule} />}
      <Fact glyph="sliders" text={rolesAndRank(p) + ' · ' + playTimes(p.times)} />
      {!!p.note && <Message text={p.note} />}
      <Line />
      <Fact glyph={p.public ? 'globe' : 'lock'} text={p.public ? 'Public on Explore' : cardVisible ? 'Only signed-in players can see this post' : 'Hidden while your player card is hidden'} />
      <Fact glyph="calendar" text={expiry(p.expires ?? 0)} />
      <Problem text={close.error?.message} />
      <Button title={waiting ? `View ${waiting} ${waiting === 1 ? noun.slice(0, -1) : noun}` : 'View ' + noun} onPress={() => visit('/recruit/applications')} />
      <Button outline title="Close tryout" busy={close.isPending} onPress={ask} />
    </View>
  );
}

export default function MyTryouts() {
  const {bottom} = useSafeAreaInsets();
  const me = useMe();
  const on = {enabled: !!me.data};
  const q = useQuery({...myPostsQuery, ...on});
  const invites = useQuery({...invitesQuery, ...on});
  const card = useQuery({...cardQuery, ...on});
  const refresh = usePull(() => Promise.all([q.refetch(), invites.refetch(), card.refetch()]));
  const count = q.data?.length ?? 0;
  return <>
    <Stack.Screen options={{title: 'My tryouts'}} />
    <ScrollView contentInsetAdjustmentBehavior="automatic" refreshControl={me.data ? refresh : undefined} contentContainerStyle={{padding: edge, paddingBottom: bottom + 24, gap: 14}}>
      {me.isSuccess && !me.data ? <Notice title="Your tryouts live here" text="Sign in to post one and see who wants in." action="Sign in" onPress={() => router.push('/sign-in')} />
        : q.isError && !q.data ? <Notice title="Couldn’t load your tryouts" text={q.error.message} action="Try again" onPress={() => void q.refetch()} />
        : !q.data ? <Bone height={320} />
        : <>
          {!count ? <Notice title="No active tryouts" text="Look for a player, or for a team to join." action="Post a tryout" onPress={() => visit('/recruit/new')} />
            : <>
              <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 44}}>
                <T v="small" style={{flexShrink: 1}}>{count} of {MAX_POSTS} active posts{count >= MAX_POSTS ? '. Close one to make room for another.' : ''}</T>
                {count < MAX_POSTS && <Button outline title="Post another" onPress={() => visit('/recruit/new')} style={{minHeight: 44, paddingHorizontal: 14}} />}
              </View>
              {q.data.map(p => <OwnPost key={p.id} p={p} cardVisible={!!card.data?.card?.visible} waiting={invites.data?.incoming.filter(i => i.postId === p.id).length ?? 0} />)}
            </>}
          <Shortcuts items={[
            {label: 'Find teammates', glyph: 'users', onPress: openTeammates},
            {label: card.data?.card ? 'Edit player card' : 'Create player card', onPress: openCard},
          ]} />
        </>}
    </ScrollView>
  </>;
}
