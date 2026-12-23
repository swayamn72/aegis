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
import {useEffect} from 'react';
import {AppState, Platform} from 'react-native';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {KeyboardProvider} from 'react-native-keyboard-controller';
import {client} from '@/lib/queries';
import {OnboardingGate} from '@/ui/onboarding/OnboardingGate';
import {color, font} from '@/ui/theme';

SplashScreen.preventAutoHideAsync().catch(() => {});

const theme = {
  ...DarkTheme,
  colors: {...DarkTheme.colors, background: color.ink, card: color.ink, text: color.ivory, border: color.line, primary: color.yellow},
};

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
            </Stack>
            <OnboardingGate />
          </ThemeProvider>
        </QueryClientProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
