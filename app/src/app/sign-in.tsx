import {useMutation} from '@tanstack/react-query';
import {Stack, router, useLocalSearchParams, useNavigation, type Href} from 'expo-router';
import {useRef, useState, type ComponentRef} from 'react';
import {Linking, TextInput, View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Svg, {Path} from 'react-native-svg';
import {API_URL, api} from '@/lib/api';
import {isoDate, typeDate} from '@/lib/format';
import {signInWithGoogle} from '@/lib/google';
import {haptic} from '@/lib/haptics';
import {welcomeNewAccount} from '@/lib/onboarding';
import {accountChanged, useMe} from '@/lib/queries';
import type {Me} from '@/lib/types';
import {PlayerProfileForm} from '@/ui/account/PlayerProfile';
import {RecoveryCodes} from '@/ui/account/parts';
import {Aegi, Button, Field, Problem, T, Tap} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';

type Mode = 'login' | 'register' | 'recover' | 'google';
const text = {
  login: {title: 'Welcome back', go: 'Sign in'}, register: {title: 'Join Aegis', go: 'Create account'},
  recover: {title: 'Reset password', go: 'Reset password'}, google: {title: 'Pick a username', go: 'Create account'},
};
const plain = {autoCapitalize: 'none', autoCorrect: false, spellCheck: false} as const;

const G = () => (
  <Svg width={20} height={20} viewBox="0 0 48 48">
    <Path fill="#EA4335" d="M24 9.500c3.500 0 6.700 1.200 9.200 3.600l6.900-6.900C35.900 2.400 30.500 0 24 0 14.600 0 6.500 5.400 2.600 13.200l8 6.200C12.400 13.700 17.700 9.500 24 9.500Z" />
    <Path fill="#4285F4" d="M47 24.600c0-1.600-.2-3.100-.4-4.600H24v9h12.900a11 11 0 0 1-4.800 7.200l7.700 6C44.400 38 47 31.900 47 24.600Z" />
    <Path fill="#FBBC05" d="M10.500 28.600a14.500 14.500 0 0 1 0-9.200l-8-6.200a24 24 0 0 0 0 21.600l8-6.200Z" />
    <Path fill="#34A853" d="M24 48c6.500 0 11.900-2.100 15.900-5.800l-7.700-6c-2.200 1.500-4.900 2.300-8.200 2.300-6.300 0-11.600-4.200-13.500-9.900l-8 6.200C6.500 42.600 14.600 48 24 48Z" />
  </Svg>
);

export default function SignIn() {
  const {bottom} = useSafeAreaInsets();
  const start = useLocalSearchParams<{mode?: string}>().mode;
  const me = useMe().data;
  // Signed in, a recovery code is how the server changes a password.
  const changing = !!me && start === 'recover';
  const [mode, setMode] = useState<Mode>(start === 'recover' || start === 'register' ? start : 'login');
  const [login, setLogin] = useState(changing ? me?.username ?? '' : '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [birth, setBirth] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [ticket, setTicket] = useState<{ticket: string; binding: string}>();
  const [codes, setCodes] = useState<string[]>();
  const [setup, setSetup] = useState(false);
  const [hint, setHint] = useState('');
  const next = useRef<ComponentRef<typeof TextInput>>(null);
  const navigation = useNavigation();

  function finish(data: Me & {recoveryCodes?: string[]}) {
    const {recoveryCodes, ...me} = data;
    haptic.success();
    accountChanged(me);
    // New codes are shown once, so they get their own step.
    if (recoveryCodes?.length) setCodes(recoveryCodes);
    // Swiped away while signing in: leave the screen underneath alone.
    else if (!navigation.isFocused()) return;
    else if (changing) router.dismissTo('/profile');
    else router.back();
  }
  const submit = useMutation({
    mutationFn: () => {
      const username = login.trim();
      const adult = {birthDate: isoDate(birth), acceptTerms: agreed};
      if (mode === 'google') return api('google_register', {...ticket, username, ...adult});
      if (mode === 'register') return api('register', {username, email: email.trim(), password, ...adult});
      if (mode === 'recover') return api('recover', {username, password, code: code.trim()});
      return api('login', {username, password});
    },
    onSuccess: finish, onError: () => haptic.error(),
  });
  const google = useMutation({
    mutationFn: signInWithGoogle,
    onSuccess: result => {
      if (!result) return;
      if ('me' in result) return finish(result.me);
      setTicket(result);
      change('google');
    },
    onError: () => haptic.error(),
  });
  const busy = submit.isPending || google.isPending;
  const joining = mode === 'register' || mode === 'google';
  // These answers carry recovery codes that are shown only once.
  const locked = submit.isPending && mode !== 'login';

  function change(to: Mode) {
    setMode(to);
    setPassword('');
    setCode('');
    setHint('');
    submit.reset();
    google.reset();
  }
  function go() {
    const problem = !login.trim() ? 'Enter your username.'
      : joining && !/^[a-zA-Z0-9_]{3,20}$/.test(login.trim()) ? 'Use 3–20 letters, numbers or underscores for your username.'
      : mode !== 'google' && !password ? 'Enter your password.'
      : (mode === 'register' || mode === 'recover') && password.length < 10 ? 'Use at least 10 characters for your password.'
      : mode === 'register' && !email.trim() ? 'Enter your email address.'
      : joining && !isoDate(birth) ? 'Enter your date of birth as DD/MM/YYYY.'
      : joining && !agreed ? 'Accept the terms to continue.' : '';
    setHint(problem);
    if (problem) haptic.error();
    else submit.mutate();
  }

  const leave = () => {
    if (codes && joining && welcomeNewAccount()) router.replace('/onboarding?replay=1&welcome=1' as Href);
    else router.back();
  };
  const close = (title: string) => <Tap hitSlop={12} disabled={locked} onPress={leave} accessibilityLabel={title}><T style={{fontFamily: font.semi, paddingHorizontal: 8}}>{title}</T></Tap>;
  if (codes && me) {
    return (
      <KeyboardAwareScrollView key={setup ? 'setup' : 'codes'} contentContainerStyle={{padding: edge, paddingBottom: bottom + 24, gap: 20}}>
        {setup ? <><Stack.Screen options={{gestureEnabled: !joining, headerRight: () => close('Skip for now')}} /><PlayerProfileForm me={me} onDone={leave} /></>
          : <RecoveryCodes username={me.username} codes={codes} onDone={() => setSetup(true)} />}
      </KeyboardAwareScrollView>
    );
  }
  return (
    <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive"
      contentContainerStyle={{padding: edge, paddingBottom: bottom + 24, gap: 14}}>
      <Stack.Screen options={{gestureEnabled: !locked, headerRight: () => close('Close')}} />
      <View style={{flexDirection: 'row', alignItems: 'center'}}>
        <T v="slant" accessibilityRole="header" style={{flex: 1, fontSize: 48, lineHeight: 50}}>{changing ? 'Change password' : text[mode].title}</T>
        <Aegi who="yellow" size={120} />
      </View>
      {mode !== 'recover' && mode !== 'google' && <>
        <Tap disabled={busy} accessibilityLabel="Continue with Google" onPress={() => {haptic.tap(); setHint(''); google.mutate();}}
          style={{minHeight: 52, borderRadius: 12, backgroundColor: '#fff', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10}}>
          <G /><T tint="#1f1f1f" style={{fontFamily: font.bold, fontSize: 17}}>{google.isPending ? 'Opening Google…' : 'Continue with Google'}</T>
        </Tap>
        <Problem text={google.error?.message} />
        <T v="small" style={{textAlign: 'center'}}>or</T>
      </>}
      {mode === 'google' && <T tint={color.muted}>This Google account is new here. Choose how other players will see you.</T>}
      {mode === 'recover' && <T tint={color.muted}>{changing ? 'Use one of your saved recovery codes. This signs out your other devices. If you linked Google to a password account, link it again afterwards.' : 'Use one of your saved recovery codes. We don’t send reset emails.'}</T>}
      <Field label={joining || changing ? 'Username' : 'Email or username'} value={login} onChangeText={setLogin} {...plain} maxLength={joining ? 20 : 254}
        textContentType="username" autoComplete="username" editable={!changing} returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => next.current?.focus()} />
      {mode === 'register' && <Field ref={next} label="Email address" value={email} onChangeText={setEmail} {...plain} keyboardType="email-address" textContentType="emailAddress" autoComplete="email" maxLength={254} />}
      {mode === 'recover' && <Field ref={next} label="Recovery code" value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} maxLength={40} />}
      {mode !== 'google' && <Field ref={mode === 'login' ? next : undefined} label={mode === 'recover' ? 'New password' : 'Password'} value={password} onChangeText={setPassword} {...plain} secureTextEntry
        textContentType={mode === 'login' ? 'password' : 'newPassword'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} maxLength={128}
        returnKeyType={mode === 'register' ? 'done' : 'go'} onSubmitEditing={mode === 'register' ? undefined : go} />}
      {joining && <>
        <Field ref={mode === 'google' ? next : undefined} label="Date of birth (18 or over)" placeholder="DD/MM/YYYY" keyboardType="number-pad" value={birth} onChangeText={t => setBirth(typeDate(t))} />
        <Tap accessibilityRole="checkbox" accessibilityState={{checked: agreed}} onPress={() => {haptic.select(); setAgreed(!agreed);}} style={{flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44}}>
          <View style={{width: 24, height: 24, borderRadius: 6, borderWidth: 1.5, borderColor: agreed ? color.yellow : color.dim, backgroundColor: agreed ? color.yellow : 'transparent', alignItems: 'center', justifyContent: 'center'}}>
            {agreed && <T tint={color.ink} style={{fontFamily: font.bold, lineHeight: 20}}>✓</T>}
          </View>
          <T v="small" style={{flex: 1}}>I’m 18 or over and accept the <T v="small" tint={color.yellow} onPress={() => void Linking.openURL(API_URL + '/terms.html')}>terms</T> and <T v="small" tint={color.yellow} onPress={() => void Linking.openURL(API_URL + '/privacy.html')}>privacy policy</T>.</T>
        </Tap>
      </>}
      <Problem text={hint || (submit.error?.message === 'Wrong username or password.' ? 'Check your email or username and password.' : submit.error?.message)} />
      <Button title={changing ? 'Change password' : text[mode].go} busy={submit.isPending} disabled={google.isPending} onPress={go} />
      {mode === 'login' && <Tap disabled={busy} onPress={() => change('recover')} style={{minHeight: 44, justifyContent: 'center', alignItems: 'center'}}><T v="small">Forgot password?</T></Tap>}
      {!changing && <Tap disabled={busy} onPress={() => change(mode === 'login' ? 'register' : 'login')} style={{minHeight: 44, justifyContent: 'center', alignItems: 'center'}}>
        <T tint={color.muted}>{mode === 'login' ? 'New to Aegis? ' : 'Have an account? '}<T tint={color.yellow} style={{fontFamily: font.semi}}>{mode === 'login' ? 'Create account' : 'Sign in'}</T></T>
      </Tap>}
    </KeyboardAwareScrollView>
  );
}
