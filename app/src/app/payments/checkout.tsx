import {Stack, useLocalSearchParams} from 'expo-router';
import {View} from 'react-native';
import type {Target} from '@/lib/payments';
import {Checkout} from '@/ui/payments/Checkout';
import {PayGate} from '@/ui/payments/parts';

export default function CheckoutScreen() {
  const p = useLocalSearchParams<{coachId?: string; offerId?: string; revision?: string; slot?: string}>();
  const target: Target | undefined = p.coachId && p.offerId && p.revision ? {coachId: p.coachId, offerId: p.offerId, revision: Number(p.revision), slot: p.slot ? Number(p.slot) : null} : undefined;
  return <PayGate title="Checkout">{(me, mode) => <View style={{flex: 1}}>
    <Stack.Screen options={{title: 'Checkout'}} />
    <Checkout username={me.username} mode={mode} provider={me.paymentProvider} target={target} />
  </View>}</PayGate>;
}
