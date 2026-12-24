import {useQuery} from '@tanstack/react-query';
import {router} from 'expo-router';
import {useEffect} from 'react';
import {View} from 'react-native';
import {noticesQuery, type News} from '@/lib/account';
import {api} from '@/lib/api';
import {when} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {client} from '@/lib/queries';
import type {Me} from '@/lib/types';
import {usePull} from '@/ui/Screen';
import {Failed, Gate, Group, Loading, Page, Row} from '@/ui/account/parts';
import {Avatar} from '@/ui/Face';
import {Icon, T, Tap} from '@/ui/kit';
import {color, font} from '@/ui/theme';

function Notices({me}: {me: Me}) {
  const q = useQuery({...noticesQuery, staleTime: 0});
  const refresh = usePull(() => q.refetch());
  const unseen = q.data?.unseen ?? 0;
  // Clear the count but keep the dots, so what's new is still clear on this visit.
  useEffect(() => {
    if (!unseen) return;
    api<News>('notices_seen').then(reply => client.setQueryData(noticesQuery.queryKey, old => old && {...old, unseen: reply.unseen}), () => {});
  }, [unseen]);
  return (
    <Page title="Notifications" refresh={refresh}>
      {q.isPending ? <Loading /> : !q.data ? <Failed q={q} /> : !q.data.notices.length
        ? <View style={{gap: 6}}><T v="title">You’re all caught up</T><T tint={color.muted}>When a coach you’re waiting for opens a time, you’ll see it here.</T></View>
        : <Group title="Last 30 days">
          {q.data.notices.map(n => {
            const text = n.kind === 'slot_open' ? `A time opened with @${n.tag}` : `News from @${n.tag}`;
            return (
              <Tap key={n.id} accessibilityLabel={(n.seen ? '' : 'New. ') + text} onPress={() => {haptic.select(); router.push({pathname: '/coach/[id]', params: {id: n.coach, tag: n.tag}});}}
                style={{flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, minHeight: 68}}>
                <Avatar name={n.tag} size={44} />
                <View style={{flex: 1, minWidth: 0}}><T style={{fontFamily: n.seen ? font.body : font.semi}}>{text}</T><T v="small">{when(n.created)}</T></View>
                {!n.seen && <View style={{width: 9, height: 9, borderRadius: 5, backgroundColor: color.yellow}} />}
                <Icon name="right" size={17} tint={color.dim} />
              </Tap>
            );
          })}
        </Group>}
      <Group title="More updates" note="This app doesn’t send alerts to your lock screen yet, so check here and in your inbox.">
        <Row icon="calendar" title="Bookings" text="Requests and session updates" onPress={() => router.dismissTo('/bookings')} />
        <Row icon="message" title="Inbox" text={me.inboxActivity ? 'Something new from teammates' : 'Teammate requests and chats'} onPress={() => router.dismissTo('/inbox')} />
      </Group>
    </Page>
  );
}
export default function Notifications() {
  return <Gate title="Notifications">{me => <Notices me={me} />}</Gate>;
}
