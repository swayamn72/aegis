import {FlashList} from '@shopify/flash-list';
import {useInfiniteQuery, useQuery} from '@tanstack/react-query';
import {Stack, useLocalSearchParams} from 'expo-router';
import {useMemo, useState} from 'react';
import {ActivityIndicator, ScrollView, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {directoryQuery, gamesQuery} from '@/lib/queries';
import type {Kind, Listing} from '@/lib/types';
import {CoachRow} from '@/ui/CoachRow';
import {NoMatches} from '@/ui/onboarding/NoMatches';
import {usePull} from '@/ui/Screen';
import {Bone, Choice, Notice} from '@/ui/kit';
import {color, edge} from '@/ui/theme';

const titles: Record<Kind, string> = {
  session: 'Coaches', match_pack: 'Play with a pro', monthly_plan: 'Monthly plans', weekly_plan: 'Weekly plans', gameplay_review: 'Gameplay reviews',
};

export default function Coaches() {
  const params = useLocalSearchParams<{kind?: string; game?: string}>();
  const kind: Kind = params.kind && params.kind in titles ? params.kind as Kind : 'session';
  const [game, setGame] = useState(params.game ?? '');
  const {bottom} = useSafeAreaInsets();
  const games = useQuery(gamesQuery);
  const list = useInfiniteQuery(directoryQuery(kind, game));
  const refresh = usePull(() => list.refetch());
  // Pages can overlap when a coach updates their profile between requests.
  const rows = useMemo(() => {
    const seen = new Map<string, Listing>();
    for (const page of list.data?.pages ?? []) for (const c of page.coaches) if (!seen.has(c.id)) seen.set(c.id, c);
    return [...seen.values()];
  }, [list.data]);
  const percent = list.data?.pages[0].fees.player ?? 0;
  return (
    <>
      <Stack.Screen options={{title: titles[kind]}} />
      <FlashList data={rows} keyExtractor={c => c.id} renderItem={({item}) => <CoachRow coach={item} kind={kind} percent={percent} />}
        contentInsetAdjustmentBehavior="automatic" refreshControl={refresh}
        contentContainerStyle={{paddingHorizontal: edge, paddingBottom: bottom + 24}}
        onEndReachedThreshold={1} onEndReached={() => {if (list.hasNextPage && !list.isFetching) void list.fetchNextPage();}}
        ListHeaderComponent={
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginHorizontal: -edge}} contentContainerStyle={{gap: 8, paddingHorizontal: edge, paddingVertical: 8}}>
            <Choice on={!game} label="All games" onPress={() => setGame('')} />
            {games.data?.map(g => <Choice key={g.slug} on={game === g.slug} label={g.name} onPress={() => setGame(g.slug)} />)}
          </ScrollView>}
        ListEmptyComponent={
          list.isPending ? <View style={{gap: 10}}>{[1, 2, 3, 4, 5].map(i => <Bone key={i} height={78} />)}</View>
            : list.isError ? <Notice title="Couldn’t load this list" text={list.error.message} action="Try again" onPress={() => void list.refetch()} />
            : <NoMatches kind={kind} game={game} onAllGames={() => setGame('')} />}
        ListFooterComponent={list.isFetchingNextPage ? <ActivityIndicator color={color.yellow} style={{margin: 20}} /> : null} />
    </>
  );
}
