import {useMutation, useQuery} from '@tanstack/react-query';
import {Stack, router, useLocalSearchParams, type Href} from 'expo-router';
import {useMemo, useState} from 'react';
import {ScrollView, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {api} from '@/lib/api';
import {picksTime} from '@/lib/booking';
import {amount, clock, day, fee, money, nowSeconds, openSlots, when} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {registerPush} from '@/lib/push';
import {client, detailQuery, useMe} from '@/lib/queries';
import {Face} from '@/ui/Face';
import {Bone, Button, Choice, Icon, Line, Notice, Problem, T} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';

export default function Book() {
  const {coachId, offerId} = useLocalSearchParams<{coachId: string; offerId: string}>();
  const {bottom} = useSafeAreaInsets();
  const me = useMe().data;
  const q = useQuery({...detailQuery(coachId), staleTime: 5000});
  const offer = q.data?.offers.find(o => o.id === offerId);
  const [slot, setSlot] = useState<number>();
  const [date, setDate] = useState<string>();
  const days = useMemo(() => {
    const map = new Map<string, number[]>();
    if (!q.data || !offer) return map;
    const end = nowSeconds() + offer.valid_days * 86400;
    for (const s of openSlots(q.data)) if (s < end) map.set(day(s), [...(map.get(day(s)) ?? []), s]);
    return map;
  }, [q.data, offer]);
  const current = date && days.has(date) ? date : [...days.keys()][0];
  const paid = !!me?.payments;
  const timed = !!offer && picksTime(offer, paid);
  // A time can be taken while this screen is open.
  const chosen = slot && [...days.values()].some(list => list.includes(slot)) ? slot : undefined;

  const book = useMutation({
    mutationFn: () => api('request', {coachId, offerId, revision: offer?.revision, ...(timed && {slot: chosen})}),
    onSuccess: () => {
      haptic.success();
      // A booking is the moment alerts start to matter.
      registerPush(true).catch(() => {});
      void client.invalidateQueries({queryKey: ['mine']});
      void client.invalidateQueries({queryKey: ['detail', coachId]});
    },
    onError: () => {
      haptic.error();
      void q.refetch();
    },
  });

  if (book.isSuccess) {
    return <>
      <Stack.Screen options={{title: '', headerBackVisible: false, gestureEnabled: false}} />
      <ScrollView contentContainerStyle={{flexGrow: 1, justifyContent: 'center'}}>
        <Notice title="You’re booked!" text={`${slot && timed ? when(slot) : 'Your order'} with ${q.data?.profile.tag} is confirmed. Say hello in the session chat.`}
          action="View my bookings" onPress={() => router.dismissTo('/bookings')}>
          <Button outline title="Keep exploring" onPress={() => router.dismissTo('/')} />
        </Notice>
      </ScrollView>
    </>;
  }
  if (q.isError && !q.data) return <Notice title="Couldn’t load times" text={q.error.message} action="Try again" onPress={() => void q.refetch()} />;
  if (q.data && !offer) return <Notice title="This offer has changed" text="Go back and choose another one." action="Go back" onPress={() => router.back()} />;
  if (!q.data || !offer) return <View style={{padding: edge, gap: 14}}><Bone height={90} /><Bone height={60} /><Bone height={160} /></View>;

  const charge = fee(offer.price, q.data.fees.player);
  const row = (left: string, right: string) => <View style={{flexDirection: 'row', justifyContent: 'space-between', gap: 12}}><T style={{flexShrink: 1}}>{left}</T><T>{right}</T></View>;
  return (
    <View style={{flex: 1}}>
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{paddingHorizontal: edge, paddingBottom: 24, gap: 14}}>
        <View style={{flexDirection: 'row', alignItems: 'center'}}>
          <View style={{flex: 1}}>
            <T v="slant" tint={color.yellow} style={{fontSize: 22, lineHeight: 26}}>{offer.title}</T>
            <T v="slant" accessibilityRole="header">{q.data.profile.pro ? 'Play with ' : 'Train with '}{q.data.profile.tag}</T>
            <T>{amount(offer.kind, offer.units)}</T>
          </View>
          <Face name={q.data.profile.tag} size={110} />
        </View>
        {timed ? <>
          <T v="strong" accessibilityRole="header">Choose a date</T>
          {!days.size ? <T tint={color.muted}>No open times for this offer right now.</T> : <>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginHorizontal: -edge}} contentContainerStyle={{gap: 8, paddingHorizontal: edge}}>
              {[...days.keys()].map(d => <Choice key={d} on={d === current} label={d} onPress={() => {setDate(d); setSlot(undefined);}} />)}
            </ScrollView>
            <T v="strong" accessibilityRole="header">Available times</T>
            <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
              {days.get(current!)!.map(s => <Choice key={s} on={s === chosen} label={clock(s)} onPress={() => setSlot(s)} />)}
            </View>
            <T v="small">Times are shown in your phone’s time zone.</T>
          </>}
        </> : <T tint={color.muted}>{offer.kind === 'gameplay_review' ? 'No time slot needed. Send your recording as soon as you’ve booked.' : `Agree on times with ${q.data.profile.tag} after you book.`}</T>}
        <T v="small">Play on your own accounts. Account sharing and boosting are not allowed.</T>
        <Line />
        <T v="strong" accessibilityRole="header">Price breakdown</T>
        {row(offer.title, money(offer.price))}
        {row(`Service fee (${q.data.fees.player}%)`, money(charge))}
        <Line />
        <View style={{flexDirection: 'row', justifyContent: 'space-between'}}><T v="title">Total</T><T v="title">{money(offer.price + charge)}</T></View>
        <View style={{flexDirection: 'row', gap: 10}}><Icon name="clock" size={20} tint={color.muted} />
          <T v="small" style={{flex: 1}}>{paid ? 'You’ll see the full payment terms before you pay.' : 'Your booking is confirmed straight away. No payment is taken now.'}</T></View>
      </ScrollView>
      <View style={{paddingHorizontal: edge, paddingTop: 12, paddingBottom: Math.max(bottom, 12), gap: 10, borderTopWidth: 1, borderColor: color.line}}>
        {chosen && <T tint={color.yellow} style={{fontFamily: font.semi}}>{when(chosen)}</T>}
        <Problem text={book.error?.message} />
        {paid ? <Button title="Continue to checkout" icon="arrow" disabled={timed && !chosen}
          onPress={() => router.push({pathname: '/payments/checkout', params: {coachId, offerId, revision: String(offer?.revision ?? ''), ...(chosen && {slot: String(chosen)})}} as Href)} />
          : me ? <Button title="Confirm booking" icon="arrow" busy={book.isPending} disabled={timed && !chosen} onPress={() => book.mutate()} />
          : <Button title="Sign in to book" onPress={() => router.push('/sign-in')} />}
      </View>
    </View>
  );
}
