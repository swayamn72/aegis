import {BarlowCondensed_800ExtraBold} from '@expo-google-fonts/barlow-condensed/800ExtraBold';
import {BarlowCondensed_800ExtraBold_Italic} from '@expo-google-fonts/barlow-condensed/800ExtraBold_Italic';
import {DMSans_400Regular} from '@expo-google-fonts/dm-sans/400Regular';
import {DMSans_500Medium} from '@expo-google-fonts/dm-sans/500Medium';
import {DMSans_600SemiBold} from '@expo-google-fonts/dm-sans/600SemiBold';
import {DMSans_700Bold} from '@expo-google-fonts/dm-sans/700Bold';
import {QueryClientProvider, focusManager} from '@tanstack/react-query';
import {useFonts} from 'expo-font';
import {DarkTheme, Stack, ThemeProvider} from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import {StatusBar} from 'expo-status-bar';
import {useEffect, type ComponentProps} from 'react';
import {AppState, Platform} from 'react-native';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {KeyboardProvider} from 'react-native-keyboard-controller';
import {usePush} from '@/lib/push';
import {client} from '@/lib/queries';
import {OnboardingGate} from '@/ui/onboarding/OnboardingGate';
import {color, font} from '@/ui/theme';

SplashScreen.preventAutoHideAsync().catch(() => {});

const theme = {
  ...DarkTheme,
  colors: {...DarkTheme.colors, background: color.ink, card: color.ink, text: color.ivory, border: color.line, primary: color.yellow},
};

// Presentation and header visibility must be known before the native push: set inside the screen,
// they arrive late and remount it. Keep one route per line; test/sheets.mjs reads this table.
const routes: Record<string, ComponentProps<typeof Stack.Screen>['options']> = {
  '+not-found': {title: ''},
  'account/index': {title: ''},
  'account/blocked': {title: 'Blocked people'},
  'account/data': {title: 'Your data'},
  'account/decisions': {title: 'Decisions and appeals'},
  'account/delete': {title: 'Delete account'},
  'account/devices': {title: 'Signed-in devices'},
  'account/google': {title: 'Google sign-in'},
  'account/help': {title: 'Help'},
  'account/notifications': {title: 'Notifications'},
  'account/player-profile': {title: ''},
  'account/recovery': {title: 'Recovery codes'},
  'account/report': {title: 'Report or block', presentation: 'formSheet', sheetAllowedDetents: [0.75, 1], sheetGrabberVisible: true},
  'account/security': {title: 'Security and privacy'},
  'booking/[id]': {title: 'Booking'},
  'booking/feedback': {title: 'Feedback', presentation: 'modal'},
  'booking/history': {title: 'Previous feedback'},
  'booking/offer': {title: '', presentation: 'formSheet', headerShown: false, sheetAllowedDetents: 'fitToContents', sheetGrabberVisible: true},
  'booking/problem': {title: '', presentation: 'modal'},
  'booking/report': {title: 'Report or block', presentation: 'modal'},
  'booking/time': {title: 'Pick a time', presentation: 'formSheet', sheetAllowedDetents: [0.75, 1], sheetGrabberVisible: true},
  'coach-tools/index': {title: ''},
  'coach-tools/availability': {title: 'Availability'},
  'coach-tools/offer': {title: '', presentation: 'modal'},
  'coach-tools/offers': {title: ''},
  'coach-tools/preview': {title: 'Check your profile'},
  'coach-tools/profile': {title: ''},
  'coach-tools/repeat': {title: '', presentation: 'formSheet', headerShown: false, sheetAllowedDetents: [0.75, 1], sheetGrabberVisible: true},
  'coach-tools/requests': {title: ''},
  'coach-tools/settings': {title: 'Booking settings'},
  'coach-tools/verification': {title: 'Verification'},
  'onboarding/index': ({route}) => ({title: 'Meet Aegi', headerShown: false, gestureEnabled: false, animation: (route.params as {replay?: string} | undefined)?.replay ? 'fade' : 'none'}),
  'onboarding/preferences': {title: 'Your Aegi and picks'},
  'payments/index': {title: 'Payments'},
  'payments/checkout': {title: 'Checkout'},
  'payments/earnings': {title: 'Earnings'},
  'payments/receipt/[id]': {title: ''},
  'recruit/[id]': {title: 'Tryout'},
  'recruit/applications': {title: 'Applications'},
  'recruit/apply': {title: '', presentation: 'formSheet', headerShown: false, sheetAllowedDetents: [0.75, 1], sheetGrabberVisible: true},
  'recruit/filters': {title: '', presentation: 'formSheet', headerShown: false, sheetAllowedDetents: [0.7, 1], sheetGrabberVisible: true},
  'recruit/mine': {title: 'My tryouts'},
  'recruit/new': {title: 'New tryout', presentation: 'modal'},
  'teammates/index': {title: 'Find teammates'},
  'teammates/card': {title: 'Player card', presentation: 'modal'},
  'teammates/chat/[id]': {title: 'Chat'},
  'teammates/connect': {title: '', presentation: 'formSheet', headerShown: false, sheetAllowedDetents: [0.68, 1], sheetGrabberVisible: true, contentStyle: {backgroundColor: color.surface}},
  'teammates/filters': {title: '', presentation: 'formSheet', headerShown: false, sheetAllowedDetents: [0.75, 1], sheetGrabberVisible: true, contentStyle: {backgroundColor: color.surface}},
  'teammates/player/[tag]': {title: 'Player card'},
  'teammates/requests': {title: 'Requests'},
  'teammates/safety': {title: '', presentation: 'formSheet', headerShown: false, sheetAllowedDetents: [0.75, 1], sheetGrabberVisible: true, contentStyle: {backgroundColor: color.surface}},
  'training/index': {title: ''},
  'training/ask': {title: 'Ask Aegi'},
  'training/goals': {title: '', presentation: 'formSheet', headerShown: false, sheetAllowedDetents: 'fitToContents', sheetGrabberVisible: true},
  'training/homework/index': {title: 'Homework'},
  'training/homework/[id]': {title: 'Assignment'},
  'training/homework/add': {title: 'Add homework', presentation: 'modal'},
  'training/homework/create': {title: 'New assignment', presentation: 'modal'},
  'training/plan': {title: '', presentation: 'formSheet', headerShown: false, sheetAllowedDetents: 'fitToContents', sheetGrabberVisible: true},
  'training/reminder': {title: '', presentation: 'formSheet', headerShown: false, sheetAllowedDetents: 'fitToContents', sheetGrabberVisible: true},
  'training/session': {title: 'Today’s session'},
  'training/setup': {title: 'Training preferences', presentation: 'modal'},
  'training/week': {title: 'My week'},
};

