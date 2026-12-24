import {router} from 'expo-router';
import {memo} from 'react';
import {View} from 'react-native';
import {availability, duration, fee, gameName, money} from '@/lib/format';
import {client, detailQuery} from '@/lib/queries';
import type {Kind, Listing} from '@/lib/types';
import {Avatar} from '@/ui/Face';
import {Icon, T, Tap, Verified} from './kit';
import {color} from './theme';

/** Start loading on touch down, so the profile is usually there when the slide ends. */
export const warm = (id: string) => void client.prefetchQuery(detailQuery(id));
export const openCoach = (c: Listing) =>
  router.push({pathname: '/coach/[id]', params: {id: c.id, tag: c.tag, verified: c.verified ? '1' : ''}});

export const CoachRow = memo(function CoachRow({coach, kind, percent}: {coach: Listing; kind: Kind; percent: number}) {
  const total = money(coach.price + fee(coach.price, percent));
  return (
    <Tap onPressIn={() => warm(coach.id)} onPress={() => openCoach(coach)} accessibilityLabel={`${coach.tag}, ${coach.specialty ?? ''}, ${total}`}
      style={{flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: color.line}}>
      <Avatar name={coach.tag} size={60} />
      <View style={{flex: 1, minWidth: 0, gap: 1}}>
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 6}}>
          <T v="strong" numberOfLines={1} style={{flexShrink: 1}}>{coach.tag}</T>{coach.verified && <Verified />}
        </View>
        <T v="small" numberOfLines={1}>{coach.specialty || gameName(coach.offer_game)}</T>
        <T v="small" tint={color.dim} numberOfLines={1}>{availability(coach)}</T>
      </View>
      <View style={{alignItems: 'flex-end'}}>
        <T v="strong">{total}</T><T v="small">{kind === 'gameplay_review' ? 'Review' : duration(coach.units)}</T>
      </View>
      <Icon name="right" size={18} tint={color.muted} />
    </Tap>
  );
});
