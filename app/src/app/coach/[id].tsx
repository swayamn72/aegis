import {useQuery} from '@tanstack/react-query';
import {Stack, router, useLocalSearchParams} from 'expo-router';
import {useState} from 'react';
import {ScrollView, View, useWindowDimensions} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {amount, fee, indiaTime, mascotFor, money, needsTime, openSlots} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {detailQuery} from '@/lib/queries';
import {usePull} from '@/ui/Screen';
import {AMark, Aegi, Bone, Button, Icon, Line, Notice, T, Tap, Verified} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';

export default function Coach() {
  const {id, tag, verified} = useLocalSearchParams<{id: string; tag?: string; verified?: string}>();
  const {width} = useWindowDimensions();
  const {bottom} = useSafeAreaInsets();
  const q = useQuery(detailQuery(id));
  const refresh = usePull(() => q.refetch());
  const [picked, setPicked] = useState<string>();
  const d = q.data;
  const p = d?.profile;
  const offer = d?.offers.find(o => o.id === picked) ?? d?.offers[0];
  const open = d ? openSlots(d) : [];
  const full = !!d && (d.fullyBooked || !!d.ordersFull);
  const ready = !!offer && !full && (!needsTime(offer) || open.length > 0);
  const name = p?.tag ?? tag ?? '';

  if (q.isError && !d) {
    return <Notice title="Couldn’t open this profile" text={q.error.message} action="Try again" onPress={() => void q.refetch()} />;
  }
  return (
    <View style={{flex: 1}}>
      <Stack.Screen options={{title: p ? (p.pro ? 'Pro player' : 'Coach') : ''}} />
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
          {p.bio && <T>{p.bio}</T>}
        </>}
        <Line />
        <T v="slant" accessibilityRole="header" style={{fontSize: 28, lineHeight: 32}}>{p?.pro ? 'Play with ' + name : 'Offers'}</T>
        {!d ? <><Bone height={70} /><Bone height={70} /></> : d.offers.length === 0 ? <T tint={color.muted}>No offers right now.</T> : d.offers.map(o => {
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
              {on && o.description && <T v="small">{o.description}</T>}
            </Tap>
          );
        })}
        {d && <>
          <T v="small">Prices include the {d.fees.player}% service fee.</T>
          <Line />
          <View style={{flexDirection: 'row', alignItems: 'center', gap: 10}}>
            <Icon name="star" /><T v="strong" style={{flex: 1}}>Player reviews</T>
            <T tint={color.muted}>{d.reviewCount ? `${d.rating} · ${d.reviewCount}` : 'No reviews yet'}</T>
          </View>
          {d.reviews.map((r, i) => (
            <View key={i} style={{gap: 2}}>
              <T style={{fontFamily: font.semi}}>{r.tag} <T tint={color.yellow} accessibilityLabel={r.rating + ' out of 5 stars'}>{'★'.repeat(r.rating)}</T></T>
              {r.text && <T tint={color.muted}>{r.text}</T>}
            </View>
          ))}
        </>}
      </ScrollView>
      <View style={{paddingHorizontal: edge, paddingTop: 12, paddingBottom: Math.max(bottom, 12), gap: 10, borderTopWidth: 1, borderColor: color.line, backgroundColor: color.ink}}>
        {offer && needsTime(offer) && <View style={{flexDirection: 'row', justifyContent: 'space-between', gap: 12}}>
          <T tint={color.muted}>Next opening</T>
          <T style={{fontFamily: font.semi, flexShrink: 1}}>{full ? 'Fully booked' : open[0] ? indiaTime(open[0]) : 'No open times'}</T>
        </View>}
        <Button title={offer && !needsTime(offer) ? 'Review and book' : 'Choose a time'} icon="arrow" disabled={!ready}
          onPress={() => router.push({pathname: '/book', params: {coachId: id, offerId: offer?.id ?? ''}})} />
      </View>
    </View>
  );
}
