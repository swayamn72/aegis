import {FlashList} from '@shopify/flash-list';
import {useInfiniteQuery, useQuery} from '@tanstack/react-query';
import {router, useLocalSearchParams, type Href} from 'expo-router';
import {memo, useEffect, useState} from 'react';
import {View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {KINDS, answerBy, plural, timeLeft, unitNoun, useSellerAction, type SellerRequest} from '@/lib/coach-tools';
import {gameName, money, nowSeconds, when} from '@/lib/format';
import {bookingsQuery, gamesQuery} from '@/lib/queries';
import {usePull} from '@/ui/Screen';
import {Avatar} from '@/ui/Face';
import {Bone, Button, Choice, Icon, Notice, Problem, T, Tap, Verified} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';
import {Gate, Glyph, confirm} from '@/ui/coach-tools/parts';

const STATUS: Record<string, string> = {pending: 'Waiting for you', accepted: 'Confirmed', declined: 'Declined', cancelled: 'Cancelled', expired: 'Expired', completed: 'Completed'};
const shows = {all: 'All', pending: 'Pending', accepted: 'Active'} as const;
type Show = keyof typeof shows;
const open = (r: SellerRequest) => r.status === 'pending' || r.status === 'accepted';
const order = (a: SellerRequest, b: SellerRequest) => Number(open(b)) - Number(open(a)) ||
  (open(a) ? (a.slot ?? Infinity) - (b.slot ?? Infinity) || a.created - b.created : (b.slot ?? b.created) - (a.slot ?? a.created));

const Request = memo(function Request({r, game, now, paid}: {r: SellerRequest; game: string; now: number; paid: boolean}) {
  const act = useSellerAction('respond');
  const answer = (status: string) => act.mutate({id: r.id, status});
  const late = answerBy(r) <= now, title = r.title || KINDS[r.offer_kind ?? 'session'].name;
  const busy = (act.variables as {status?: string} | undefined)?.status;
  const line = (icon: 'calendar' | 'clock', text: string) => (
    <View style={{flexDirection: 'row', alignItems: 'center', gap: 8}}>{icon === 'clock' ? <Icon name="clock" size={18} tint={color.muted} /> : <Glyph name="calendar" size={18} tint={color.muted} />}<T v="small" style={{flex: 1}}>{text}</T></View>
  );
  return (
    <View style={{backgroundColor: color.surface, borderRadius: 16, borderCurve: 'continuous', padding: 14, gap: 10, marginBottom: 12}}>
      <Tap onPress={() => router.push(`/booking/${r.id}` as Href)} accessibilityLabel={`View booking, ${title} for ${r.player}`} style={{gap: 8}}>
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
          <Avatar name={r.player} />
          <View style={{flex: 1}}>
            <View style={{flexDirection: 'row', alignItems: 'center', gap: 6}}><T v="strong" numberOfLines={1} style={{flexShrink: 1}}>{r.player}</T>{r.playerVerified && <Verified />}</View>
            <T v="small" numberOfLines={1}>{[game, title].filter(Boolean).join(' · ')}</T>
            <T v="small" tint={color.dim}>{r.playerReviewCount ? `★ ${r.playerRating} · ${plural(r.playerReviewCount, 'review')}` : 'New player'}</T>
          </View>
          <Icon name="right" size={18} tint={color.muted} />
        </View>
        {line('calendar', r.slot ? when(r.slot) : r.offer_kind === 'gameplay_review' ? 'Recording review, no time needed' : 'Time to be arranged')}
        {r.status === 'pending' ? line('clock', timeLeft(answerBy(r), now)) : <T v="small" tint={r.status === 'accepted' ? color.yellow : color.muted} style={{fontFamily: font.semi}}>
          {STATUS[r.status]}{r.units_total > 1 && (r.units_done > 0 || open(r)) ? ` · ${r.units_done} of ${plural(r.units_total, unitNoun(r.offer_kind ?? 'session'))} done` : ''}</T>}
        {(paid || r.paid_request) && <T v="small">{money(r.price)} · You receive {money(r.price - (r.seller_fee ?? 0))}</T>}
        {r.problem && !r.problem.respondedAt && <T v="small" tint={color.error}>Problem reported. Open the booking to add your side.</T>}
      </Tap>
      <Problem text={act.error?.message} />
      {r.status === 'pending' && <View style={{flexDirection: 'row', gap: 10}}>
        <Button outline title="Decline" disabled={late || act.isPending} busy={act.isPending && busy === 'declined'} style={{flex: 1}}
          onPress={() => confirm('Decline this request?', `${r.player} will be told. You can’t undo this.`, 'Decline', () => answer('declined'), 'Keep it')} />
        <Button title="Accept" disabled={late || act.isPending || (!!r.slot && r.slot <= now)} busy={act.isPending && busy === 'accepted'} onPress={() => answer('accepted')} style={{flex: 1}} />
      </View>}
    </View>
  );
});

function List({paid}: {paid: boolean}) {
  const {show: first} = useLocalSearchParams<{show?: string}>();
  const [show, setShow] = useState<Show>(first && first in shows ? first as Show : 'all');
  const [now, setNow] = useState(nowSeconds);
  const {bottom} = useSafeAreaInsets();
  const games = useQuery(gamesQuery).data;
  const q = useInfiniteQuery({...bookingsQuery, refetchInterval: 30_000});
  const refresh = usePull(() => q.refetch());
  useEffect(() => {
    const timer = setInterval(() => setNow(nowSeconds()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const mine = (q.data?.pages.flatMap(p => p.requests) ?? []).filter(r => r.incoming) as SellerRequest[];
  const count = (status: string) => mine.filter(r => r.status === status).length;
  const rows = mine.filter(r => show === 'all' || r.status === show).sort(order);
  return (
    <FlashList data={rows} keyExtractor={r => r.id} refreshControl={refresh} contentInsetAdjustmentBehavior="automatic" extraData={now}
      contentContainerStyle={{paddingHorizontal: edge, paddingBottom: bottom + 24}}
      ListHeaderComponent={<View style={{gap: 12, paddingBottom: 14}}>
        <View><T v="slant" accessibilityRole="header">Player bookings</T>{q.data && <T tint={color.muted}>{count('accepted')} active{count('pending') ? ` · ${count('pending')} waiting for you` : ''}</T>}</View>
        <View style={{flexDirection: 'row', gap: 8}}>{(Object.keys(shows) as Show[]).filter(s => s !== 'pending' || show === s || count(s)).map(s => <Choice key={s} on={s === show} label={shows[s]} onPress={() => setShow(s)} />)}</View>
      </View>}
      renderItem={({item}) => <Request r={item} now={now} paid={paid} game={gameName(item.game, games)} />}
      ListEmptyComponent={q.isPending ? <View style={{gap: 12}}><Bone height={170} /><Bone height={170} /></View>
        : q.isError ? <Notice title="Couldn’t load requests" text={q.error.message} action="Try again" onPress={() => void q.refetch()} />
        : <Notice title={show === 'pending' ? 'No pending requests' : show === 'accepted' ? 'No active bookings' : 'No bookings yet'} text="New bookings appear here as soon as a player books." />}
      ListFooterComponent={<View style={{gap: 12}}>
        {rows.some(r => r.status === 'pending') && <View style={{flexDirection: 'row', gap: 8, alignItems: 'center'}}><Glyph name="lock" size={18} tint={color.muted} /><T v="small">Session chat opens after you accept.</T></View>}
        {q.hasNextPage && <Button outline title="Load older" busy={q.isFetchingNextPage} onPress={() => void q.fetchNextPage()} />}
      </View>} />
  );
}

export default function Requests() {
  return <Gate title="">{(data, me) => <List paid={!!(me.payments || data.payments)} />}</Gate>;
}
