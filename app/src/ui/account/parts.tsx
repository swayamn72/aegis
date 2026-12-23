import {useMutation, useQuery} from '@tanstack/react-query';
import {Stack, router} from 'expo-router';
import {Children, Fragment, useEffect, useState, type ReactElement, type ReactNode} from 'react';
import {BackHandler, Platform, Share, View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Svg, {Path} from 'react-native-svg';
import {recoveryQuery, recoveryText} from '@/lib/account';
import {confirmWithGoogle} from '@/lib/google';
import {haptic} from '@/lib/haptics';
import {useMe} from '@/lib/queries';
import type {Me} from '@/lib/types';
import {Bone, Button, Field, Icon, Notice, Problem, T, Tap} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';

const ring = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
const glyphs = {
  user: ring(12, 8, 4) + 'M4 21a8 8 0 0 1 16 0',
  card: 'M4 4h16a2.500 2.500 0 0 1 2.500 2.500v11A2.500 2.500 0 0 1 20 20H4a2.500 2.500 0 0 1-2.500-2.500v-11A2.500 2.500 0 0 1 4 4Z' + ring(8, 10, 2.2) + 'M4.500 16a3.500 3 0 0 1 7 0M14 10h5m-5 4h3',
  case: 'M4.500 6.500h15A2.500 2.500 0 0 1 22 9v9.500a2.500 2.500 0 0 1-2.500 2.500h-15A2.500 2.500 0 0 1 2 18.500V9a2.500 2.500 0 0 1 2.500-2.500ZM8 6V4a1.500 1.500 0 0 1 1.500-1.500h5A1.500 1.500 0 0 1 16 4v2M2 12h20',
  target: ring(12, 12, 9) + ring(12, 12, 5) + ring(12, 12, 1),
  chart: 'M4 20V11m8 9V4m8 16v-6',
  bell: 'M5 10a7 7 0 0 1 14 0q0 5 2 7H3q2-2 2-7Zm5 10q2 2 4 0',
  shield: 'm12 2 9 3v5c0 5.600-4 10-9 12-5-2-9-6.400-9-12V5z',
  block: ring(12, 12, 9) + 'M5.700 5.700l12.600 12.600',
  download: 'M12 2v13m-5-5 5 5 5-5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4',
  help: ring(12, 12, 10) + 'M9 9a3 3 0 1 1 4.500 2.600c-1 .5-1.500 1.200-1.500 2.400m0 3h.01',
  lock: 'M6 11h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2ZM8 11V8a4 4 0 0 1 8 0v3',
  phone: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm3 17h2',
  key: ring(8, 15, 4.5) + 'M11.300 11.700 20 3m-4 4 3 3',
  calendar: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM3 10h18M8 3v4m8-4v4',
  message: 'M4 5h16v11H9l-5 4Z',
  trash: 'M3 6h18M9 6V3h6v3m-10 0 1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14M10 10v7m4-7v7',
  plus: 'M12 5v14M5 12h14', check: 'm5 12 5 5 9-10',
} as const;
export type GlyphName = keyof typeof glyphs;
export const Glyph = ({name, size = 23, tint = color.ivory, weight = 1.7}: {name: GlyphName; size?: number; tint?: string; weight?: number}) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d={glyphs[name]} stroke={tint} strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

/** An inset group of rows, separated like iOS Settings. */
export function Group({title, note, children}: {title?: string; note?: string; children: ReactNode}) {
  const rows = Children.toArray(children);
  if (!rows.length) return null;
  return (
    <View style={{gap: 8}}>
      {title && <T v="small" accessibilityRole="header" style={{fontFamily: font.semi, paddingHorizontal: 4}}>{title}</T>}
      <View style={{backgroundColor: color.surface, borderRadius: 16, borderCurve: 'continuous', overflow: 'hidden'}}>
        {rows.map((row, i) => <Fragment key={i}>{i > 0 && <View style={{height: 1, marginLeft: 16, backgroundColor: 'rgba(245,241,232,0.1)'}} />}{row}</Fragment>)}
      </View>
      {note && <T v="small" tint={color.dim} style={{paddingHorizontal: 4}}>{note}</T>}
    </View>
  );
}
export function Row({icon, title, text, value, count, out, danger, disabled, onPress}: {
  icon?: GlyphName; title: string; text?: string; value?: string; count?: number; out?: boolean; danger?: boolean; disabled?: boolean; onPress: () => void;
}) {
  return (
    <Tap disabled={disabled} accessibilityLabel={[title, text, value, count ? count + ' new' : ''].filter(Boolean).join(', ')} onPress={() => {haptic.select(); onPress();}}
      style={{flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 56, paddingHorizontal: 16, paddingVertical: 10}}>
      {icon && <Glyph name={icon} tint={danger ? color.error : color.ivory} />}
      <View style={{flex: 1, minWidth: 0, gap: 1}}>
        <T tint={danger ? color.error : undefined} style={{fontFamily: font.semi}}>{title}</T>
        {text && <T v="small">{text}</T>}
      </View>
      {value && <T v="small">{value}</T>}
      {!!count && <View style={{minWidth: 24, height: 24, borderRadius: 12, paddingHorizontal: 7, backgroundColor: color.yellow, alignItems: 'center', justifyContent: 'center'}}>
        <T maxFontSizeMultiplier={1.1} tint={color.ink} style={{fontFamily: font.bold, fontSize: 13, lineHeight: 17}}>{count > 99 ? '99+' : count}</T></View>}
      {!danger && <Icon name={out ? 'out' : 'right'} size={17} tint={color.dim} />}
    </Tap>
  );
}

export function Page({title, refresh, children}: {title: string; refresh?: ReactElement<any>; children: ReactNode}) {
  const {bottom} = useSafeAreaInsets();
  return <>
    <Stack.Screen options={{title}} />
    <KeyboardAwareScrollView bottomOffset={24} contentInsetAdjustmentBehavior="automatic" refreshControl={refresh} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive"
      contentContainerStyle={{padding: edge, paddingBottom: bottom + 32, gap: 20}}>{children}</KeyboardAwareScrollView>
  </>;
}

/** Shows children only to someone signed in, and old enough for everything but their own data. */
export function Gate({title, minor, children}: {title: string; minor?: boolean; children: (me: Me) => ReactNode}) {
  const q = useMe();
  const me = q.data;
  if (me && (me.adult || minor)) return children(me);
  return (
    <Page title={title}>
      {q.isPending ? <Loading /> : q.isError && me === undefined ? <Notice title="Couldn’t load your account" text={q.error.message} action="Try again" onPress={() => void q.refetch()} />
        : me ? <Notice title="Confirm your age first" text="You can do this on your profile." action="Go to profile" onPress={() => router.dismissTo('/profile')} />
        : <Notice title="You’re signed out" text="Sign in to manage your account." action="Sign in" onPress={() => router.push('/sign-in')} />}
    </Page>
  );
}
export const Loading = () => <><Bone height={112} /><Bone height={168} /></>;
export const Failed = ({q}: {q: {error: Error | null; refetch: () => unknown}}) =>
  <Notice title="Couldn’t load this" text={q.error?.message} action="Try again" onPress={() => void q.refetch()} />;

export function RecoveryCodes({username, codes, onDone}: {username: string; codes: string[]; onDone: () => void}) {
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => back.remove();
  }, []);
  return (
    <View style={{gap: 16}}>
      <Stack.Screen options={{gestureEnabled: false, headerBackVisible: false, headerRight: () => null}} />
      <T v="slant" accessibilityRole="header">Save these codes</T>
      <T tint={color.muted}>If you forget your password, one code lets you back in. Each code works once, and you won’t see them again.</T>
      <View style={{backgroundColor: color.surface, borderRadius: 16, borderCurve: 'continuous', padding: 18, flexDirection: 'row', flexWrap: 'wrap', rowGap: 12}}>
        {codes.map(c => <T key={c} selectable v="strong" style={{width: '50%', letterSpacing: 0.5}}>{c}</T>)}
      </View>
      <Button outline title="Save or share" onPress={() => void Share.share({message: recoveryText(username, codes)}).catch(() => {})} />
      <Button title="I’ve saved them" onPress={onDone} />
    </View>
  );
}

