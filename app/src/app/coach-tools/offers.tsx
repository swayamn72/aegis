import {useQuery} from '@tanstack/react-query';
import {router, type Href} from 'expo-router';
import {ScrollView, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {MAX_ACTIVE, capital, plural, refreshSeller, saveOfferDraft, unitNoun, useSellerAction, type Seller, type SellerOffer} from '@/lib/coach-tools';
import {fee, gameName, money} from '@/lib/format';
import {gamesQuery} from '@/lib/queries';
import type {Game} from '@/lib/types';
import {usePull} from '@/ui/Screen';
import {Button, Notice, Problem, T, Tap} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';
import {Gate, confirm} from '@/ui/coach-tools/parts';

const edit = (id?: string) => router.push(('/coach-tools/offer' + (id ? '?id=' + id : '')) as Href);

function Offer({o, user, games, full, locked, seller}: {o: SellerOffer; user: string; games?: Game[]; full: boolean; locked: boolean; seller: Seller}) {
  const toggle = useSellerAction('offer_pause'), remove = useSellerAction('offer_delete');
  const wanted = (toggle.variables as {active?: boolean} | undefined)?.active;
  const active = toggle.isPending && wanted !== undefined ? wanted : o.active;
  const busy = toggle.isPending || remove.isPending;
  const about = [gameName(o.game, games), o.kind !== 'gameplay_review' && capital(o.format), plural(o.units, unitNoun(o.kind)),
    o.turnaround_days && `Within ${plural(o.turnaround_days, 'day')}`].filter(Boolean).join(' · ');
  const small = (title: string, onPress: () => void, off: boolean, tint: string = color.ivory) => (
    <Tap onPress={onPress} disabled={off} accessibilityLabel={`${title} ${o.title}`} hitSlop={4} style={{minHeight: 44, justifyContent: 'center', paddingHorizontal: 4}}>
      <T tint={tint} style={{fontFamily: font.semi}}>{title}</T></Tap>
  );
  return (
    <View style={{backgroundColor: color.surface, borderRadius: 16, borderCurve: 'continuous', padding: 14, gap: 6}}>
      <Tap disabled={locked || busy} onPress={() => edit(o.id)} accessibilityLabel={`${o.title}, ${active ? 'active' : 'paused'}`} style={{gap: 2}}>
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 10}}>
          <T v="strong" numberOfLines={2} style={{flex: 1}}>{o.title}</T>
          <View style={{width: 9, height: 9, borderRadius: 5, backgroundColor: active ? color.yellow : color.dim}} /><T v="small" tint={active ? color.ivory : color.muted}>{active ? 'Active' : 'Paused'}</T>
        </View>
        <T v="small">{about}</T>
        <T v="small"><T v="small" tint={color.ivory} style={{fontFamily: font.semi}}>{money(o.price + fee(o.price, seller.fees.player))}</T> for players · {money(o.price - fee(o.price, seller.fees.seller))} your share</T>
      </Tap>
      {locked && <T v="small" tint={color.yellow}>Hidden until you are approved as a Pro.</T>}
      <Problem text={toggle.error?.message ?? remove.error?.message} />
      <View style={{flexDirection: 'row', gap: 24}}>
        {small('Edit', () => edit(o.id), locked || busy)}
        {small(active ? 'Pause' : 'Resume', () => toggle.mutate({id: o.id, active: !o.active}), busy || (!o.active && (full || locked)))}
        <View style={{flex: 1}} />
        {small('Delete', () => confirm(`Delete “${o.title}”?`, 'Players can’t book it any more. Existing bookings stay the same.', 'Delete offer',
          () => remove.mutate({id: o.id}, {onSuccess: () => saveOfferDraft(user, o.id)}), 'Keep offer'), busy, color.error)}
      </View>
    </View>
  );
}

function Offers({data, user}: {data: Seller; user: string}) {
  const {bottom} = useSafeAreaInsets();
  const refresh = usePull(refreshSeller);
  const games = useQuery(gamesQuery).data;
  const active = data.offers.filter(o => o.active).length, full = active >= MAX_ACTIVE;
  const rows = [...data.offers].sort((a, b) => Number(b.active) - Number(a.active) || a.price - b.price);
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" refreshControl={refresh} contentContainerStyle={{paddingHorizontal: edge, paddingBottom: bottom + 24, gap: 12}}>
      <View><T v="slant" accessibilityRole="header">Your offers</T><T tint={color.muted}>{active} of {MAX_ACTIVE} active · {rows.length - active} paused</T></View>
      {!data.payments && <T v="small">Payments aren’t switched on yet. Players see your prices, but nothing is charged.</T>}
      {!rows.length ? <Notice title="No offers yet" text="Add one so players can book you." action="Add offer" onPress={() => edit()} /> : <>
        <Button title="Add offer" onPress={() => edit()} />
        {full && <T v="small" tint={color.yellow}>Pause an offer to activate another one.</T>}
        {rows.map(o => <Offer key={o.id} o={o} user={user} games={games} full={full} seller={data} locked={o.kind === 'match_pack' && data.application?.pro_status !== 'approved'} />)}
      </>}
    </ScrollView>
  );
}

export default function OffersScreen() {
  return <Gate title="" profile>{(data, me) => <Offers data={data} user={me.username} />}</Gate>;
}
