import {Stack, router} from 'expo-router';
import {useState} from 'react';
import {View} from 'react-native';
import {confirm} from '@/lib/account';
import {api} from '@/lib/api';
import {accountChanged} from '@/lib/queries';
import {Gate, Page, Prove} from '@/ui/account/parts';
import {Field, Notice, T} from '@/ui/kit';
import {color} from '@/ui/theme';

const facts = [
  'Your account and any coach listing are deleted, and you’re signed out everywhere.',
  'Pending and future sessions are cancelled.',
  'Your chat text is removed. Other people keep their own messages.',
  'Limited report and verification records remain.',
  'Your username stays reserved for 90 days.',
  'This does not delete your training data.',
];
export default function Delete() {
  const [typed, setTyped] = useState('');
  const [done, setDone] = useState(false);
  if (done) {
    return <Page title=""><Stack.Screen options={{headerBackVisible: false, gestureEnabled: false}} />
      <Notice title="Account deleted" text="Your Aegis marketplace account is gone. Thanks for playing." action="Done" onPress={() => router.dismissTo('/')} /></Page>;
  }
  return (
    <Gate minor title="Delete account">{me => (
      <Page title="Delete account">
        <T v="title" accessibilityRole="header">This can’t be undone</T>
        <View style={{gap: 10}}>
          {facts.map(f => <View key={f} style={{flexDirection: 'row', gap: 10}}><T tint={color.error}>•</T><T tint={color.muted} style={{flex: 1}}>{f}</T></View>)}
        </View>
        <Field label="Type DELETE to confirm" value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} spellCheck={false} maxLength={6} />
        <Prove me={me} title="Delete my account" ready={typed === 'DELETE'} run={proof => api('delete_account', proof)}
          before={go => confirm('Delete @' + me.username + '?', 'Your account will be gone for good.', 'Delete', go)}
          onDone={() => {
            setDone(true);
            accountChanged(null);
          }} />
      </Page>
    )}</Gate>
  );
}
