import {FlashList} from '@shopify/flash-list';
import {useInfiniteQuery} from '@tanstack/react-query';
import {router} from 'expo-router';
import {useMemo, useState} from 'react';
import {ActivityIndicator, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {ask, failure, isComplete, isOpen, isReview, needsMe, otherSide, replyBy, status, tracker, useAct, useNow, type Order} from '@/lib/booking';
import {money, when} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {bookingsQuery, useMe} from '@/lib/queries';
import type {Booking} from '@/lib/types';
import {TabScreen, usePull} from '@/ui/Screen';
import {Avatar} from '@/ui/Face';
import {Bone, Button, Choice, Icon, Notice, Problem, T, Tap, Verified} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';

export function openChat(b: Booking) {
  router.push({pathname: '/chat/[id]', params: {id: b.id, name: otherSide(b)}});
}

function Card({r, now}: {r: Order; now: number}) {
  const other = otherSide(r), mine = needsMe(r, now);
  const act = useAct<{status: string}>('respond', v => ({id: r.id, ...v}));
  const answering = act.isPending ? act.variables?.status : undefined;
  const open = () => {haptic.tap(); router.push({pathname: '/booking/[id]', params: {id: r.id}});};
  const time = r.slot ? when(r.slot) : isReview(r) ? 'No time needed' : r.status === 'accepted' ? 'No time set yet' : 'No time set';
  return (
    <View style={{backgroundColor: color.surface, borderRadius: 16, borderCurve: 'continuous', padding: 14, gap: 12}}>
      <Tap onPress={open} accessibilityLabel={`Booking with ${other}, ${status(r, now)}`} style={{gap: 12}}>
        <View style={{flexDirection: 'row', gap: 12, alignItems: 'center'}}>
          <Avatar name={other} />
          <View style={{flex: 1}}>
            <View style={{flexDirection: 'row', alignItems: 'center', gap: 6}}>
              <T v="strong" numberOfLines={1} style={{flexShrink: 1}}>{other}</T>{(r.incoming ? r.playerVerified : r.coachVerified) && <Verified />}
            </View>
            <T v="small" numberOfLines={1}>{r.title || 'Coaching session'}</T>
            <T v="small" tint={color.ivory}>{time}</T>
          </View>
          <T v="strong">{money(r.price + (r.incoming ? 0 : r.player_fee ?? 0))}</T>
        </View>
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 8}}>
          <T v="small" tint={mine || r.status === 'accepted' ? color.yellow : color.muted} style={{fontFamily: font.semi, flex: 1}}>
            {status(r, now)}{r.status === 'accepted' && r.units_total > 1 ? ' · ' + tracker(r) : ''}</T>
          <Icon name="right" size={18} tint={color.muted} />
        </View>
        {r.problem && !r.problem.respondedAt && <T v="small" tint={color.yellow}>{other} reported a problem. Add your side.</T>}
      </Tap>
      <Problem text={failure(act.error)} />
      {r.status === 'pending' && replyBy(r) > now && (r.incoming
        ? <View style={{flexDirection: 'row', gap: 10}}>
            <Button outline title="Decline" busy={answering === 'declined'} disabled={act.isPending} style={{flex: 1}}
              onPress={() => ask('Decline this request?', other + ' will be told.', 'Decline', () => act.mutate({status: 'declined'}))} />
            <Button title="Accept" busy={answering === 'accepted'} disabled={act.isPending} onPress={() => act.mutate({status: 'accepted'})} style={{flex: 1}} />
          </View>
        : <Button outline title="Cancel request" busy={act.isPending}
            onPress={() => ask('Cancel this request?', `You can ask ${other} again later.`, 'Cancel request', () => act.mutate({status: 'cancelled'}))} />)}
      {r.status === 'accepted' && <Button outline={mine} title="Open chat" onPress={() => openChat(r)} />}
      {isComplete(r) && r.canReview && <Button outline title={'Rate ' + other} onPress={open} />}
    </View>
  );
}

export default function Bookings() {
  const me = useMe();
  const {top} = useSafeAreaInsets();
  const now = useNow();
  const [past, setPast] = useState(false);
  const q = useInfiniteQuery({...bookingsQuery, enabled: !!me.data, refetchInterval: 30_000});
  const refresh = usePull(() => q.refetch());
  // Pages can overlap when a new booking arrives between requests.
  const all = useMemo(() => {
    const seen = new Map<string, Order>();
    for (const page of q.data?.pages ?? []) for (const r of page.requests) if (!seen.has(r.id)) seen.set(r.id, r as Order);
    return [...seen.values()];
  }, [q.data]);
  if (me.isSuccess && !me.data) {
    return <TabScreen title="Bookings"><Notice title="Your sessions live here" text="Sign in to see your requests and confirmed sessions." action="Sign in" onPress={() => router.push('/sign-in')} /></TabScreen>;
  }
  const rows = all.filter(r => isOpen(r) !== past).sort((a, b) => past ? (b.slot ?? b.created) - (a.slot ?? a.created)
    : +needsMe(b, now) - +needsMe(a, now) || (a.slot ?? Infinity) - (b.slot ?? Infinity) || a.created - b.created);
  return (
    <View style={{flex: 1, backgroundColor: color.ink, paddingTop: top}}>
      <FlashList data={rows} keyExtractor={r => r.id} renderItem={({item}) => <Card r={item} now={now} />} extraData={now}
        refreshControl={refresh} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{paddingHorizontal: edge, paddingBottom: 110}}
        ItemSeparatorComponent={() => <View style={{height: 12}} />} onEndReachedThreshold={1}
        onEndReached={() => {if (q.hasNextPage && !q.isFetching) void q.fetchNextPage();}}
        ListHeaderComponent={
          <View style={{gap: 12, paddingBottom: 12}}>
            <T v="display" accessibilityRole="header" style={{marginTop: 12}}>Bookings</T>
            <View style={{flexDirection: 'row', gap: 8}}>
              <Choice on={!past} label="Upcoming" onPress={() => setPast(false)} /><Choice on={past} label="Past" onPress={() => setPast(true)} />
            </View>
          </View>}
        ListEmptyComponent={q.isPending ? <View style={{gap: 12}}><Bone height={150} /><Bone height={150} /></View>
          : q.isError && !q.data ? <Notice title="Couldn’t load bookings" text={q.error.message} action="Try again" onPress={() => void q.refetch()} />
          : q.hasNextPage ? null
          : <Notice title={past ? 'Nothing here yet' : 'No sessions coming up'} text={past ? undefined : 'Find a coach or a pro and ask for a time.'} action={past ? undefined : 'Explore coaches'} onPress={() => router.navigate('/')} />}
        ListFooterComponent={q.isFetchingNextPage ? <ActivityIndicator color={color.yellow} style={{margin: 20}} />
          : q.hasNextPage ? <Button outline title="Load older" onPress={() => void q.fetchNextPage()} style={{marginTop: 12}} /> : null} />
    </View>
  );
}
