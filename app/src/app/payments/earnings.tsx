import {FlashList} from '@shopify/flash-list';
import {useInfiniteQuery, useQuery} from '@tanstack/react-query';
import {Stack, router, type Href} from 'expo-router';
import {ActivityIndicator, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {refreshSeller, sellerQuery, useSellerAction} from '@/lib/coach-tools';
import {indiaDate, once, payoutState, payoutText, payoutsQuery, person, rupees, type Earning} from '@/lib/payments';
import {usePull} from '@/ui/Screen';
import {Bone, Button, Notice, Problem, T} from '@/ui/kit';
import {Entry, PayGate, TestNote} from '@/ui/payments/parts';
import {color, edge} from '@/ui/theme';

const Payout = ({e}: {e: Earning}) => (
  <Entry title={e.title} total={e.share} from={`${person(e.player)} · ${indiaDate(e.at)}`} state={payoutText(e)} receipt={e.number && e.paymentId}
    tint={['report', 'dispute', 'review'].includes(e.status) ? color.error : e.status === 'released' ? color.yellow : undefined} />
);
function GetPaid({kyc}: {kyc?: string | null}) {
  const ask = useSellerAction('payout_request');
  const [title, text] = payoutState(kyc);
  return (
    <View style={{backgroundColor: color.surface, borderRadius: 16, borderCurve: 'continuous', padding: 16, gap: 8}}>
      {ask.isSuccess && <T v="small" tint={color.yellow} accessibilityLiveRegion="polite">Payout request sent.</T>}
      <T v="strong">{title}</T><T v="small">{text}</T>
      <Problem text={ask.error?.message} />
      {!kyc && <Button title="Request payouts" busy={ask.isPending} onPress={() => void once(() => ask.mutateAsync({}))} style={{marginTop: 6}} />}
    </View>
  );
}
function List({mode}: {mode: string}) {
  const {bottom} = useSafeAreaInsets();
  const seller = useQuery(sellerQuery);
  const q = useInfiniteQuery(payoutsQuery);
  const refresh = usePull(refreshSeller);
  const data = seller.data, totals = q.data?.pages[0]?.totals;
  if (data && !data.application) {
    return <Notice title="Earn on Aegis" text="Create your coach profile first. Paid bookings will show up here." action="Create profile" onPress={() => router.replace('/coach-tools/profile' as Href)} />;
  }
  return (
    <FlashList data={q.data?.pages.flatMap(p => p.items) ?? []} keyExtractor={e => e.id} renderItem={({item}) => <Payout e={item} />} refreshControl={refresh}
      contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{paddingHorizontal: edge, paddingBottom: bottom + 24}}
      onEndReached={() => {if (q.hasNextPage && !q.isFetching) void q.fetchNextPage();}}
      ListHeaderComponent={<View style={{gap: 16, paddingVertical: 12}}>
        <TestNote mode={mode} />
        {data?.application?.status === 'approved' && data.kyc !== 'active' && <GetPaid kyc={data.kyc} />}
        {totals && <View style={{gap: 10}}>
          <T v="strong" accessibilityRole="header">Last 90 days</T>
          {([['On hold', 'held'], ['Paid out', 'paid'], ['Returned to players', 'returned']] as const).map(([name, key]) => (
            <View key={key} style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
              <View style={{flex: 1}}><T>{name}</T><T v="small">All time {rupees(totals.all[key])}</T></View>
              <T v="title" tint={key === 'held' && totals.recent.held ? color.yellow : undefined}>{rupees(totals.recent[key])}</T>
            </View>
          ))}
        </View>}
        <View style={{gap: 2, marginTop: 6}}><T v="strong" accessibilityRole="header">Payout history</T><T v="small">Open a receipt to see the full payment and any refunds.</T></View>
      </View>}
      ListEmptyComponent={q.isPending ? <View style={{gap: 12}}><Bone height={84} /><Bone height={84} /></View>
        : q.isError ? <Notice title="Couldn’t load earnings" text={q.error.message} action="Try again" onPress={() => void q.refetch()} />
        : <T tint={color.muted} style={{paddingVertical: 20}}>No payouts yet. Paid bookings appear here.</T>}
      ListFooterComponent={q.isFetchingNextPage ? <ActivityIndicator color={color.yellow} style={{margin: 20}} />
        : q.isFetchNextPageError ? <Button outline title="Try again" onPress={() => void q.fetchNextPage()} style={{marginTop: 16}} /> : null} />
  );
}
export default function Earnings() {
  return <PayGate title="Earnings">{(me, mode) => <><Stack.Screen options={{title: 'Earnings'}} /><List mode={mode} /></>}</PayGate>;
}
