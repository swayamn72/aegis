import {useQuery} from '@tanstack/react-query';
import {Stack, router} from 'expo-router';
import type {ReactNode} from 'react';
import {Alert, Platform, ScrollView, View, type TextInputProps} from 'react-native';
import Svg, {Path} from 'react-native-svg';
import {sellerQuery, size, type Seller, type SellerProfile} from '@/lib/coach-tools';
import {haptic} from '@/lib/haptics';
import {useMe} from '@/lib/queries';
import type {Me} from '@/lib/types';
import {Bone, Field, Icon, Notice, T, Tap} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';

const paths = {
  calendar: 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm3-2v4m8-4v4M4 10h16',
  sliders: 'M4 6h9m4 0h3M4 12h3m4 0h9M4 18h9m4 0h3M15 4v4M9 10v4m6 2v4',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM4.500 20a7.500 7.500 0 0 1 15 0',
  shield: 'M12 3 4.500 6v6c0 4.500 3.200 7.600 7.500 9 4.300-1.400 7.500-4.500 7.500-9V6Z',
  tag: 'M4 4h8l8 8-8 8-8-8Zm4 4h.01', eye: 'M2 12s3.600-6.500 10-6.500S22 12 22 12s-3.600 6.500-10 6.500S2 12 2 12Zm10-2.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5Z',
  plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', left: 'm15 6-6 6 6 6', check: 'm5 12.500 4.500 4.500L19 7.500',
  lock: 'M6 11h12v9H6Zm2.500 0V8a3.500 3.500 0 0 1 7 0v3', repeat: 'M4 11V9a3 3 0 0 1 3-3h12m-3-3 3 3-3 3M20 13v2a3 3 0 0 1-3 3H5m3 3-3-3 3-3',
} as const;
export type GlyphName = keyof typeof paths;
export const Glyph = ({name, size: s = 24, tint = color.ivory}: {name: GlyphName; size?: number; tint?: string}) => (
  <Svg width={s} height={s} viewBox="0 0 24 24" fill="none">
    <Path d={paths[name]} stroke={tint} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const HIDDEN = 'Aegis staff have hidden this profile. To see why or to appeal, open Help from your Profile tab.';

/** Signed-out, age, loading and failed states for every seller screen. */
export function Gate({title, profile, children}: {
  title: string; profile?: boolean; children: (seller: Seller & {application: SellerProfile | null}, me: Me) => ReactNode;
}) {
  const me = useMe();
  const q = useQuery({...sellerQuery, enabled: !!me.data?.adult, refetchInterval: 45_000});
  const failed = me.isError && me.data === undefined ? me : q.isError && !q.data ? q : null;
  const p = q.data?.application;
  const body = failed ? <Notice title="Couldn’t load this page" text={failed.error?.message} action="Try again" onPress={() => void failed.refetch()} />
    : me.isSuccess && !me.data ? <Notice title="Coach on Aegis" text="Sign in to create your coach profile and take bookings." action="Sign in" onPress={() => router.push('/sign-in')} />
    : me.data && !me.data.adult ? <Notice title="Confirm your age" text="Aegis coaching is for people aged 18 and over." action="Open profile" onPress={() => router.navigate('/profile')} />
    : !me.data || !q.data ? <View style={{padding: edge, gap: 14}}><Bone height={90} /><Bone height={64} /><Bone height={160} /></View>
    : profile && p?.status !== 'approved' ? (p
      ? <Notice title={p.status === 'rejected' ? 'Your profile is hidden' : 'Your profile is in review'} text={p.status === 'rejected' ? HIDDEN : 'You can use this once it is approved.'} action="Go back" onPress={() => router.back()} />
      : <Notice title="Create your profile first" text="Players need to know who you are before they book." action="Create profile" onPress={() => router.replace('/coach-tools/profile')} />)
    : null;
  return <>
    <Stack.Screen options={{title}} />
    {body ? <ScrollView contentInsetAdjustmentBehavior="automatic">{body}</ScrollView> : q.data && me.data && children({...q.data, application: p ?? null}, me.data)}
  </>;
}

/** Confirm on phones. The browser build is only for tests and has no Alert. */
export function confirm(title: string, text: string, action: string, run: () => void, keep = 'Cancel') {
  if (Platform.OS === 'web') return run();
  Alert.alert(title, text, [{text: keep, style: 'cancel'}, {text: action, style: 'destructive', onPress: run}]);
}

export const Header = ({children}: {children: string}) => <T v="strong" accessibilityRole="header">{children}</T>;
export const Row = ({left, right, strong, tint}: {left: string; right: string; strong?: boolean; tint?: string}) => (
  <View style={{flexDirection: 'row', justifyContent: 'space-between', gap: 12}}>
    <T v={strong ? 'strong' : 'body'} style={{flexShrink: 1}}>{left}</T><T v={strong ? 'strong' : 'body'} tint={tint}>{right}</T>
  </View>
);
export function LinkRow({glyph, title, text, done, onPress}: {glyph: GlyphName; title: string; text?: string; done?: boolean; onPress: () => void}) {
  return (
    <Tap onPress={onPress} accessibilityLabel={text ? `${title}, ${text}` : title} style={{flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 64, paddingVertical: 10}}>
      <Glyph name={done ? 'check' : glyph} size={26} tint={done ? color.yellow : color.ivory} />
      <View style={{flex: 1}}><T v="strong">{title}</T>{text && <T v="small">{text}</T>}</View>
      <Icon name="right" size={18} tint={color.muted} />
    </Tap>
  );
}
export function LimitField({max, error, value, label, multiline, ...rest}: Omit<TextInputProps, 'value'> & {max: number; error?: string; value: string; label: string}) {
  const n = size(value);
  return (
    <View style={{gap: 4}}>
      <Field label={label} value={value} multiline={multiline} {...rest} style={multiline && {minHeight: 112, textAlignVertical: 'top'}} />
      <T v="small" tint={n > max ? color.error : color.dim} accessibilityLabel={`${n} of ${max} characters`} style={{position: 'absolute', right: 0, top: 0}}>{n}/{max}</T>
      {!!error && <T v="small" tint={color.error} accessibilityRole="alert">{error}</T>}
    </View>
  );
}
export function Stepper({label, value, min, max, text, onChange}: {label: string; value: number; min: number; max: number; text: string; onChange: (n: number) => void}) {
  const step = (by: number, glyph: 'plus' | 'minus', word: string) => (
    <Tap accessibilityLabel={`${word} ${label.toLowerCase()}`} disabled={by < 0 ? value <= min : value >= max} onPress={() => {haptic.select(); onChange(value + by);}}
      style={{width: 48, height: 48, borderRadius: 12, borderCurve: 'continuous', backgroundColor: color.raised, alignItems: 'center', justifyContent: 'center'}}><Glyph name={glyph} size={20} /></Tap>
  );
  return (
    <View style={{flexDirection: 'row', alignItems: 'center', gap: 10}}>
      <View style={{flex: 1}}><T v="small" style={{fontFamily: font.semi}}>{label}</T><T v="strong" accessibilityLiveRegion="polite">{text}</T></View>
      {step(-1, 'minus', 'Fewer')}{step(1, 'plus', 'More')}
    </View>
  );
}