/** Android draws a sheet flat on the dimmed page, so it needs its own colour and corners. */
const sheet = {sheetCornerRadius: 24, contentStyle: {backgroundColor: color.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24}};
const styled = (options: (typeof routes)[string]) =>
  Platform.OS === 'android' && typeof options === 'object' && options.presentation === 'formSheet' ? {...options, ...sheet} : options;

function Push() {
  usePush();
  return null;
}

export const unstable_settings = {initialRouteName: '(tabs)'};

export default function Layout() {
  const [loaded, failed] = useFonts({
    DMSans_400Regular, DMSans_500Medium, DMSans_600SemiBold, DMSans_700Bold,
    BarlowCondensed_800ExtraBold, BarlowCondensed_800ExtraBold_Italic,
  });
  const ready = loaded || !!failed;
  useEffect(() => {if (ready) SplashScreen.hideAsync().catch(() => {});}, [ready]);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = AppState.addEventListener('change', state => focusManager.setFocused(state === 'active'));
    return () => sub.remove();
  }, []);
  if (!ready) return null;
  return (
    <GestureHandlerRootView style={{flex: 1, backgroundColor: color.ink}}>
      <KeyboardProvider>
        <QueryClientProvider client={client}>
          <ThemeProvider value={theme}>
            <StatusBar style="light" />
            <Stack screenOptions={{
              headerTintColor: color.ivory, headerTitleStyle: {fontFamily: font.bold, fontSize: 17},
              headerBackButtonDisplayMode: 'minimal', headerShadowVisible: false,
              headerStyle: {backgroundColor: color.ink}, contentStyle: {backgroundColor: color.ink},
            }}>
              <Stack.Screen name="(tabs)" options={{headerShown: false, title: 'Aegis'}} />
              <Stack.Screen name="sign-in" options={{presentation: 'modal', title: ''}} />
              <Stack.Screen name="coaches" options={{title: ''}} />
              <Stack.Screen name="coach/[id]" options={{title: ''}} />
              <Stack.Screen name="book" options={{title: 'Book'}} />
              <Stack.Screen name="chat/[id]" options={{title: 'Chat'}} />
              <Stack.Screen name="google" options={{headerShown: false, animation: 'none'}} />
              {Object.entries(routes).map(([name, options]) => <Stack.Screen key={name} name={name} options={styled(options)} />)}
            </Stack>
            <OnboardingGate />
            <Push />
          </ThemeProvider>
        </QueryClientProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
