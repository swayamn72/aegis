import {useMutation, useQuery} from '@tanstack/react-query';
import {Stack, router} from 'expo-router';
import {useEffect, useState, type ReactNode} from 'react';
import {ActivityIndicator, Linking, ScrollView, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {openPage} from '@/lib/account';
import {API_URL, ApiError, api} from '@/lib/api';
import {isReview, picksTime, useNow, type Profile} from '@/lib/booking';
import {fee, openSlots, when} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {
  LIMIT, TERMS, checkPayment, ending, expired, keep, lost, once, openPayment, othersLine, receiptHref, refundTerms, rupees, sameTarget, savedQuery, statusQuery,
  type End, type Order, type Saved, type Status, type Target,
} from '@/lib/payments';
import {client, detailQuery} from '@/lib/queries';
import type {Booking, Kind} from '@/lib/types';
import {Face} from '@/ui/Face';
import {Bone, Button, Field, Icon, Notice, Problem, T, Tap} from '@/ui/kit';
import {Bill, TestNote} from './parts';
import {color, edge, font} from '@/ui/theme';

const review = (kind: Kind) => isReview({offer_kind: kind} as Booking);

function Frame({children, footer}: {children: ReactNode; footer: ReactNode}) {
  const {bottom} = useSafeAreaInsets();
  return (
    <View style={{flex: 1}}>
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{paddingHorizontal: edge, paddingBottom: 24, gap: 16}}>{children}</ScrollView>
      <View style={{paddingHorizontal: edge, paddingTop: 12, paddingBottom: Math.max(bottom, 12), gap: 10, borderTopWidth: 1, borderColor: color.line}}>{footer}</View>
    </View>
  );
}
function Item({tag, title, kind, slot}: {tag: string; title: string; kind: Kind; slot?: number | null}) {
  return (
    <View style={{flexDirection: 'row', alignItems: 'center', gap: 8}}>
      <View style={{flex: 1, gap: 4}}>
        <T v="title" accessibilityRole="header">{title}</T>
        <T tint={color.muted}>with @{tag}</T>
        <T tint={slot ? color.yellow : color.muted} style={slot ? {fontFamily: font.semi} : undefined}>{slot ? when(slot)
          : review(kind) ? 'No time slot needed. Send your recording from your bookings.' : `Arrange times with @${tag} in your bookings.`}</T>
      </View>
      <Face name={tag} size={96} />
    </View>
  );
}
function Terms({tag, kind, slot, request}: {tag: string; kind: Kind; slot?: number | null; request: boolean}) {
  return (
    <View style={{gap: 10}}>
      {!!slot && <T v="small">The first payment we verify reserves this time. Opening checkout doesn’t hold it.</T>}
      {request && <T v="small">@{tag} has 24 hours to accept. Your money is reserved, and Aegis collects it only if they do. Cancel before they accept and you pay nothing, not even the service fee. Your bank or payment app may take several days to return the money.</T>}
      <T v="small">{refundTerms(tag, request, review(kind))}</T>
      <Tap accessibilityRole="link" onPress={() => openPage('refunds')} style={{minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start'}}>
        <T v="small" tint={color.yellow} style={{fontFamily: font.semi}}>Refund policy</T></Tap>
    </View>
  );
}

/** Before any order exists: check the offer again, then ask for consent. */
function Review({username, target, mode, phoned}: {username: string; target: Target; mode: string; phoned: boolean}) {
  const q = useQuery({...detailQuery(target.coachId), staleTime: 5000});
  const [agreed, setAgreed] = useState(false);
  const [phone, setPhone] = useState('');
  const ready = agreed && (!phoned || /^[6-9]\d{9}$/.test(phone));
  const d = q.data as (Profile & {bookingMode?: string}) | undefined;
  const offer = d?.offers.find(o => o.id === target.offerId);
  const request = d?.bookingMode === 'approve_first';
  const start = useMutation({
    mutationFn: async () => {
      if (!d || !offer) return;
      const order = await api<Order>('checkout_start', {offerId: offer.id, revision: target.revision, slot: target.slot ?? null, checkoutTerms: TERMS, ...(phoned && {phone})});
      client.setQueryData(statusQuery(order.paymentId).queryKey, {state: 'open', others: order.others});
      await keep(username, {...target, paymentId: order.paymentId, orderId: order.orderId, keyId: order.keyId, session: order.session, amount: order.amount, tag: d.profile.tag, title: offer.title, kind: offer.kind, request: order.request, breakdown: order.breakdown, opened: Date.now()});
    },
    onError: () => {
      haptic.error();
      void q.refetch();
    },
  });
  const back = () => router.canGoBack() ? router.back() : router.replace('/');
  if (q.isError && !d) return <Notice title="Couldn’t open checkout" text={q.error.message} action="Try again" onPress={() => void q.refetch()} />;
  if (!d) return <View style={{padding: edge, gap: 14}}><Bone height={96} /><Bone height={140} /><Bone height={120} /></View>;
  if (!offer || offer.revision !== target.revision) return <Notice title="This offer has changed" text="Go back and check the latest details before you pay." action="Go back" onPress={back} />;
  if (!d.payable) return <Notice title="Not taking paid bookings yet" text={`@${d.profile.tag} hasn’t finished setting up payouts.`} action="Go back" onPress={back} />;
  if (picksTime(offer, true) && !(target.slot && openSlots(d).includes(target.slot))) {
    return <Notice title="That time isn’t open" text="Go back and choose another time. Nothing was charged." action="Choose another time" onPress={back} />;
  }
  const price = offer.price * 100, playerFee = fee(offer.price, d.fees.player) * 100;
  return (
    <Frame footer={<>
      <Tap accessibilityRole="checkbox" accessibilityState={{checked: agreed}} accessibilityLabel="I agree to the payment and refund terms" onPress={() => {haptic.select(); setAgreed(!agreed);}}
        style={{flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48}}>
        <View style={{width: 24, height: 24, borderRadius: 7, borderWidth: 2, borderColor: agreed ? color.yellow : color.dim, backgroundColor: agreed ? color.yellow : 'transparent', alignItems: 'center', justifyContent: 'center'}}>
          {agreed && <T maxFontSizeMultiplier={1} tint={color.ink} style={{fontFamily: font.bold, fontSize: 16, lineHeight: 20}}>✓</T>}</View>
        <T v="small" style={{flex: 1}}>I agree to the payment and refund terms for this test booking. No real money moves.</T>
      </Tap>
      <Problem text={start.error?.message} />
      <Button title="Continue to payment" icon="arrow" disabled={!ready} busy={start.isPending} onPress={() => void once(() => start.mutateAsync())} />
    </>}>
      <TestNote mode={mode} />
      <Item tag={d.profile.tag} title={offer.title} kind={offer.kind} slot={target.slot} />
      <Bill price={price} playerFee={playerFee} total={price + playerFee} />
      {phoned && <View style={{gap: 6}}>
        <Field label="Mobile number" value={phone} onChangeText={v => setPhone(v.replace(/\D/g, '').slice(-10))} keyboardType="phone-pad" textContentType="telephoneNumber" autoComplete="tel" placeholder="10 digits" />
        <T v="small">Only our payment partner, Cashfree, gets this. Aegis doesn’t keep it.</T>
      </View>}
      <Terms tag={d.profile.tag} kind={offer.kind} slot={target.slot} request={request} />
    </Frame>
  );
}

/** An order exists. Only this one can be paid until it ends. */
function Pay({username, saved, mode, onEnd}: {username: string; saved: Saved; mode: string; onEnd: (end: End) => void}) {
  const {paymentId, signed} = saved;
  const now = useNow() * 1000;
  const q = useQuery({...statusQuery(paymentId), queryFn: () => checkPayment(saved), refetchInterval: saved.session && saved.tried ? 5000 : 3000});
  const settle = async (r: Status) => {
    // A slower check that started earlier must not replace this answer.
    await client.cancelQueries({queryKey: statusQuery(paymentId).queryKey});
    client.setQueryData(statusQuery(paymentId).queryKey, r);
    void client.invalidateQueries({queryKey: ['mine']});
    void client.invalidateQueries({queryKey: ['detail', saved.coachId]});
  };
  // Sending the same signed result again is safe. The server books it once.
  const confirm = useMutation({mutationFn: async (proof: Saved['signed']) => settle(await api<Status>('checkout_confirm', proof)), onError: () => haptic.error()});
  const pay = useMutation({
    mutationFn: async (fail: boolean) => {
      const tried = {...saved, tried: true};
      await keep(username, tried);
      const reply = mode === 'fake' ? await api('checkout_fake', {paymentId, fail}) : await openPayment(saved);
      if (!reply) return void q.refetch();
      if (fail) return settle(reply);
      // Remember the proof before sending it, so a crash can never lead to a second payment.
      await keep(username, {...tried, signed: reply});
      await confirm.mutateAsync(reply).catch(() => {});
    },
    onError: () => haptic.error(),
  });
  const status = q.data;
  const gone = q.error instanceof ApiError && q.error.status === 404;
  const old = !signed && !pay.isPending && now - saved.opened > LIMIT;
  const end = gone ? lost : status && (ending(status, saved) ?? (old && !status.processing ? expired : undefined));
  const over = end && end.title + end.text;
  useEffect(() => {if (end) onEnd(end);}, [over]); // eslint-disable-line react-hooks/exhaustive-deps
  const [asked] = useState(Date.now);
  const waiting = !!signed || !!status?.processing;
  const label = saved.request ? 'Reserve' : 'Pay';
  const stuck = !!signed && !status?.processing && !confirm.isPending && !pay.isPending;
  if (q.error instanceof ApiError && q.error.status === 401) {
    return <Notice title="Sign in again" text={signed ? 'Then check your bookings before paying again.' : 'Sign in to finish booking.'} action="Sign in" onPress={() => router.push('/sign-in')} />;
  }
  return (
    <Frame footer={waiting ? <>
      <Problem text={confirm.error instanceof ApiError && confirm.error.status ? confirm.error.message : undefined} />
      <View accessibilityLiveRegion="polite" style={{flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48}}>
        {!stuck && <ActivityIndicator color={color.yellow} />}
        <T style={{flex: 1}}>{stuck ? 'We haven’t confirmed your payment yet. Please do not pay again. Checking never charges you twice.'
          : now - asked < 30_000 ? 'Confirming your payment…' : 'Still confirming. You can close this and check your bookings. Please do not pay again.'}</T>
      </View>
      {stuck && <Button title="Check again" busy={q.isPending} onPress={() => void once(() => confirm.mutateAsync(signed))} />}
    </> : <>
      {!!saved.slot && !!status?.others && <T v="small" tint={color.yellow} accessibilityLiveRegion="polite">{othersLine(status.others)}</T>}
      {mode === 'fake' && <>
        <T v="strong" accessibilityRole="header">Test payment</T>
        <T v="small">Choose how the simulated payment ends.</T>
      </>}
      {!!saved.session && !!saved.tried && !pay.isPending && <T v="small">Just paid? It can take a minute to show here. Please don’t pay twice.</T>}
      <Problem text={pay.error?.message ?? (q.error ? 'Unable to check payment status. Retrying…' : undefined)} />
      <Button title={`${label} ${rupees(saved.breakdown.total)}`} busy={pay.isPending && !pay.variables} disabled={!status || pay.isPending} onPress={() => void once(() => pay.mutateAsync(false))} />
      {mode === 'fake' && <Button outline title="Make it fail" busy={pay.isPending && pay.variables} disabled={!status || pay.isPending} onPress={() => void once(() => pay.mutateAsync(true))} />}
    </>}>
      <TestNote mode={mode} />
      <Item tag={saved.tag} title={saved.title} kind={saved.kind} slot={saved.slot} />
      <Bill {...saved.breakdown} />
      <Terms tag={saved.tag} kind={saved.kind} slot={saved.slot} request={saved.request} />
    </Frame>
  );
}

/** Any other mode needs a newer app. */
const PAYS = ['fake', 'test'];
function Website() {
  return (
    <Notice title="Finish on the website" text="This version of the app can’t take payments yet. Sign in to Aegis in your browser with the same account and book there. Nothing was charged here."
      action="Open the website" onPress={() => {Linking.openURL(API_URL).catch(() => {});}}>
      <Button outline title="Go back" onPress={() => router.canGoBack() ? router.back() : router.replace('/')} />
    </Notice>
  );
}

export function Checkout({username, mode, provider, target}: {username: string; mode: string; provider?: string; target?: Target}) {
  const q = useQuery({...savedQuery(username), enabled: PAYS.includes(mode)});
  const [done, setDone] = useState<End & {paymentId: string; slot?: number | null}>();
  const saved = q.data;
  if (!PAYS.includes(mode)) return <Website />;
  const finish = (s: Saved) => (end: End) => {
    if (end.next === 'bookings' && end !== lost) haptic.success();
    else haptic.error();
    setDone({...end, paymentId: s.paymentId, slot: s.slot});
    void keep(username, null);
    void client.invalidateQueries({queryKey: ['mine']});
    void client.invalidateQueries({queryKey: ['detail', s.coachId]});
  };
  if (done) {
    const booked = done.next === 'bookings';
    const act = () => {
      if (booked) return router.dismissTo('/bookings');
      if (done?.next === 'again' && target) return setDone(undefined);
      return router.canGoBack() ? router.back() : router.replace('/');
    };
    return (
      <ScrollView contentContainerStyle={{flexGrow: 1, justifyContent: 'center'}}>
        {booked && <Stack.Screen options={{title: '', headerBackVisible: false, gestureEnabled: false}} />}
        <Notice title={done.title} text={(booked && done.slot ? when(done.slot) + '\n' : '') + done.text} onPress={act}
          action={booked ? 'View my bookings' : done.next === 'time' ? 'Choose another time' : done.next === 'again' && target ? 'Start again' : 'Go back'}>
          {done.receipt && <Button outline title="View receipt" onPress={() => router.push(receiptHref(done?.paymentId ?? ''))} />}
        </Notice>
      </ScrollView>
    );
  }
  if (q.isError) return <Notice title="Couldn’t open checkout" text="Check your bookings before paying again." action="Try again" onPress={() => void q.refetch()} />;
  if (q.isPending) return <View style={{padding: edge, gap: 14}}><Bone height={96} /><Bone height={140} /></View>;
  // A payment that may have gone through always comes first, whatever was opened.
  if (saved && (saved.signed || !target || sameTarget(saved, target))) {
    return <Pay key={saved.paymentId} username={username} saved={saved} mode={mode} onEnd={finish(saved)} />;
  }
  return target ? <Review username={username} target={target} mode={mode} phoned={provider === 'cashfree'} />
    : <Notice title="No open checkout" text="Choose an offer to book a session." action="Explore coaches" onPress={() => router.dismissTo('/')} />;
}
