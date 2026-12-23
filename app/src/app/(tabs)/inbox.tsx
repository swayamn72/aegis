import {useInfiniteQuery} from '@tanstack/react-query';
import {router} from 'expo-router';
import {View} from 'react-native';
import {mascotFor, when} from '@/lib/format';
import {bookingsQuery, useMe} from '@/lib/queries';
import {TabScreen, usePull} from '@/ui/Screen';
import {Avatar, Bone, Button, Icon, Notice, T, Tap} from '@/ui/kit';
import {color} from '@/ui/theme';
import {openChat} from './bookings';

export default function Inbox() {
  const me = useMe();
  const q = useInfiniteQuery({...bookingsQuery, enabled: !!me.data});
  const refresh = usePull(() => q.refetch());
  if (me.isSuccess && !me.data) {
    return <TabScreen title="Inbox"><Notice title="Talk before you play" text="Sign in to chat with the people you’ve booked." action="Sign in" onPress={() => router.push('/sign-in')} /></TabScreen>;
  }
  const chats = q.data?.pages.flatMap(p => p.requests).filter(b => b.status === 'accepted' || b.status === 'completed') ?? [];
  return (
    <TabScreen title="Inbox" refresh={refresh}>
      {q.isPending ? <><Bone height={72} /><Bone height={72} /></>
        : q.isError && !q.data ? <Notice title="Couldn’t load chats" text={q.error.message} action="Try again" onPress={() => void q.refetch()} />
        : !chats.length ? <Notice title="No chats yet" text="A chat opens as soon as a booking is accepted." />
        : chats.map(b => {
          const other = b.incoming ? b.player : b.coach;
          return (
            <Tap key={b.id} onPress={() => openChat(b)} accessibilityLabel={'Chat with ' + other}
              style={{flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12, borderBottomWidth: 1, borderColor: color.line}}>
              <Avatar who={mascotFor(other)} />
              <View style={{flex: 1}}><T v="strong" numberOfLines={1}>{other}</T><T v="small" numberOfLines={1}>{[b.title, b.slot && when(b.slot)].filter(Boolean).join(' · ')}</T></View>
              <Icon name="right" size={18} tint={color.muted} />
            </Tap>
          );
        })}
      {q.hasNextPage && <Button outline title="Load older" busy={q.isFetchingNextPage} onPress={() => void q.fetchNextPage()} />}
    </TabScreen>
  );
}
