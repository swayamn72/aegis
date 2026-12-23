import {useQuery} from '@tanstack/react-query';
import {Stack, router, useLocalSearchParams} from 'expo-router';
import {ScrollView, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {inviting, playTimes, postQuery, postTitle, rolesAndRank} from '@/lib/recruit';
import {Bone, Line, Notice, T} from '@/ui/kit';
import {Author, More, PostAction} from '@/ui/recruit/PostCard';
import {Fact, Message} from '@/ui/recruit/bits';
import {color, edge} from '@/ui/theme';

export default function Tryout() {
  const {id, game} = useLocalSearchParams<{id: string; game?: string}>();
  const {bottom} = useSafeAreaInsets();
  const q = useQuery(postQuery(id, game));
  const p = q.data;
  const gone = q.error && 'status' in q.error && q.error.status === 404;
  return (
    <View style={{flex: 1}}>
      <Stack.Screen options={{title: 'Tryout'}} />
      {!p ? q.isError
        ? <Notice title={gone ? 'This tryout isn’t available' : 'Couldn’t load this tryout'} text={q.error.message} action={gone ? 'See all tryouts' : 'Try again'}
            onPress={() => gone ? router.dismissTo('/recruit') : void q.refetch()} />
        : <View style={{padding: edge, gap: 14}}><Bone height={52} /><Bone height={90} /><Bone height={160} /></View>
        : <>
          <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{padding: edge, gap: 14}}>
            <Author post={p}><More tag={p.tag} leave /></Author>
            <T v="slant" accessibilityRole="header">{postTitle(p)}</T>
            <View style={{gap: 8}}>
              <Fact glyph="users" text={inviting(p) ? 'Player looking for a team' : 'Team looking for a player'} />
              <Fact glyph="sliders" text={rolesAndRank(p)} />
              <Fact glyph="clock" text={[p.schedule, playTimes(p.times)].filter(Boolean).join('\n')} />
              <Fact glyph={p.public ? 'globe' : 'lock'} text={p.public ? 'Public post' : 'Only signed-in players can see this'} />
            </View>
            {!!p.note && <><Line /><Message text={p.note} /></>}
          </ScrollView>
          <View style={{paddingHorizontal: edge, paddingTop: 12, paddingBottom: Math.max(bottom, 12), borderTopWidth: 1, borderColor: color.line}}>
            <PostAction solid post={p} />
          </View>
        </>}
    </View>
  );
}