export const secret = {autoCapitalize: 'none', autoCorrect: false, spellCheck: false, secureTextEntry: true, maxLength: 128, textContentType: 'password', autoComplete: 'current-password'} as const;
export type Proof = {username: string; password: string} | {username: string; google: true};

/** The server wants the current password, or a fresh Google confirmation, before a sensitive step. */
export function Prove({me, title, ready = true, before, run, onDone}: {
  me: Me; title: string; ready?: boolean; before?: (go: () => void) => void; run: (proof: Proof) => Promise<any>; onDone: (data: any) => void;
}) {
  const [password, setPassword] = useState('');
  const status = useQuery({...recoveryQuery, enabled: me.adult});
  const act = useMutation({
    mutationFn: async (google: boolean) => {
      if (!google) return run({username: me.username, password});
      return await confirmWithGoogle() ? run({username: me.username, google: true}) : null;
    },
    onSuccess: data => {
      if (!data) return;
      setPassword('');
      haptic.success();
      onDone(data);
    },
    onError: () => haptic.error(),
  });
  const go = (google: boolean) => before ? before(() => act.mutate(google)) : act.mutate(google);
  if (me.adult && status.isPending) return <Bone height={120} />;
  if (me.adult && !status.data) return <Failed q={status} />;
  const google = status.data?.google;
  // Without a confirmed age the server doesn't say how this account signs in, so offer both.
  const known = !google || google.passwordSet;
  return (
    <View style={{gap: 14}}>
      {/* Leaving now would lose new recovery codes after the old ones stopped working. */}
      <Stack.Screen options={{gestureEnabled: !act.isPending, headerBackVisible: !act.isPending}} />
      {known && <>
        <Field {...secret} label="Current password" value={password} onChangeText={t => {setPassword(t); if (act.isError) act.reset();}} />
        <Problem text={act.error?.message} />
        <Button title={title} busy={act.isPending} disabled={!ready || password.length < 10} onPress={() => go(false)} />
      </>}
      {!known && <><T tint={color.muted}>You sign in with Google, so confirm with the same Google account.</T><Problem text={act.error?.message} /></>}
      {(google || !me.adult) && <Button outline={known} title={known ? 'Use Google instead' : 'Confirm with Google'} busy={act.isPending} disabled={!ready} onPress={() => go(true)} />}
    </View>
  );
}
