import {Stack, router, useLocalSearchParams, type Href} from 'expo-router';
import {View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {
  ask, bookingNoun, cancelText, describe, failure, isComplete, isFree, isOpen, isReview, needsMe, otherSide, paymentNote, problems, replyBy, status, tracker,
  unitNoun, useAct, useBooking, useNow, useUnit, type Order,
} from '@/lib/booking';
import {mascotFor, money, when} from '@/lib/format';
import {usePull} from '@/ui/Screen';
import {Delivery} from '@/ui/booking/Delivery';
import {Reviews} from '@/ui/booking/Reviews';
import {Fact, Hero, LinkRow, Panel, Progress} from '@/ui/booking/parts';
import {Avatar, Bone, Button, Line, Notice, Problem, T, Verified} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';

export default function BookingScreen() {
  const {id} = useLocalSearchParams<{id: string}>();
  const {bottom} = useSafeAreaInsets();
  const {order: r, me, error, loading, refetch} = useBooking(id, true);
  const refresh = usePull(() => refetch());
  const now = useNow();
  let body;
  if (me.isSuccess && !me.data) body = <Notice title="Sign in to see this booking" action="Sign in" onPress={() => router.push('/sign-in')} />;
  else if (r) body = <Details r={r} now={now} />;
  else if (error) body = <Notice title="Couldn’t load this booking" text={error.message} action="Try again" onPress={() => void refetch()} />;
  else if (loading) body = <><Bone height={90} /><Bone height={180} /><Bone height={120} /></>;
  else body = <Notice title="Booking not found" text="It may belong to another account." action="My bookings" onPress={() => router.dismissTo('/bookings')} />;
  return (
    <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" refreshControl={refresh}
      contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{padding: edge, paddingBottom: bottom + 24, gap: 16}}>
      <Stack.Screen options={{title: r?.incoming && r.status === 'pending' ? 'Booking request' : 'Booking'}} />
      {body}
    </KeyboardAwareScrollView>
  );
}

function Details({r, now}: {r: Order; now: number}) {
  const other = otherSide(r), complete = isComplete(r), noun = unitNoun(r);
  const verified = r.incoming ? r.playerVerified : r.coachVerified;
  const deleted = [r.coach, r.player].includes('Deleted account');
  const wasAccepted = !!r.expires || !r.offer_kind;
  const closedChat = ['completed', 'expired', 'cancelled'].includes(r.status) && wasAccepted && !r.returnBy;
  const custom = r.title && !describe(r).toLowerCase().includes(r.title.toLowerCase()) ? r.title : '';
  return <>
    {complete && <Hero title={bookingNoun(r) + ' complete'}
      text={r.units_total > 1 ? `All ${r.units_total} ${noun === 'match' ? 'matches' : noun + 's'} confirmed.` : isReview(r) ? 'Feedback delivered.' : `You and ${other} both confirmed.`} />}
    <View style={{flexDirection: 'row', gap: 14, alignItems: 'center'}}>
      <Avatar who={mascotFor(other)} size={64} />
      <View style={{flex: 1, gap: 2}}>
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 6}}>
          <T v="title" accessibilityRole="header" numberOfLines={1} style={{flexShrink: 1}}>{r.incoming ? other : (r.offer_kind === 'match_pack' ? 'Play with ' : 'Train with ') + other}</T>
          {verified && <Verified />}
        </View>
        {!!custom && <T>{custom}</T>}
        <T v="small">{describe(r)}</T>
        {r.incoming && <T v="small">{r.playerReviewCount ? `★ ${r.playerRating} (${r.playerReviewCount}) as a player` : 'New player'}</T>}
      </View>
    </View>
    {!complete && <T v="strong" tint={needsMe(r, now) ? color.yellow : color.ivory} accessibilityLiveRegion="polite">{status(r, now)}</T>}
    <Reported r={r} />
    {r.status === 'pending' && <Pending r={r} now={now} />}
    {r.status === 'accepted' && !!r.offer_kind && (r.expires ?? 0) > now && <Delivery r={r} now={now} />}
    {r.status === 'accepted' && !r.offer_kind && r.slot != null && <Fact icon="calendar">{when(r.slot)}</Fact>}
    {!!r.offer_kind && (r.status === 'accepted' || (r.units_done > 0 && !complete)) && (
      <View style={{gap: 8}}>
        <T style={{fontFamily: font.semi}}>{tracker(r)}</T>
        <Progress done={r.units_done} total={r.units_total} />
        {r.status === 'accepted' && r.expires && <T v="small">Valid until {when(r.expires)}</T>}
      </View>
    )}
    {complete && (r.units_total > 1 || isReview(r) ? r.completed_at && <Fact icon="calendar">{'Completed ' + when(r.completed_at)}</Fact>
      : r.slot && <Fact icon="calendar">{when(r.slot)}</Fact>)}
    {r.feedback && ['cancelled', 'expired'].includes(r.status) && <Panel><T v="strong">Coach feedback</T><T selectable>{r.feedback}</T></Panel>}
    {(complete || !r.offer_kind) && <Reviews r={r} />}
    <Price r={r} />
    <Cancel r={r} />
    {(r.status === 'accepted' || closedChat || r.canReport || r.paymentId) && <View>
      <Line />
      {r.invoice && r.paymentId && <LinkRow icon="book" title="View receipt" onPress={() => router.push(`/payments/receipt/${r.paymentId}` as Href)} />}
      {r.status === 'accepted' && <LinkRow icon="chat" title="Open chat" onPress={() => router.push({pathname: '/chat/[id]', params: {id: r.id, name: other}})} />}
      {closedChat && <LinkRow icon="chat" title="Chat history" onPress={() => router.push({pathname: '/chat/[id]', params: {id: r.id, name: other}})} />}
      {isReview(r) && r.units_done > 0 && !deleted && <LinkRow icon="book" title="Previous feedback" onPress={() => router.push({pathname: '/booking/history', params: {id: r.id}})} />}
      {r.canReport && <LinkRow icon="flag" title="Report a problem" onPress={() => router.push({pathname: '/booking/problem', params: {id: r.id}})} />}
    </View>}
  </>;
}

