import {useMutation, useQuery} from '@tanstack/react-query';
import {useState} from 'react';
import {confirm, googleQuery, recoveryQuery} from '@/lib/account';
import {api} from '@/lib/api';
import {linkGoogle} from '@/lib/google';
import {haptic} from '@/lib/haptics';
import {client} from '@/lib/queries';
import type {Me} from '@/lib/types';
import {Failed, Gate, Loading, Page, secret} from '@/ui/account/parts';
import {Button, Field, Notice, Problem, T} from '@/ui/kit';
import {color} from '@/ui/theme';

function Google({me}: {me: Me}) {
  const [password, setPassword] = useState('');
  const q = useQuery(recoveryQuery);
  const offered = useQuery(googleQuery);
  const google = q.data?.google;
  const change = useMutation({
    mutationFn: async (remove: boolean) => {
      if (!remove) return linkGoogle(me.username, password);
      await api('google_unlink', {username: me.username, password});
      return true;
    },
    onSuccess: done => {
      if (!done) return;
      setPassword('');
      haptic.success();
      return client.invalidateQueries({queryKey: ['recovery']});
    },
    onError: () => haptic.error(),
  });
  if (q.isPending || offered.isPending) return <Loading />;
  if (!q.data) return <Failed q={q} />;
  if (!google && !offered.data) return offered.isError ? <Failed q={offered} /> : <Notice title="Not available yet" text="Google sign-in isn’t switched on here." />;
  if (google && !google.passwordSet) {
    return <><T v="title">Linked</T><T tint={color.muted}>You sign in with Google. To use a password as well, go back and choose “Set a password”. You’ll need a recovery code.</T></>;
  }
  const submit = () => google
    ? confirm('Remove Google sign-in?', 'You’ll sign in with your password instead.', 'Remove', () => change.mutate(true))
    : change.mutate(false);
  return <>
    <T v="title">{google ? 'Linked' : 'Not linked'}</T>
    <T tint={color.muted}>{google ? 'You can sign in with Google or your password.' : 'Sign in with your Google account as well as your password. Aegis stores only an ID from Google, not your email.'}</T>
    <Field {...secret} label="Current password" value={password} onChangeText={t => {setPassword(t); if (change.isError) change.reset();}} />
    <Problem text={change.error?.message} />
    <Button outline={!!google} title={google ? 'Remove Google sign-in' : 'Link Google account'} busy={change.isPending} disabled={password.length < 10} onPress={submit} />
  </>;
}
export default function GoogleScreen() {
  return <Gate title="Google sign-in">{me => <Page title="Google sign-in"><Google me={me} /></Page>}</Gate>;
}
