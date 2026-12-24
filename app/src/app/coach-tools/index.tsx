import {useQuery} from '@tanstack/react-query';
import {router, type Href} from 'expo-router';
import {ScrollView, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {HOUR, earningsQuery, limitSummary, nextOpening, onDay, refreshSeller, today, useSellerAction, type Seller, type SellerProfile} from '@/lib/coach-tools';
import {clock, day, money, nowSeconds} from '@/lib/format';
import type {Me} from '@/lib/types';
import {usePull} from '@/ui/Screen';
import {Avatar, Face} from '@/ui/Face';
import {AMark, Bone, Button, Icon, Line, Problem, T, Tap, Verified} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';
import {Gate, HIDDEN, Header, LinkRow} from '@/ui/coach-tools/parts';

const go = (page: string) => router.push(('/coach-tools/' + page) as Href);
const payouts: Record<string, [string, string]> = {
  active: ['Payouts active', 'Your share goes to the bank account you verified with Razorpay. Aegis never sees your bank details.'],
  rejected: ['Payouts rejected', 'Players can’t pay for your offers for now. Get help from your Profile tab.'],
  suspended: ['Payouts suspended', 'Players can’t pay for your offers for now. Get help from your Profile tab.'],
  none: ['Payouts not set up', 'Request payouts so players can pay for your offers. Aegis staff will review your request.'],
  waiting: ['Waiting for setup', 'Aegis staff will send you Razorpay’s verification link. Never share bank details in chat.'],
};

function Money({kyc}: {kyc?: string | null}) {
  const q = useQuery(earningsQuery);
  const ask = useSellerAction('payout_request');
  const [title, text] = payouts[kyc || 'none'] ?? payouts.waiting;
  const t = q.data?.totals?.recent;
  return (
    <View style={{gap: 12, paddingVertical: 14}}>
      <Header>Earnings, last 90 days</Header>
      {q.isError && !q.data ? <Tap onPress={() => void q.refetch()} style={{minHeight: 44, justifyContent: 'center'}}><T v="small" tint={color.error}>{q.error.message} Tap to try again.</T></Tap>
        : !t ? <Bone height={48} />
        : <View style={{flexDirection: 'row', gap: 12}}>
          {([['On hold', t.held], ['Paid out', t.paid], ['Returned', t.returned]] as const).map(([name, paise]) => (
            <View key={name} style={{flex: 1}}><T v="title" numberOfLines={1} adjustsFontSizeToFit>{money(paise / 100)}</T><T v="small">{name}</T></View>
          ))}
        </View>}
      {kyc !== 'active' && <View style={{gap: 6}}>
        <T style={{fontFamily: font.semi}}>{title}</T><T v="small">{text}</T>
        <Problem text={ask.error?.message} />
        {!kyc && <Button outline title="Request payouts" busy={ask.isPending} onPress={() => ask.mutate({})} />}
      </View>}
    </View>
  );
}

function Metric({count, label, onPress, main}: {count: number; label: string; onPress: () => void; main?: boolean}) {
  return (
    <Tap onPress={onPress} accessibilityLabel={`${label}, ${count}`} style={main ? {flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 76} : {flex: 1, paddingVertical: 14}}>
      <T v="slant" tint={main && count ? color.yellow : color.ivory} style={{fontSize: 46, lineHeight: 50}}>{count}</T>
      {main ? <T v="title" style={{flex: 1}}>{label}</T>
        : <View style={{flexDirection: 'row', alignItems: 'center'}}><T v="strong" style={{flex: 1}}>{label}</T><Icon name="right" size={18} tint={color.muted} /></View>}
      {main && <Icon name="arrow" tint={count ? color.yellow : color.muted} />}
    </Tap>
  );
}

function Dashboard({data, me}: {data: Seller & {application: SellerProfile | null}; me: Me}) {
  const {bottom} = useSafeAreaInsets();
  const refresh = usePull(refreshSeller);
  const p = data.application, live = p?.status === 'approved', pro = p?.pro_status === 'approved';
  const incoming = data.requests.filter(r => r.incoming);
  const count = (status: string) => incoming.filter(r => r.status === status).length;
  const now = nowSeconds();
  const next = incoming.filter(r => r.status === 'accepted' && r.slot && r.slot > now - HOUR).sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0))[0];
  const offers = data.offers.filter(o => o.active);
  const timed = offers.some(o => o.kind !== 'gameplay_review');
  const times = p?.slots.some(s => s > now) ?? false;
  const steps = !live || !offers.length || (timed && !times);
  const isToday = !!next?.slot && onDay([next.slot], today()).length > 0;
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" refreshControl={refresh} contentContainerStyle={{paddingHorizontal: edge, paddingBottom: bottom + 24}}>
      <View style={{minHeight: 150, justifyContent: 'center'}}>
        <View pointerEvents="none" style={{position: 'absolute', right: -edge, top: 0}}>
          <AMark width={150} height={146} /><View style={{position: 'absolute', right: 20, bottom: 4}}><Face name={me.username} size={124} /></View>
        </View>
        <View style={{width: '64%', gap: 3}}>
          <T v="slant" accessibilityRole="header">{pro ? 'Pro dashboard' : 'Coach dashboard'}</T>
          <View style={{flexDirection: 'row', alignItems: 'center', gap: 6}}><T numberOfLines={1} style={{flexShrink: 1}}>@{me.username}{p?.game ? ' · ' + p.game : ''}</T>{data.accountVerified && <Verified size={16} />}</View>
          {p && <View style={{flexDirection: 'row', alignItems: 'center', gap: 6}}><Icon name="star" size={16} tint={p.review_count ? color.yellow : color.muted} />
            <T v="small">{p.review_count ? `${(p.rating_sum / p.review_count).toFixed(1)} · ${p.review_count} ${p.review_count === 1 ? 'review' : 'reviews'}` : 'No reviews yet'}</T></View>}
        </View>
      </View>
      {data.strikeWarning && <T v="small" tint={color.error} style={{paddingBottom: 12}}>3 cancellations or no-shows in 90 days. Staff will review your account.</T>}
      {p && !live && <T v="small" tint={color.yellow} style={{paddingBottom: 12}}>{p.status === 'rejected' ? HIDDEN : 'Your profile is waiting for approval.'}</T>}
      {steps && (!p || live) && <View style={{backgroundColor: color.surface, borderRadius: 16, borderCurve: 'continuous', paddingHorizontal: 16, paddingVertical: 14, marginBottom: 14}}>
        <T v="strong">{p ? 'Almost ready for bookings' : 'Become a coach'}</T>
        <T v="small">{p ? 'Finish these steps so players can book you.' : 'Three short steps. Players can book you once all are done.'}</T>
        <LinkRow glyph="user" done={!!p} title="Your profile" text={p ? 'Published' : 'Game, specialty and experience'} onPress={() => go('profile')} />
        {live && <><Line /><LinkRow glyph="tag" done={!!offers.length} title="Your first offer" text={offers.length ? 'Published' : 'What you do and your price'} onPress={() => go(offers.length ? 'offers' : 'offer')} />
          <Line /><LinkRow glyph="calendar" done={times} title="Your open times" text={times ? nextOpening(data.nextOpen) : timed || !offers.length ? 'When players can book' : 'Not needed for gameplay reviews'} onPress={() => go('availability')} /></>}
        {!p && <Button title="Create coach profile" icon="arrow" onPress={() => go('profile')} style={{marginTop: 8}} />}
      </View>}
      {next && <Tap onPress={() => router.push(`/booking/${next.id}` as Href)} accessibilityLabel={`Next session with ${next.player}`}
        style={{flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: color.surface, borderRadius: 16, borderCurve: 'continuous', padding: 14, marginBottom: 14}}>
        <Avatar name={next.player} />
        <View style={{flex: 1}}><T v="small" tint={color.yellow} style={{fontFamily: font.semi}}>{(next.slot ?? 0) <= now ? 'Happening now' : 'Next session'}</T>
          <T v="strong" numberOfLines={1}>{next.player}</T><T v="small" numberOfLines={1}>{isToday ? 'Today' : day(next.slot ?? 0)}, {clock(next.slot ?? 0)} · {next.title || 'Coaching session'}</T></View>
        <Icon name="right" size={18} tint={color.muted} />
      </Tap>}
      {(p || incoming.length > 0) && <>
        <Line /><Metric main count={count('accepted') + count('pending')} label="Player bookings" onPress={() => go('requests')} />
        <Line />
        <View style={{flexDirection: 'row', gap: 16}}>
          <Metric count={count('accepted')} label="Active bookings" onPress={() => go('requests?show=accepted')} />
          <View style={{width: 1, backgroundColor: color.line, marginVertical: 14}} />
          <Metric count={offers.length} label="Active offers" onPress={() => go('offers')} />
        </View>
        <Line />
        {data.next && <T v="small" style={{paddingVertical: 8}}>Booking counts cover your latest 200 bookings.</T>}
      </>}
      {live && !!(me.payments || data.payments) && <><Money kyc={data.kyc} />
        <LinkRow glyph="tag" title="Earnings" text="Paid sessions and payouts" onPress={() => router.push('/payments/earnings' as Href)} /><Line /></>}
      {live && p && <>
        <LinkRow glyph="calendar" title="Availability" text={nextOpening(data.nextOpen)} onPress={() => go('availability')} />
        <LinkRow glyph="sliders" title="Booking settings" text={limitSummary(p)} onPress={() => go('settings')} />
        <Line />
      </>}
      {p && <LinkRow glyph="user" title={pro ? 'Pro profile' : 'Coach profile'} text={live ? 'Published' : p.status === 'rejected' ? 'Hidden' : 'In review'} onPress={() => go('profile')} />}
      {live && p && <LinkRow glyph="eye" title="See your public page" text="What players see" onPress={() => router.push({pathname: '/coach/[id]', params: {id: p.id, tag: p.tag}})} />}
      <LinkRow glyph="shield" title="Verification" text={data.accountVerified ? 'Verified' : 'Not verified'} onPress={() => go('verification')} />
    </ScrollView>
  );
}

export default function CoachTools() {
  return <Gate title="">{(data, me) => <Dashboard data={data} me={me} />}</Gate>;
}