function Reported({r}: {r: Order}) {
  const issue = r.problem;
  return <>
    {issue && (
      <Panel>
        <T v="strong">Under review</T>
        <T>{otherSide(r)} reported a problem: {problems[issue.reason] ?? 'Other'}</T>
        {!!issue.note && <T tint={color.muted}>{issue.note}</T>}
        {issue.response ? <><T style={{fontFamily: font.semi}}>Your side</T><T tint={color.muted}>{issue.response}</T></>
          : !issue.respondedAt && <Button title="Add your side" onPress={() => router.push({pathname: '/booking/problem', params: {id: r.id, reply: '1'}})} />}
      </Panel>
    )}
    {r.reported && <Panel><T style={{fontFamily: font.semi}}>Problem reported</T><T v="small">Our team will review it.</T></Panel>}
  </>;
}

function Pending({r, now}: {r: Order; now: number}) {
  const act = useAct<{status: string}>('respond', v => ({id: r.id, ...v}));
  const other = otherSide(r), closed = replyBy(r) <= now;
  const answering = act.isPending ? act.variables?.status : undefined;
  return (
    <Panel>
      {r.slot != null ? <Fact icon="calendar">{(r.units_total > 1 ? 'Starts ' : '') + when(r.slot)}</Fact>
        : <T>{isReview(r) ? 'No time slot needed.' : `Arrange times ${r.incoming ? 'after you accept' : `if ${other} accepts`}.`}</T>}
      <Fact icon="clock">{closed ? 'The time to reply has passed.' : (r.incoming ? 'Reply by ' : 'Request expires ') + when(replyBy(r))}</Fact>
      <Fact icon="lock">Chat opens {r.incoming ? 'when you accept' : `if ${other} accepts`}.</Fact>
      <Problem text={failure(act.error)} />
      {r.incoming ? !closed && <View style={{flexDirection: 'row', gap: 10}}>
          <Button outline title="Decline" busy={answering === 'declined'} disabled={act.isPending} style={{flex: 1}}
            onPress={() => ask('Decline this request?', other + ' will be told.', 'Decline', () => act.mutate({status: 'declined'}))} />
          <Button title="Accept" busy={answering === 'accepted'} disabled={act.isPending} style={{flex: 1}} onPress={() => act.mutate({status: 'accepted'})} />
        </View> : <>
          <Button outline title="Cancel request" busy={act.isPending}
            onPress={() => ask('Cancel this request?', `You can ask ${other} again later.`, 'Cancel request', () => act.mutate({status: 'cancelled'}))} />
          <T v="small" style={{textAlign: 'center'}}>Free to cancel until {other} accepts.</T>
        </>}
    </Panel>
  );
}

function Price({r}: {r: Order}) {
  const note = paymentNote(r), charge = r.incoming ? 0 : r.player_fee ?? 0;
  return (
    <View style={{gap: 4}}>
      <View style={{flexDirection: 'row', justifyContent: 'space-between'}}><T v="strong">{r.incoming ? 'Price' : 'Total'}</T><T v="strong">{money(r.price + charge)}</T></View>
      {charge > 0 && <T v="small">Includes {money(charge)} service fee</T>}
      {isFree(r) ? <T v="small">No payment taken. Free beta.</T>
        : r.incoming && !r.paid && isOpen(r) && <T v="small">You receive {money(r.price - (r.seller_fee ?? 0))}</T>}
      {!!note && <T v="small">{note}</T>}
    </View>
  );
}

/** Paid bookings only. The server says what a cancellation would return right now. */
function Cancel({r}: {r: Order}) {
  const unit = useUnit(r);
  const quote = r.cancelQuote;
  if (r.paid && isReview(r) && r.feedback && r.status === 'accepted' && !r.incoming && !quote) {
    return <T v="small">Your feedback was delivered, so you can’t cancel this review.{r.canReport ? ' If something is wrong, report a problem.' : ''}</T>;
  }
  if (!quote) return null;
  return (
    <View style={{gap: 8}}>
      <T v="small">{cancelText(r)}</T>
      <Problem text={failure(unit.error)} />
      <Button outline title="Cancel booking" busy={unit.isPending}
        onPress={() => ask('Cancel booking?', cancelText(r), 'Cancel booking', () => unit.mutate({op: 'cancel', cancelReason: quote?.reason}))} />
    </View>
  );
}
