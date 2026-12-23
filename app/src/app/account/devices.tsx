import {useMutation, useQuery} from '@tanstack/react-query';
import {router} from 'expo-router';
import {View} from 'react-native';
import {confirm, devicesQuery, fullDate, lastUsed, type Device} from '@/lib/account';
import {api} from '@/lib/api';
import {haptic} from '@/lib/haptics';
import {accountChanged, client} from '@/lib/queries';
import {usePull} from '@/ui/Screen';
import {Failed, Gate, Glyph, Group, Loading, Page, Row} from '@/ui/account/parts';
import {Problem, T, Tap} from '@/ui/kit';
import {color, font} from '@/ui/theme';

function Devices() {
  const q = useQuery(devicesQuery);
  const refresh = usePull(() => q.refetch());
  const out = useMutation({
    mutationFn: (d: Device | null) => d ? api('device_revoke', {family: d.family}) : api('logout_all'),
    onSuccess: (_, d) => {
      haptic.success();
      if (d && !d.current) return client.invalidateQueries({queryKey: ['devices']});
      accountChanged(null);
      router.dismissTo('/profile');
    },
    onError: () => haptic.error(),
  });
  const ask = (d: Device) => confirm(`Sign out of ${d.current ? 'this device' : d.label}?`, d.current ? 'You’ll need to sign in again.' : 'It will need to sign in again.', 'Sign out', () => out.mutate(d));
  return (
    <Page title="Signed-in devices" refresh={refresh}>
      {q.isPending ? <Loading /> : !q.data ? <Failed q={q} /> : <>
        {!q.data.length ? <T tint={color.muted}>No phones signed in.</T> : (
          <Group note="Browser sessions aren’t listed here, but signing out everywhere ends them too.">
            {q.data.map(d => (
              <View key={d.family} style={{flexDirection: 'row', alignItems: 'center', gap: 14, paddingLeft: 16, minHeight: 76}}>
                <Glyph name="phone" tint={d.current ? color.yellow : color.ivory} />
                <View style={{flex: 1, minWidth: 0, paddingVertical: 10}}>
                  <T style={{fontFamily: font.semi}}>{d.label}</T>
                  {d.current ? <T v="small" tint={color.yellow}>This device</T> : <T v="small">Last used {lastUsed(d.lastUsed)}</T>}
                  <T v="small" tint={color.dim}>Signed in {fullDate(d.created)}</T>
                </View>
                <Tap disabled={out.isPending} accessibilityLabel={`Sign out ${d.label}${d.current ? ', this device' : ''}`} onPress={() => ask(d)}
                  style={{minHeight: 44, justifyContent: 'center', paddingHorizontal: 16}}><T tint={color.error} style={{fontFamily: font.semi}}>Sign out</T></Tap>
              </View>
            ))}
          </Group>
        )}
        <Problem text={out.error?.message} />
        <Group><Row danger title="Sign out of all devices" disabled={out.isPending}
          onPress={() => confirm('Sign out everywhere?', 'This ends this session and every other phone and browser session.', 'Sign out', () => out.mutate(null))} /></Group>
      </>}
    </Page>
  );
}
export default function DevicesScreen() {
  return <Gate title="Signed-in devices">{() => <Devices />}</Gate>;
}
