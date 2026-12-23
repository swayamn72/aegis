import {useInfiniteQuery, useMutation, useQuery} from '@tanstack/react-query';
import {Stack, router, useLocalSearchParams, type Href} from 'expo-router';
import {useState} from 'react';
import {Platform, ScrollView, Share, View, useWindowDimensions} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {API_URL, ApiError, api} from '@/lib/api';
import {DAY, picksTime, plural, useNow, type Profile} from '@/lib/booking';
import {amount, fee, indiaTime, mascotFor, money, openSlots} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {client, detailQuery, useMe} from '@/lib/queries';
import {usePull} from '@/ui/Screen';
import {Glyph, LongText, TextLink} from '@/ui/booking/parts';
import {AMark, Aegi, Bone, Button, Icon, Line, Notice, Problem, T, Tap, Verified} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';

export default function Coach() {
  const {id, tag, verified} = useLocalSearchParams<{id: string; tag?: string; verified?: string}>();
  const {width} = useWindowDimensions();
  const {bottom} = useSafeAreaInsets();
  const q = useQuery(detailQuery(id));
  const refresh = usePull(() => q.refetch());
  const [picked, setPicked] = useState<string>();
  const me = useMe().data;
  const now = useNow();
  const d = q.data as Profile | undefined;
  const p = d?.profile;
  const name = p?.tag ?? tag ?? '';
  const own = !!p && me?.username === p.tag;
  // Pros lead with matches. The server already sorts by price.
  const offers = d ? [...d.offers].sort((a, b) => p?.pro ? +(b.kind === 'match_pack') - +(a.kind === 'match_pack') : 0) : [];
  const paid = !!d?.payments && d.payments !== 'off';
  const open = d ? openSlots(d).filter(s => s > now) : [];
  const opening = (o: Profile['offers'][number]) => open.find(s => s < now + o.valid_days * DAY);
  const canBook = (o: Profile['offers'][number]) => (!paid || !!d?.payable) && (picksTime(o, paid) ? !!opening(o) : !d?.ordersFull);
  const offer = offers.find(o => o.id === picked) ?? offers.find(canBook) ?? offers[0];
  const timed = !!offer && picksTime(offer, paid);
  const next = offer && opening(offer);
  const ready = !!offer && canBook(offer);
  const canWait = !own && !!d && (d.waitlisted || (timed && !open.length && (!paid || !!d.payable)));

  const start = d?.nextReview ?? '';
  const more = useInfiniteQuery({
    queryKey: ['reviews', id, start], enabled: false, initialPageParam: start,
    queryFn: ({pageParam}) => api<Profile>('detail', {coachId: id, reviewCursor: pageParam}), getNextPageParam: page => page.nextReview || undefined,
  });
  const reviews = [...d?.reviews ?? [], ...more.data?.pages.flatMap(page => page.reviews) ?? []];
  const moreReviews = more.data ? more.hasNextPage : !!start;
  const wait = useMutation({
    mutationFn: () => api(d?.waitlisted ? 'waitlist_leave' : 'waitlist_join', {coach: id}),
    onSuccess: () => haptic.success(), onError: () => haptic.error(),
    onSettled: () => client.invalidateQueries({queryKey: ['detail', id]}),
  });
  const share = () => void Share.share({message: `${name} on Aegis: ${[p?.pro ? 'Pro player' : 'Coach', p?.game, p?.achievement].filter(Boolean).join(' · ')}\n${API_URL}`}).catch(() => {});
  const safety = () => router.push(me ? {pathname: '/booking/report', params: {coachId: id, name}} : '/sign-in');

  if (q.isError && !d) {
    const gone = q.error instanceof ApiError && q.error.status === 404;
    return <Notice title="Couldn’t open this profile" text={q.error.message} action={gone ? 'Go back' : 'Try again'} onPress={() => gone ? router.back() : void q.refetch()} />;
  }
  return (
    <View style={{flex: 1}}>
      <Stack.Screen options={{title: p ? (p.pro ? 'Pro player' : 'Coach') : '', headerRight: () => p ? <View style={{flexDirection: 'row', gap: 6}}>
        {Platform.OS !== 'web' && <Tap hitSlop={8} accessibilityLabel={'Share ' + name} onPress={share} style={{padding: 8}}><Glyph name="share" /></Tap>}
        {!own && <Tap hitSlop={8} accessibilityLabel={'Report or block ' + name} onPress={safety} style={{padding: 8}}><Icon name="more" /></Tap>}
      </View> : null}} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" refreshControl={refresh} contentContainerStyle={{paddingHorizontal: edge, paddingBottom: 24, gap: 14}}>
        <View style={{minHeight: 190, justifyContent: 'center'}}>
          <View pointerEvents="none" style={{position: 'absolute', right: -edge, top: 0}}>
            <AMark width={width * 0.5} height={186} />
            <View style={{position: 'absolute', right: 16, bottom: 6}}><Aegi who={mascotFor(name || id)} size={width * 0.38} /></View>
          </View>
          <View style={{width: '58%', gap: 4}}>
            <View style={{flexDirection: 'row', alignItems: 'center', gap: 8}}>
              <T v="slant" accessibilityRole="header" adjustsFontSizeToFit minimumFontScale={0.5} numberOfLines={1} style={{fontSize: 56, lineHeight: 60, flexShrink: 1}}>{name}</T>
              {(p?.verified ?? !!verified) && <Verified size={20} />}
            </View>
            {p ? <>
              <T v="strong">{p.game}</T>
              <T tint={color.muted}>{[p.achievement, p.specialty].filter(Boolean).join(' · ')}</T>
            </> : <><Bone height={20} style={{width: '60%'}} /><Bone height={20} /></>}
          </View>
        </View>
        {p && <>
          {p.language && <View style={{flexDirection: 'row', gap: 10, alignItems: 'center'}}><Icon name="chat" size={20} /><T>{p.language}</T></View>}
          {(!!d.unitsCompleted || !!d.noShows) && <T tint={color.muted}>{[d.unitsCompleted && plural(d.unitsCompleted, 'session') + ' completed', d.noShows && plural(d.noShows, 'no-show')].filter(Boolean).join(' · ')}</T>}
          {p.bio && <LongText text={p.bio} />}
        </>}
        <Line />
        <T v="slant" accessibilityRole="header" style={{fontSize: 28, lineHeight: 32}}>{p?.pro ? 'Play with ' + name : 'Offers'}</T>
        {!d ? <><Bone height={70} /><Bone height={70} /></> : offers.length === 0 ? <T tint={color.muted}>No offers right now.</T> : offers.map(o => {
          const on = o.id === offer?.id;
          return (
            <Tap key={o.id} accessibilityRole="radio" accessibilityState={{checked: on}} onPress={() => {haptic.select(); setPicked(o.id);}}
              style={{borderWidth: on ? 2 : 1, margin: on ? 0 : 1, borderColor: on ? color.yellow : '#5c5b58', borderRadius: 12, borderCurve: 'continuous', padding: 14, gap: 6, backgroundColor: color.surface}}>
              <View style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
                <View style={{width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: on ? color.yellow : color.dim, alignItems: 'center', justifyContent: 'center'}}>
                  {on && <View style={{width: 12, height: 12, borderRadius: 6, backgroundColor: color.yellow}} />}
                </View>
                <View style={{flex: 1}}><T v="strong">{o.title}</T><T v="small">{amount(o.kind, o.units)}</T></View>
                <T v="strong">{money(o.price + fee(o.price, d.fees.player))}</T>
              </View>
              {on && !!o.description && <T v="small" numberOfLines={3}>{o.description}</T>}
            </Tap>
          );
        })}
        {d && <>
          {offer && <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12}}>
            <T v="small" style={{flexShrink: 1}}>{paid ? '' : 'Free during beta. '}Prices include the {d.fees.player}% service fee.</T>
            <TextLink title="Offer details" onPress={() => router.push({pathname: '/booking/offer', params: {coachId: id, offerId: offer?.id ?? ''}})} />
          </View>}
          <Line />
          <View style={{flexDirection: 'row', alignItems: 'center', gap: 10}}>
            <Icon name="star" /><T v="strong" style={{flex: 1}}>Player reviews</T>
            <T tint={color.muted}>{d.reviewCount ? `${d.rating} · ${d.reviewCount}` : 'No reviews yet'}</T>
          </View>
          {reviews.map((r, i) => (
            <View key={i} style={{gap: 2}}>
              <T style={{fontFamily: font.semi}}>{r.tag} <T tint={color.yellow} accessibilityLabel={r.rating + ' out of 5 stars'}>{'★'.repeat(r.rating)}</T></T>
              {r.text && <T tint={color.muted}>{r.text}</T>}
            </View>
          ))}
          <Problem text={more.error?.message} />
          {moreReviews && <TextLink title={more.isFetching ? 'Loading…' : 'More reviews'} disabled={more.isFetching} onPress={() => void more.fetchNextPage()} />}
        </>}
      </ScrollView>
      <View style={{paddingHorizontal: edge, paddingTop: 12, paddingBottom: Math.max(bottom, 12), gap: 10, borderTopWidth: 1, borderColor: color.line, backgroundColor: color.ink}}>
        {offer && <View style={{flexDirection: 'row', justifyContent: 'space-between', gap: 12}}>
          <T tint={color.muted}>{timed ? 'Next opening' : offer.kind === 'gameplay_review' ? 'No time slot needed' : 'Schedule after booking'}</T>
          <T style={{fontFamily: font.semi, flexShrink: 1}}>{paid && !d?.payable ? 'Not taking bookings yet' : timed ? next ? indiaTime(next) : d?.fullyBooked ? 'Fully booked' : 'No open times'
            : d?.ordersFull ? 'Fully booked' : offer.turnaround_days ? `Feedback in ${plural(offer.turnaround_days, 'day')}` : `Valid for ${plural(offer.valid_days, 'day')}`}</T>
        </View>}
        {canWait && <>
          <T v="small">{d?.waitlisted ? 'You’re on the waitlist.' : `Join the waitlist and we’ll add a notice when ${name} has an opening.`}</T>
          <Problem text={wait.error?.message} />
          <Button outline title={d?.waitlisted ? 'Leave waitlist' : 'Join waitlist'} busy={wait.isPending} onPress={() => me ? wait.mutate() : router.push('/sign-in')} />
        </>}
        {own ? <Button title="Edit availability" icon="arrow" onPress={() => router.push('/coach-tools/availability' as Href)} />
          : (ready || !canWait) && <Button title={offer && !timed ? 'Review and book' : 'Choose a time'} icon="arrow" disabled={!ready}
            onPress={() => router.push({pathname: '/book', params: {coachId: id, offerId: offer?.id ?? ''}})} />}
      </View>
    </View>
  );
}
