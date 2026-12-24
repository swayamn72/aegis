import {FlashList} from '@shopify/flash-list';
import {useInfiniteQuery, useQuery} from '@tanstack/react-query';
import {router, useFocusEffect} from 'expo-router';
import {useCallback, useState} from 'react';
import {View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {nowSeconds, when} from '@/lib/format';
import {bookingsQuery, client, useMe} from '@/lib/queries';
import {ago, invitesQuery, openTeamChat, openTeammates, refreshTeam, teamChatsQuery, type TeamChat} from '@/lib/teammates';
import type {Booking} from '@/lib/types';
import {TabScreen, usePull} from '@/ui/Screen';
import {Avatar} from '@/ui/Face';
import {Bone, Button, Choice, Icon, Notice, Problem, T, Tap} from '@/ui/kit';
import {Requests} from '@/ui/teammates/Requests';
import {color, edge, font} from '@/ui/theme';
import {openChat} from './bookings';

type Row = {key: string; at: number; name: string; text: string; time?: string; unread?: boolean; open: () => void};
const teamRow = (c: TeamChat): Row => ({key: 't' + c.id, at: c.at, name: c.tag, text: c.text || 'Say hello!', time: ago(c.at), unread: c.unread, open: () => openTeamChat(c.id, c.tag)});
// The server gives no last message time for bookings, so use the session or request time.
const bookingRow = (b: Booking): Row => ({
  key: 'b' + b.id, at: b.slot && b.slot <= nowSeconds() ? b.slot : b.created, name: b.incoming ? b.player : b.coach,
  text: [b.title || 'Coaching session', b.slot && when(b.slot)].filter(Boolean).join(' · '), open: () => openChat(b),
});

function Item({row}: {row: Row}) {
  return (
    <Tap onPress={row.open} accessibilityLabel={(row.unread ? 'Unread chat with ' : 'Chat with ') + row.name}
      style={{flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12, borderBottomWidth: 1, borderColor: color.line}}>
      <Avatar name={row.name} />
      <View style={{flex: 1, minWidth: 0}}>
        <View style={{flexDirection: 'row', alignItems: 'baseline', gap: 8}}>
          <T v="strong" numberOfLines={1} style={{flex: 1}}>{row.name}</T>{row.time && <T v="small" tint={color.dim}>{row.time}</T>}
        </View>
        <T v="small" numberOfLines={1} tint={row.unread ? color.ivory : undefined} style={row.unread && {fontFamily: font.semi}}>{row.text}</T>
      </View>
      {row.unread ? <View style={{width: 10, height: 10, borderRadius: 5, backgroundColor: color.yellow}} /> : <Icon name="right" size={18} tint={color.muted} />}
    </Tap>
  );
}

export default function Inbox() {
  const {top} = useSafeAreaInsets();
  const me = useMe();
  const signedIn = !!me.data;
  const [requests, setRequests] = useState(false);
  const bookings = useInfiniteQuery({...bookingsQuery, enabled: signedIn});
  const team = useQuery({...teamChatsQuery, enabled: signedIn, refetchInterval: 30_000});
  const invites = useQuery({...invitesQuery, enabled: signedIn, refetchInterval: 30_000});
  const refresh = usePull(() => Promise.all([bookings.refetch(), refreshTeam()]));
  // Tabs stay mounted, so coming back must ask again.
  useFocusEffect(useCallback(() => {
    if (!signedIn) return;
    void client.invalidateQueries({queryKey: teamChatsQuery.queryKey});
    void client.invalidateQueries({queryKey: invitesQuery.queryKey});
  }, [signedIn]));
  if (me.isSuccess && !me.data) {
    return <TabScreen title="Inbox"><Notice title="Talk before you play" text="Sign in to chat with coaches and teammates." action="Sign in" onPress={() => router.push('/sign-in')} /></TabScreen>;
  }
  const booked = bookings.data?.pages.flatMap(p => p.requests).filter(b => b.status === 'accepted' || b.status === 'completed') ?? [];
  const rows = [...(team.data ?? []).map(teamRow), ...booked.map(bookingRow)].sort((a, b) => b.at - a.at);
  const unread = team.data?.filter(c => c.unread).length ?? 0;
  const waiting = invites.data?.incoming.length ?? 0;
  const failed = (!bookings.data && bookings.error) || (!team.data && team.error);
  const retry = () => {
    if (!bookings.data) void bookings.refetch();
    if (!team.data) void team.refetch();
  };
  const segments = <View style={{flexDirection: 'row', gap: 8}}>
    <Choice on={!requests} label={unread ? `Chats · ${unread} new` : 'Chats'} onPress={() => setRequests(false)} />
    <Choice on={requests} label={waiting ? `Requests · ${waiting}` : 'Requests'} onPress={() => setRequests(true)} />
  </View>;
  if (requests) return <TabScreen title="Inbox" refresh={refresh}>{segments}<Requests /></TabScreen>;
  return (
    <View style={{flex: 1, backgroundColor: color.ink, paddingTop: top}}>
      <FlashList data={rows} keyExtractor={r => r.key} renderItem={({item}) => <Item row={item} />} refreshControl={refresh}
        contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{paddingHorizontal: edge, paddingBottom: 110}}
        ListHeaderComponent={<View style={{gap: 12, paddingBottom: 8}}>
          <T v="display" accessibilityRole="header" style={{marginTop: 12}}>Inbox</T>{segments}
          {rows.length > 0 && failed && <Tap onPress={retry}><Problem text="Some chats couldn’t load. Tap to try again." /></Tap>}
        </View>}
        ListEmptyComponent={failed ? <Notice title="Couldn’t load chats" text={failed.message} action="Try again" onPress={retry} />
          : bookings.isPending || team.isPending ? <View style={{gap: 12}}><Bone height={72} /><Bone height={72} /></View>
          : <Notice title="No chats yet" text="A chat opens as soon as a booking or a teammate request is accepted." action="Find teammates" onPress={openTeammates} />}
        ListFooterComponent={bookings.hasNextPage ? <Button outline title="Load older" busy={bookings.isFetchingNextPage} onPress={() => void bookings.fetchNextPage()} style={{marginTop: 12}} /> : null} />
    </View>
  );
}
