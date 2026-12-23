import {useMutation} from '@tanstack/react-query';
import {router} from 'expo-router';
import {useRef, useState} from 'react';
import {exportPart, shareExport} from '@/lib/account';
import {haptic} from '@/lib/haptics';
import type {Me} from '@/lib/types';
import {Gate, Group, Page, Row} from '@/ui/account/parts';
import {Button, Problem, T} from '@/ui/kit';
import {color} from '@/ui/theme';

function Data({me}: {me: Me}) {
  const part = useRef(exportPart());
  const [page, setPage] = useState(0);
  const [note, setNote] = useState('');
  const [next, setNext] = useState('Get a copy of my data');
  const share = useMutation({
    mutationFn: () => {
      setNote('');
      return shareExport(me.username, part.current, setPage);
    },
    onSuccess: result => {
      const more = result.part.number > 1;
      part.current = result.part;
      if (result.shared) haptic.success();
      setNext(!result.shared ? 'Open the share sheet again' : more ? 'Share part ' + result.part.number : 'Get a copy of my data');
      setNote(!result.shared ? 'Nothing was shared. Your copy is ready when you are.' : more ? 'There is more. Share the next part to continue.' : 'All done. Keep your copy private.');
    },
    onError: () => {
      haptic.error();
      setNext('Try again');
    },
    onSettled: () => setPage(0),
  });
  return <>
    <T v="title" accessibilityRole="header">Get a copy</T>
    <T tint={color.muted}>Your copy includes private marketplace data, such as your bookings, messages and any coach evidence. It opens in the share sheet as JSON text, so you can save it or send it to yourself.</T>
    <Button title={next} busy={share.isPending} onPress={() => share.mutate()} />
    {(page > 0 || !!note) && <T v="small" accessibilityLiveRegion="polite">{page > 0 ? `Preparing page ${page}…` : note}</T>}
    <Problem text={share.error?.message} />
    <Group title="Leave Aegis"><Row icon="trash" danger title="Delete account" disabled={share.isPending} onPress={() => router.push('/account/delete')} /></Group>
  </>;
}
export default function DataScreen() {
  return <Gate minor title="Your data">{me => <Page title="Your data"><Data me={me} /></Page>}</Gate>;
}
