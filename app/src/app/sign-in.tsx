import {useMutation, useQuery} from '@tanstack/react-query';
import {Stack, router, useLocalSearchParams, useNavigation, type Href} from 'expo-router';
import {useRef, useState, type ComponentRef} from 'react';
import {Linking, TextInput, View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Svg, {Path} from 'react-native-svg';
import {API_URL, api} from '@/lib/api';
import {saveMascot} from '@/lib/faces';
import {signInWithGoogle} from '@/lib/google';
import {haptic} from '@/lib/haptics';
import {currentPicks, welcomeNewAccount} from '@/lib/onboarding';
import {accountChanged, useMe} from '@/lib/queries';
import type {Me} from '@/lib/types';
import {BirthFields, UsernameField, birthDate, goodName} from '@/ui/account/Join';
import {RecoveryCodes} from '@/ui/account/parts';
import {Aegi, Button, Field, Problem, T, Tap} from '@/ui/kit';
import {Bubble, Go, Meter, Quiet, Scene} from '@/ui/onboarding/parts';
import {color, edge, font} from '@/ui/theme';

/** `forgot` asks where to send a code, and `recover` uses one. */
type Mode = 'login' | 'register' | 'forgot' | 'recover' | 'google';
const text = {
  login: {title: 'Welcome back', go: 'Sign in'}, register: {title: 'Join Aegis', go: 'Create account'},
  forgot: {title: 'Forgot password?', go: 'Email me a code'}, recover: {title: 'Reset password', go: 'Reset password'}, google: {title: 'Pick a username', go: 'Create account'},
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
  const [details, setDetails] = useState(false);
  const [sentTo, setSentTo] = useState('');
  const mails = !!useQuery({queryKey: ['sign_in_options'], queryFn: () => api<{resetEmail?: boolean}>('google_options'), staleTime: 10 * 60_000}).data?.resetEmail;
  const [hint, setHint] = useState('');
  const next = useRef<ComponentRef<typeof TextInput>>(null), day = useRef<ComponentRef<typeof TextInput>>(null);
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
      const adult = {birthDate: birthDate(birth), acceptTerms: agreed};
      if (mode === 'google') return api('google_register', {...ticket, username, ...adult});
      if (mode === 'register') return api('register', {username, email: email.trim(), password, ...adult});
      if (mode === 'forgot') return api('reset_email', {email: email.trim()});
      if (mode === 'recover') return api('recover', {username, password, code: code.trim()});
      return api('login', {username, password});
    },
    onSuccess: data => {
      if (mode !== 'forgot') return finish(data);
      haptic.success();
      setSentTo(email.trim());
      setLogin(email.trim());
      change('recover');
    },
    onError: error => {
      haptic.error();
      // The email was typed one step earlier.
      if (mode === 'register' && /email/i.test(error.message)) setDetails(false);
    },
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
  const naming = mode === 'google' || (mode === 'register' && details);
  // These answers carry recovery codes that are shown only once.
  const locked = submit.isPending && mode !== 'login' && mode !== 'forgot';

  function change(to: Mode) {
    setMode(to);
    setPassword('');
    setCode('');
    setHint('');
    setDetails(false);
    if (to === 'login' || to === 'forgot') setSentTo('');
    submit.reset();
    google.reset();
  }
  function go() {
    const problem = mode === 'forgot' ? email.trim() ? '' : 'Enter your email address.'
      : naming ? !goodName(login.trim()) ? 'Use 3–20 letters, numbers or underscores for your username.'
        : !birthDate(birth) ? 'Enter your full date of birth.' : !agreed ? 'Accept the terms to continue.' : ''
      : mode === 'register' ? !email.trim() ? 'Enter your email address.' : password.length < 10 ? 'Use at least 10 characters for your password.' : ''
      : !login.trim() ? 'Enter your username.'
      : mode === 'recover' && !code.trim() ? 'Enter your code.'
      : !password ? 'Enter your password.'
      : mode === 'recover' && password.length < 10 ? 'Use at least 10 characters for your password.' : '';
    setHint(problem);
    if (problem) haptic.error();
    else if (mode === 'register' && !details) {
      submit.reset();
      setDetails(true);
    }
    else submit.mutate();
  }

  const leave = () => {
    const {companion} = currentPicks();
    const welcome = !!codes && joining && welcomeNewAccount();
    if (codes && joining && !welcome && companion) saveMascot(companion).catch(() => {});
    if (welcome) router.replace('/onboarding?replay=1&welcome=1' as Href);
    else router.back();
  };
  const close = (title: string) => <Tap hitSlop={12} disabled={locked} onPress={leave} accessibilityLabel={title}><T style={{fontFamily: font.semi, paddingHorizontal: 8}}>{title}</T></Tap>;
  if (codes && me) {
    return (
      <KeyboardAwareScrollView contentContainerStyle={{padding: edge, paddingBottom: bottom + 24, gap: 20}}>
        <RecoveryCodes username={me.username} codes={codes} onDone={leave} />
      </KeyboardAwareScrollView>
    );
  }
  const problem = <Problem text={hint || (submit.error?.message === 'Wrong username or password.' ? 'Check your email or username and password.' : submit.error?.message)} />;
  if (naming) {
    const name = login.trim(), named = goodName(name), aged = !!birthDate(birth);
    return (
      <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentContainerStyle={{padding: edge, paddingBottom: bottom + 24, gap: 22}}>
        <Stack.Screen options={{gestureEnabled: !locked, headerRight: () => close('Close')}} />
        <View style={{flexDirection: 'row'}}><Meter at={1 + +named + +aged} of={3} /></View>
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 14, marginLeft: -10}}>
          <Scene who={currentPicks().companion ?? 'sunny'} size={132} mood={aged ? 'cheer' : 'wave'} beat={+named + +aged} />
          <Bubble tail="left" title={named ? `Hey, ${name}!` : 'Who’s playing?'} text={named ? aged ? 'You’re all set. Let’s go!' : 'Great name. When’s your birthday?' : 'Pick the name other players will see.'} style={{flexShrink: 1, maxWidth: 250}} />
        </View>
        <UsernameField value={login} onChange={setLogin} onDone={() => day.current?.focus()} />
        <BirthFields value={birth} onChange={setBirth} first={day} />
        <Tap accessibilityRole="checkbox" accessibilityLabel="I’m 18 or over and accept the terms and privacy policy" accessibilityState={{checked: agreed}} onPress={() => {haptic.select(); setAgreed(!agreed);}} style={{flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44}}>
          <View style={{width: 28, height: 28, borderRadius: 9, borderWidth: 2, borderColor: agreed ? color.yellow : '#64656b', backgroundColor: agreed ? color.yellow : 'transparent', alignItems: 'center', justifyContent: 'center'}}>
            {agreed && <T tint={color.ink} style={{fontFamily: font.bold, lineHeight: 20}}>✓</T>}
          </View>
          <T v="small" style={{flex: 1}}>I’m 18 or over and accept the <T v="small" tint={color.yellow} onPress={() => void Linking.openURL(API_URL + '/terms.html')}>terms</T> and <T v="small" tint={color.yellow} onPress={() => void Linking.openURL(API_URL + '/privacy.html')}>privacy policy</T>.</T>
        </Tap>
        {problem}
        <View style={{gap: 6}}>
          <View style={{flexDirection: 'row'}}><Go title={submit.isPending ? 'Creating account…' : 'Create account'} disabled={submit.isPending} onPress={go} /></View>
          {!submit.isPending && <Quiet title="Go back" tint={color.muted} onPress={() => {setHint(''); submit.reset(); if (mode === 'google') change('login'); else setDetails(false);}} />}
        </View>
      </KeyboardAwareScrollView>
    );
  }
  return (
    <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive"
      contentContainerStyle={{padding: edge, paddingBottom: bottom + 24, gap: 14}}>
      <Stack.Screen options={{gestureEnabled: !locked, headerRight: () => close('Close')}} />
      <View style={{flexDirection: 'row', alignItems: 'center'}}>
        <T v="slant" accessibilityRole="header" style={{flex: 1, fontSize: 48, lineHeight: 50}}>{changing ? 'Change password' : text[mode].title}</T>
        <Aegi who="sunny" size={120} />
      </View>
      {(mode === 'login' || mode === 'register') && <>
        <Tap disabled={busy} accessibilityLabel="Continue with Google" onPress={() => {haptic.tap(); setHint(''); google.mutate();}}
          style={{minHeight: 52, borderRadius: 12, backgroundColor: '#fff', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10}}>
          <G /><T tint="#1f1f1f" style={{fontFamily: font.bold, fontSize: 17}}>{google.isPending ? 'Opening Google…' : 'Continue with Google'}</T>
        </Tap>
        <Problem text={google.error?.message} />
        <T v="small" style={{textAlign: 'center'}}>or</T>
      </>}
      {mode === 'forgot' && <T tint={color.muted}>Enter the email you signed up with. We’ll send you a code to set a new password.</T>}
      {mode === 'recover' && <T tint={color.muted}>{changing ? 'Use one of your saved recovery codes. This signs out your other devices. If you linked Google to a password account, link it again afterwards.' : sentTo ? `If ${sentTo} belongs to an Aegis account, a code is on its way. It works for 15 minutes. Check your spam folder too.` : 'Use one of the recovery codes you saved when you joined.'}</T>}
      {(mode === 'login' || (mode === 'recover' && !sentTo)) && <Field label={changing ? 'Username' : 'Email or username'} value={login} onChangeText={setLogin} {...plain} maxLength={254}
        textContentType="username" autoComplete="username" editable={!changing} returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => next.current?.focus()} />}
      {(mode === 'register' || mode === 'forgot') && <Field label="Email address" value={email} onChangeText={setEmail} {...plain} keyboardType="email-address" textContentType="emailAddress" autoComplete="email" maxLength={254}
        returnKeyType={mode === 'forgot' ? 'send' : 'next'} submitBehavior={mode === 'forgot' ? 'blurAndSubmit' : 'submit'} onSubmitEditing={() => mode === 'forgot' ? go() : next.current?.focus()} />}
      {mode === 'recover' && <Field ref={next} label={sentTo ? 'Code from your email' : 'Recovery code'} value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} maxLength={40} />}
      {mode !== 'forgot' && <Field ref={mode === 'recover' ? undefined : next} label={mode === 'recover' ? 'New password' : 'Password'} value={password} onChangeText={setPassword} {...plain} secureTextEntry
        textContentType={mode === 'login' ? 'password' : 'newPassword'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} maxLength={128}
        returnKeyType={mode === 'register' ? 'next' : 'go'} onSubmitEditing={go} />}
      {problem}
      <Button title={changing ? 'Change password' : mode === 'register' ? 'Continue' : text[mode].go} busy={submit.isPending} disabled={google.isPending} onPress={go} />
      {mode === 'login' && <Tap disabled={busy} onPress={() => {if (login.includes('@')) setEmail(login.trim()); change(mails ? 'forgot' : 'recover');}} style={{minHeight: 44, justifyContent: 'center', alignItems: 'center'}}><T v="small">Forgot password?</T></Tap>}
      {!changing && mails && (mode === 'forgot' || mode === 'recover') && <Tap disabled={busy} onPress={() => change(mode === 'forgot' ? 'recover' : 'forgot')} style={{minHeight: 44, justifyContent: 'center', alignItems: 'center'}}><T v="small">{mode === 'forgot' ? 'Use a saved recovery code' : 'Email me a new code'}</T></Tap>}
      {!changing && <Tap disabled={busy} onPress={() => change(mode === 'login' ? 'register' : 'login')} style={{minHeight: 44, justifyContent: 'center', alignItems: 'center'}}>
        <T tint={color.muted}>{mode === 'login' ? 'New to Aegis? ' : 'Have an account? '}<T tint={color.yellow} style={{fontFamily: font.semi}}>{mode === 'login' ? 'Create account' : 'Sign in'}</T></T>
      </Tap>}
    </KeyboardAwareScrollView>
  );
}
