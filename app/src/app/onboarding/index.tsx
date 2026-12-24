import {Stack, useLocalSearchParams} from 'expo-router';
import {useOnboarding} from '@/lib/onboarding';
import {Flow} from '@/ui/onboarding/Flow';

export default function Onboarding() {
  const {replay, welcome} = useLocalSearchParams<{replay?: string; welcome?: string}>();
  const {status, done} = useOnboarding();
  // The first visit appears under the opening cover, so it must not slide in.
  return <>
    <Stack.Screen options={{headerShown: false, title: 'Meet Aegi', gestureEnabled: false, animation: replay ? 'fade' : 'none'}} />
    {status === 'ready' && <Flow again={!!replay || done} welcome={!!welcome} />}
  </>;
}
