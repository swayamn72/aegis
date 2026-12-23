import {router, usePathname, useRootNavigationState, type Href} from 'expo-router';
import {useEffect, useRef, useState} from 'react';
import {View} from 'react-native';
import Animated, {FadeOut} from 'react-native-reanimated';
import {load, useOnboarding} from '@/lib/onboarding';
import {color} from '@/ui/theme';

// Read while fonts load, so returning players never wait for it.
void load();

/**
 * Sends a genuine first launch to the onboarding, under a plain cover so Explore never flashes.
 * A launch that opened a link goes straight to that link. Render once, after the root Stack.
 */
export function OnboardingGate() {
  const {status, done} = useOnboarding();
  const path = usePathname();
  const mounted = !!useRootNavigationState()?.key;
  const [open, setOpen] = useState(path === '/');
  const sent = useRef(false);
  const arrived = path.startsWith('/onboarding');
  const settled = arrived || path !== '/' || (status === 'ready' && done);

  useEffect(() => {
    if (sent.current || !open || !mounted || status !== 'ready' || done || path !== '/') return;
    sent.current = true;
    router.push('/onboarding' as Href);
  }, [open, mounted, status, done, path]);
  useEffect(() => {
    if (!open) return;
    // Never leave anyone behind the cover, whatever goes wrong.
    const timer = setTimeout(() => setOpen(false), settled ? arrived ? 120 : 0 : 2500);
    return () => clearTimeout(timer);
  }, [open, settled, arrived]);

  if (!open || (settled && !arrived)) return null;
  return <Animated.View exiting={FadeOut.duration(180)} pointerEvents="none" style={{position: 'absolute', top: 0, right: 0, bottom: 0, left: 0}}><View style={{flex: 1, backgroundColor: color.ink}} /></Animated.View>;
}
