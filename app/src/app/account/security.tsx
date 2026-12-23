import {useQuery} from '@tanstack/react-query';
import {router} from 'expo-router';
import {googleQuery, recoveryQuery} from '@/lib/account';
import {usePull} from '@/ui/Screen';
import {Failed, Gate, Group, Loading, Page, Row} from '@/ui/account/parts';

function Security() {
  const q = useQuery(recoveryQuery);
  const google = useQuery(googleQuery);
  const refresh = usePull(() => Promise.all([q.refetch(), google.refetch()]));
  const s = q.data;
  const noPassword = !!s?.google && !s.google.passwordSet;
  return (
    <Page title="Security and privacy" refresh={refresh}>
      {q.isPending ? <Loading /> : !s ? <Failed q={q} /> : (
        <Group title="Signing in" note={s.remaining ? undefined : 'You have no recovery codes left. Create new ones so you never get locked out.'}>
          <Row icon="lock" title={noPassword ? 'Set a password' : 'Change password'} text="Uses one recovery code" onPress={() => router.push({pathname: '/sign-in', params: {mode: 'recover'}})} />
          {(s.google || google.data) && <Row icon="user" title="Google sign-in" value={s.google ? 'Linked' : 'Not linked'} onPress={() => router.push('/account/google')} />}
          <Row icon="key" title="Recovery codes" value={s.remaining + ' left'} onPress={() => router.push('/account/recovery')} />
          <Row icon="phone" title="Signed-in devices" onPress={() => router.push('/account/devices')} />
        </Group>
      )}
      <Group title="Privacy">
        <Row icon="block" title="Blocked people" onPress={() => router.push('/account/blocked')} />
        <Row icon="download" title="Your data" text="Get a copy or delete your account" onPress={() => router.push('/account/data')} />
      </Group>
    </Page>
  );
}
export default function SecurityScreen() {
  return <Gate title="Security and privacy">{() => <Security />}</Gate>;
}
