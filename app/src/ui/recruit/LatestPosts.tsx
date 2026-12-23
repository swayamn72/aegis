import {useQuery} from '@tanstack/react-query';
import {router} from 'expo-router';
import {View} from 'react-native';
import {gameName} from '@/lib/format';
import {gamesQuery, useMe} from '@/lib/queries';
import {latestQuery, openPost, playTimes, postTitle, rolesAndRank, setFilters, visit, type Post} from '@/lib/recruit';
import {Bone, Button, Icon, Problem, T, Tap} from '@/ui/kit';
import {color, font} from '@/ui/theme';
import {PostAction} from './PostCard';
import {Glyph} from './bits';

const Row = ({post}: {post: Post}) => (
  <View style={{flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderColor: color.line}}>
    <Tap onPress={() => openPost(post)} accessibilityLabel={`${postTitle(post)}, ${post.game}, by ${post.tag}`} style={{flex: 1, minWidth: 0, gap: 2}}>
      <T v="strong" numberOfLines={2}>{postTitle(post)}</T>
      <T v="small" tint={color.ivory} numberOfLines={1}>@{post.tag} · {post.game}</T>
      <T v="small" numberOfLines={1}>{post.note?.replace(/\s*\n\s*/g, ' ') || rolesAndRank(post) + ' · ' + (post.schedule || playTimes(post.times))}</T>
    </Tap>
    <PostAction short post={post} />
  </View>
);

/** The Recruitment section of Explore: heading, the three newest public posts and a way to post. */
export function LatestPosts({game = ''}: {game?: string}) {
  const me = useMe().data;
  const games = useQuery(gamesQuery);
  const q = useQuery(latestQuery(game));
  const all = () => {
    setFilters({game, role: '', rank: ''});
    router.navigate('/recruit');
  };
  return (
    <View>
      <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'}}>
        <T v="display" accessibilityRole="header" style={{flexShrink: 1}}>Recruitment</T>
        <Tap hitSlop={10} accessibilityLabel="See all: Recruitment" onPress={all} style={{flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44}}>
          <T style={{fontFamily: font.medium}}>See all</T><Icon name="out" size={20} />
        </Tap>
      </View>
      {q.isPending ? <Bone height={84} />
        : q.isError && !q.data ? <View style={{gap: 8, paddingVertical: 8}}><Problem text={q.error.message} /><Button outline title="Try again" onPress={() => void q.refetch()} style={{alignSelf: 'flex-start'}} /></View>
        : !q.data.length ? <T tint={color.muted} style={{paddingVertical: 12}}>{`No tryouts${game ? ' for ' + gameName(game, games.data) : ''} yet.`}</T>
        : q.data.slice(0, 3).map(p => <Row key={p.id} post={p} />)}
      <Tap onPress={() => visit(me ? '/recruit/new' : '/sign-in')} style={{flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 56, borderBottomWidth: 1, borderColor: color.line}}>
        <Glyph name="plus" size={24} tint={color.yellow} /><T v="strong">Post a tryout</T>
      </Tap>
    </View>
  );
}
