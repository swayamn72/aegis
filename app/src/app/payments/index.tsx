import {FlashList} from '@shopify/flash-list';
import {useInfiniteQuery, useQuery} from '@tanstack/react-query';
import {Stack, router, type Href} from 'expo-router';
import {ActivityIndicator, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {sellerQuery} from '@/lib/coach-tools';
import {checkoutHref, historyQuery, indiaDate, paymentStates, person, rupees, savedQuery, type Payment} from '@/lib/payments';
import {usePull} from '@/ui/Screen';
import {Group, Row} from '@/ui/account/parts';
import {Bone, Button, Notice, T} from '@/ui/kit';
import {Entry, PayGate, TestNote} from '@/ui/payments/parts';
import {color, edge} from '@/ui/theme';

function Item({p}: {p: Payment}) {
  const note = [p.refunded && 'Returned ' + rupees(p.refunded), p.pending && 'Refund in progress · ' + rupees(p.pending), p.refundReview && 'Refund under review',
    p.status === 'review' && 'Contact support before trying to pay again.'].filter(Boolean) as string[];
  return (
    <Entry title={p.title} total={p.total} from={`${person(p.coach)} · ${indiaDate(p.at)}`} state={paymentStates[p.status] ?? 'Checking status'}
      tint={p.status === 'captured' ? color.yellow : undefined} receipt={p.number && p.id}>{note.map(text => <T key={text} v="small">{text}</T>)}</Entry>
  );
}
function History({username, mode}: {username: string; mode: string}) {
  const {bottom} = useSafeAreaInsets();
  const q = useInfiniteQuery(historyQuery);
  const saved = useQuery({...savedQuery(username), enabled: mode === 'fake'}).data;
  const seller = useQuery(sellerQuery).data?.application;
  const refresh = usePull(() => q.refetch());
  return (
    <FlashList data={q.data?.pages.flatMap(p => p.items) ?? []} keyExtractor={p => p.id} renderItem={({item}) => <Item p={item} />} refreshControl={refresh}
      contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{paddingHorizontal: edge, paddingBottom: bottom + 24}}
      onEndReached={() => {if (q.hasNextPage && !q.isFetching) void q.fetchNextPage();}}
      ListHeaderComponent={<View style={{gap: 14, paddingVertical: 12}}>
        <TestNote mode={mode} />
        {(!!saved || !!seller) && <Group>
          {saved && <Row title={saved.signed ? 'Check your last payment' : 'Finish your checkout'} text={`${saved.title} with @${saved.tag} · ${rupees(saved.breakdown.total)}`} onPress={() => router.push(checkoutHref(saved))} />}
          {seller && <Row title="Your earnings" text="Payouts from bookings you delivered" onPress={() => router.push('/payments/earnings' as Href)} />}
        </Group>}
      </View>}
      ListEmptyComponent={q.isPending ? <View style={{gap: 12}}><Bone height={84} /><Bone height={84} /></View>
        : q.isError ? <Notice title="Couldn’t load payments" text={q.error.message} action="Try again" onPress={() => void q.refetch()} />
        : <Notice title="No payments yet" text="Paid bookings, receipts and refunds show up here." />}
      ListFooterComponent={q.isFetchingNextPage ? <ActivityIndicator color={color.yellow} style={{margin: 20}} />
        : q.isFetchNextPageError ? <Button outline title="Try again" onPress={() => void q.fetchNextPage()} style={{marginTop: 16}} /> : null} />
  );
}
export default function Payments() {
  return <PayGate title="Payments">{(me, mode) => <><Stack.Screen options={{title: 'Payments'}} /><History username={me.username} mode={mode} /></>}</PayGate>;
}
