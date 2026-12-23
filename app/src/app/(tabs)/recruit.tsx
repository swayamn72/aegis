import {FlashList} from '@shopify/flash-list';
import {useInfiniteQuery, useQuery} from '@tanstack/react-query';
import {useMemo} from 'react';
import {ActivityIndicator, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {gameName} from '@/lib/format';
import {client, gamesQuery, useMe} from '@/lib/queries';
import {invitesQuery} from '@/lib/teammates';
import {cap, feedQuery, fits, kinds, setFilters, useFilters, visit, wholeBoard, type Post, type PostKind} from '@/lib/recruit';
import {usePull} from '@/ui/Screen';
import {Bone, Button, Notice, T, Tap} from '@/ui/kit';
import {PostCard} from '@/ui/recruit/PostCard';
import {Glyph, Shortcuts, Tabs} from '@/ui/recruit/bits';
import {color, edge, font} from '@/ui/theme';

export default function Recruit() {
  const {top} = useSafeAreaInsets();
  const me = useMe();
  const f = useFilters();
  const signedIn = !!me.data;
  const games = useQuery(gamesQuery);
  const invites = useQuery({...invitesQuery, enabled: signedIn});
  const list = useInfiniteQuery({...feedQuery(f, signedIn), enabled: !me.isPending});
  const refresh = usePull(() => Promise.all([list.refetch(), signedIn && client.refetchQueries({queryKey: ['team'], type: 'active'})]));
  const rows = useMemo(() => {
    const seen = new Map<string, Post>();
    for (const page of list.data?.pages ?? []) for (const p of page.posts) if (fits(p, f)) seen.set(p.id, p);
    return [...seen.values()];
  }, [list.data, f]);
  const to = (path: string) => () => visit(signedIn ? path : '/sign-in');
  const narrowed = !!(f.game || f.role || f.rank);
  const summary = [f.game ? gameName(f.game, games.data) : 'All games', f.role ? cap(f.role) : 'All roles', f.rank ? cap(f.rank) + ' rank' : 'Any rank'].join(' · ');
  const more = () => {if (list.hasNextPage && !list.isFetching) void list.fetchNextPage();};
  const partial = !wholeBoard(f, signedIn);
  return (
    <View style={{flex: 1, backgroundColor: color.ink, paddingTop: top}}>
      <FlashList data={rows} keyExtractor={p => p.id} renderItem={({item}) => <PostCard post={item} />}
        contentInsetAdjustmentBehavior="automatic" refreshControl={refresh} contentContainerStyle={{paddingHorizontal: edge, paddingBottom: 110}}
        onEndReachedThreshold={1} onEndReached={more}
        ListHeaderComponent={
          <View style={{gap: 10, paddingTop: 12}}>
            <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'}}>
              <T v="display" accessibilityRole="header">Recruit</T>
              <Button title="Post tryout" onPress={to('/recruit/new')} style={{minHeight: 44, paddingHorizontal: 16}} />
            </View>
            <Shortcuts items={[
              {label: 'My tryouts', glyph: 'calendar', onPress: to('/recruit/mine')},
              {label: 'Applications', glyph: 'check', count: invites.data?.incoming.length, onPress: to('/recruit/applications')},
              {label: 'Find teammates', glyph: 'users', onPress: () => visit('/teammates')},
            ]} />
            <Tabs items={Object.entries(kinds) as [PostKind, string][]} value={f.kind} onChange={kind => setFilters({kind})} />
            <Tap accessibilityLabel={'Filters: ' + summary} onPress={() => visit('/recruit/filters')}
              style={{flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, borderBottomWidth: 1, borderColor: color.line, paddingBottom: 10}}>
              <Glyph name="sliders" tint={narrowed ? color.yellow : color.ivory} />
              <T numberOfLines={1} style={{flex: 1, fontFamily: font.medium}}>{summary}</T>
              <Glyph name="down" />
            </Tap>
          </View>}
        ListEmptyComponent={
          list.isPending ? <View style={{gap: 12, paddingTop: 14}}>{[1, 2, 3].map(i => <Bone key={i} height={170} />)}</View>
            : list.isError ? <Notice title="Couldn’t load tryouts" text={list.error.message} action="Try again" onPress={() => void list.refetch()} />
            : list.hasNextPage ? <Notice title="No match so far" text="There are older posts to check." action="Keep looking" onPress={more} />
            : narrowed ? <Notice title="No tryouts here" text="Try another game, role or rank." action="Clear filters" onPress={() => setFilters({game: '', role: '', rank: ''})} />
            : <Notice title="No tryouts yet" text="Be the first to post one." action="Post a tryout" onPress={to('/recruit/new')} />}
        ListFooterComponent={list.isFetchingNextPage ? <ActivityIndicator color={color.yellow} style={{margin: 20}} />
          : rows.length && partial ? <T v="small" style={{textAlign: 'center', paddingVertical: 20}}>
              {signedIn ? 'These are the newest public posts. Choose a game to see the whole board.' : 'These are the newest public posts. Sign in and choose a game to see more.'}</T> : null} />
    </View>
  );
}
