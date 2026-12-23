import {useMutation, useQuery} from '@tanstack/react-query';
import {router, type Href} from 'expo-router';
import {useState, type ReactElement, type ReactNode} from 'react';
import {View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {confirm, noticesQuery, openPage} from '@/lib/account';
import {api} from '@/lib/api';
import {isoDate, mascotFor, typeDate, type Mascot} from '@/lib/format';
import {accountChanged, useMe} from '@/lib/queries';
import type {Me} from '@/lib/types';
import {usePull} from '@/ui/Screen';
import {Group, Row} from '@/ui/account/parts';
import {AMark, Aegi, Bone, Button, Field, Notice, Problem, T, Tap, Verified} from '@/ui/kit';
import {color, edge} from '@/ui/theme';

/** TabScreen, but the keyboard never covers the date of birth. */
function Screen({refresh, children}: {refresh: ReactElement<any>; children: ReactNode}) {
  const {top} = useSafeAreaInsets();
  return (
    <View style={{flex: 1, backgroundColor: color.ink, paddingTop: top}}>
      <KeyboardAwareScrollView bottomOffset={90} contentInsetAdjustmentBehavior="automatic" refreshControl={refresh} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive"
        contentContainerStyle={{paddingHorizontal: edge, paddingBottom: 110, gap: 12}}>
        <T v="display" accessibilityRole="header" style={{marginTop: 12}}>Profile</T>
        {children}
      </KeyboardAwareScrollView>
    </View>
  );
}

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
const go = (to: string) => router.push(to as Href);

export default function Profile() {
  const q = useMe();
  const me: (Me & {pro?: boolean}) | null | undefined = q.data;
  const news = useQuery({...noticesQuery, enabled: !!me?.adult});
  const refresh = usePull(() => Promise.all([q.refetch(), me?.adult ? news.refetch() : null]));
  const out = useMutation({mutationFn: () => api('logout'), onSuccess: () => accountChanged(null)});
  return (
    <Screen refresh={refresh}>
      {q.isPending ? <Bone height={180} />
        : q.isError && me === undefined ? <Notice title="Couldn’t load your account" text={q.error.message} action="Try again" onPress={() => void q.refetch()} />
        : !me ? <Notice title="Join Aegis" text="Sign in to book coaches, chat and keep your sessions in one place." action="Sign in or create account" onPress={() => router.push('/sign-in')} />
        : <View style={{gap: 22, paddingBottom: 10}}>
          <Tap disabled={!me.adult} accessibilityLabel={`@${me.username}${me.verified ? ', verified' : ''}. Edit player profile`} onPress={() => go('/account/player-profile')} style={{flexDirection: 'row', alignItems: 'center', minHeight: 140}}>
            <View style={{position: 'absolute', right: -edge, top: -6}}><AMark width={170} height={146} /></View>
            <View style={{flex: 1, minWidth: 0, gap: 4}}>
              <View style={{flexDirection: 'row', alignItems: 'center', gap: 8}}><T v="title" numberOfLines={1} style={{flexShrink: 1}}>@{me.username}</T>{me.verified && <Verified />}</View>
              {me.adult && <T v="small" tint={color.yellow}>Edit profile and mascot</T>}
            </View>
            <Aegi who={(mascots.includes(me.mascot ?? '') ? me.mascot : mascotFor(me.username)) as Mascot} size={136} />
          </Tap>
          {me.adult ? <>
            <Group>
              <Row icon="card" title="My player card" text="How teammates find you" onPress={() => go('/teammates/card')} />
              <Row icon="case" title={me.pro ? 'Pro tools' : 'Coach tools'} text="Offers, times and requests" onPress={() => go('/coach-tools')} />
              <Row icon="target" title="Training" onPress={() => go('/training')} />
              {me.payments && <Row icon="chart" title="Payments" text="Receipts and refunds" onPress={() => go('/payments')} />}
            </Group>
            <Group>
              <Row icon="bell" title="Notifications" count={news.data?.unseen} onPress={() => go('/account/notifications')} />
              <Row icon="shield" title="Security and privacy" onPress={() => go('/account/security')} />
              <Row icon="block" title="Blocked people" onPress={() => go('/account/blocked')} />
            </Group>
          </> : <>
            <ConfirmAge />
            <Group><Row icon="download" title="Your data" text="Get a copy or delete your account" onPress={() => go('/account/data')} /></Group>
          </>}
        </View>}
      <View style={{gap: 22}}>
        <Group>
          <Row icon="target" title="Your Aegi and picks" text="Companion, goal and game" onPress={() => go('/onboarding/preferences')} />
          <Row icon="help" title="Help" text="Support, decisions and appeals" onPress={() => go('/account/help')} />
          <Row out title="Community rules" onPress={() => openPage('rules')} />
          <Row out title="Terms" onPress={() => openPage('terms')} />
          <Row out title="Privacy" onPress={() => openPage('privacy')} />
        </Group>
        {me && <><Problem text={out.error?.message} /><Button outline title="Sign out" busy={out.isPending}
          onPress={() => confirm('Sign out?', 'You can sign back in at any time.', 'Sign out', () => out.mutate())} /></>}
      </View>
    </Screen>
  );
}
