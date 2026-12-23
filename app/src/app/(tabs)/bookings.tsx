import {useInfiniteQuery, useMutation} from '@tanstack/react-query';
import {router} from 'expo-router';
import {useState} from 'react';
import {Alert, Platform, View} from 'react-native';
import {api} from '@/lib/api';
import {mascotFor, money, when} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {bookingsQuery, client, useMe} from '@/lib/queries';
import type {Booking} from '@/lib/types';
import {TabScreen, usePull} from '@/ui/Screen';
import {Avatar, Bone, Button, Choice, Notice, Problem, T, Verified} from '@/ui/kit';
import {color, font} from '@/ui/theme';

const label = {pending: 'Waiting for reply', accepted: 'Confirmed', declined: 'Declined', cancelled: 'Cancelled', expired: 'Expired', completed: 'Completed'};

export function openChat(b: Booking) {
  router.push({pathname: '/chat/[id]', params: {id: b.id, name: b.incoming ? b.player : b.coach}});
}

function Card({b}: {b: Booking}) {
  const other = b.incoming ? b.player : b.coach;
  const act = useMutation({
    mutationFn: (status: string) => api('respond', {id: b.id, status}),
    onSuccess: () => haptic.success(), onError: () => haptic.error(),
    onSettled: () => client.invalidateQueries({queryKey: ['mine']}),
  });
  const cancel = () => Platform.OS === 'web' ? act.mutate('cancelled') : Alert.alert('Cancel this request?', other + ' will be told.', [
    {text: 'Keep it', style: 'cancel'}, {text: 'Cancel request', style: 'destructive', onPress: () => act.mutate('cancelled')},
  ]);
  return (
    <View style={{backgroundColor: color.surface, borderRadius: 16, borderCurve: 'continuous', padding: 14, gap: 12}}>
      <View style={{flexDirection: 'row', gap: 12, alignItems: 'center'}}>
        <Avatar who={mascotFor(other)} />
        <View style={{flex: 1}}>
          <View style={{flexDirection: 'row', alignItems: 'center', gap: 6}}>
            <T v="strong" numberOfLines={1} style={{flexShrink: 1}}>{other}</T>{(b.incoming ? b.playerVerified : b.coachVerified) && <Verified />}
          </View>
          <T v="small" numberOfLines={1}>{b.title || 'Coaching session'}</T>
          <T v="small" tint={color.ivory}>{b.slot ? when(b.slot) : 'No time needed'}</T>
        </View>
        <T v="strong">{money(b.price + (b.incoming ? 0 : b.player_fee ?? 0))}</T>
      </View>
      <T v="small" tint={b.status === 'accepted' ? color.yellow : color.muted} style={{fontFamily: font.semi}}>
        {b.incoming && b.status === 'pending' ? 'Wants to book you' : label[b.status] ?? b.status}</T>
      <Problem text={act.error?.message} />
      {b.status === 'pending' && (b.incoming
        ? <View style={{flexDirection: 'row', gap: 10}}>
            <Button outline title="Decline" disabled={act.isPending} onPress={() => act.mutate('declined')} style={{flex: 1}} />
            <Button title="Accept" busy={act.isPending} onPress={() => act.mutate('accepted')} style={{flex: 1}} />
          </View>
        : <Button outline title="Cancel request" busy={act.isPending} onPress={cancel} />)}
      {b.status === 'accepted' && <Button title="Open chat" onPress={() => openChat(b)} />}
    </View>
  );
}

export default function Bookings() {
  const me = useMe();
  const [past, setPast] = useState(false);
  const q = useInfiniteQuery({...bookingsQuery, enabled: !!me.data, refetchInterval: 30_000});
  const refresh = usePull(() => q.refetch());
  if (me.isSuccess && !me.data) {
    return <TabScreen title="Bookings"><Notice title="Your sessions live here" text="Sign in to see your requests and confirmed sessions." action="Sign in" onPress={() => router.push('/sign-in')} /></TabScreen>;
  }
  const all = q.data?.pages.flatMap(p => p.requests) ?? [];
  const active = (b: Booking) => b.status === 'pending' || b.status === 'accepted';
  const rows = all.filter(b => active(b) !== past);
  return (
    <TabScreen title="Bookings" refresh={refresh}>
      <View style={{flexDirection: 'row', gap: 8}}>
        <Choice on={!past} label="Upcoming" onPress={() => setPast(false)} /><Choice on={past} label="Past" onPress={() => setPast(true)} />
      </View>
      {q.isPending ? <><Bone height={150} /><Bone height={150} /></>
        : q.isError && !q.data ? <Notice title="Couldn’t load bookings" text={q.error.message} action="Try again" onPress={() => void q.refetch()} />
        : !rows.length ? <Notice title={past ? 'Nothing here yet' : 'No sessions coming up'} text={past ? undefined : 'Find a coach or a pro and ask for a time.'} action={past ? undefined : 'Explore coaches'} onPress={() => router.navigate('/')} />
        : rows.map(b => <Card key={b.id} b={b} />)}
      {q.hasNextPage && <Button outline title="Load older" busy={q.isFetchingNextPage} onPress={() => void q.fetchNextPage()} />}
    </TabScreen>
  );
}
