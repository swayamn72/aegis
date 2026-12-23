import {useMutation} from '@tanstack/react-query';
import {router} from 'expo-router';
import {useState} from 'react';
import {Linking, View} from 'react-native';
import {API_URL, api} from '@/lib/api';
import {isoDate, mascotFor, typeDate, type Mascot} from '@/lib/format';
import {accountChanged, useMe} from '@/lib/queries';
import type {Me} from '@/lib/types';
import {TabScreen, usePull} from '@/ui/Screen';
import {Aegi, Bone, Button, Field, Icon, Notice, Problem, T, Tap, Verified} from '@/ui/kit';
import {color} from '@/ui/theme';

function ConfirmAge() {
  const [birth, setBirth] = useState('');
  const save = useMutation({
    mutationFn: () => api('confirm_age', {birthDate: isoDate(birth)}),
    onSuccess: async () => accountChanged(await api<Me | null>('me')),
  });
  return (
    <View style={{gap: 12, backgroundColor: color.surface, borderRadius: 16, padding: 16}}>
      <T v="strong">Confirm your age</T><T v="small">Aegis is for players aged 18 and over.</T>
      <Field label="Date of birth" placeholder="DD/MM/YYYY" keyboardType="number-pad" value={birth} onChangeText={t => setBirth(typeDate(t))} />
      <Problem text={save.error?.message} />
      <Button title="Confirm" busy={save.isPending} disabled={!isoDate(birth)} onPress={() => save.mutate()} />
    </View>
  );
}

const mascots = ['play', 'orange', 'red', 'yellow'];
export default function Profile() {
  const q = useMe();
  const refresh = usePull(() => q.refetch());
  const out = useMutation({mutationFn: () => api('logout'), onSuccess: () => accountChanged(null)});
  const me = q.data;
  const link = (text: string, page: string) => (
    <Tap key={page} onPress={() => void Linking.openURL(API_URL + '/' + page)} style={{flexDirection: 'row', alignItems: 'center', minHeight: 52, borderBottomWidth: 1, borderColor: color.line}}>
      <T style={{flex: 1}}>{text}</T><Icon name="out" size={18} tint={color.muted} />
    </Tap>
  );
  return (
    <TabScreen title="Profile" refresh={refresh}>
      {q.isPending ? <Bone height={180} />
        : q.isError && me === undefined ? <Notice title="Couldn’t load your account" text={q.error.message} action="Try again" onPress={() => void q.refetch()} />
        : !me ? <Notice title="Join Aegis" text="Sign in to book coaches, chat and keep your sessions in one place." action="Sign in or create account" onPress={() => router.push('/sign-in')} />
        : <>
          <View style={{alignItems: 'center', gap: 6, paddingVertical: 12}}>
            <Aegi who={(mascots.includes(me.mascot ?? '') ? me.mascot : mascotFor(me.username)) as Mascot} size={140} />
            <View style={{flexDirection: 'row', alignItems: 'center', gap: 8}}><T v="title">@{me.username}</T>{me.verified && <Verified />}</View>
          </View>
          {!me.adult && <ConfirmAge />}
        </>}
      <View>
        {link('Community rules', 'rules.html')}{link('Terms', 'terms.html')}{link('Privacy', 'privacy.html')}{link('Help and complaints', 'grievance.html')}
      </View>
      {me && <><Problem text={out.error?.message} /><Button outline title="Sign out" busy={out.isPending} onPress={() => out.mutate()} /></>}
    </TabScreen>
  );
}
