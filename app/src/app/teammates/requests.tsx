import {Stack, router} from 'expo-router';
import {ScrollView} from 'react-native';
import {useMe} from '@/lib/queries';
import {refreshTeam} from '@/lib/teammates';
import {usePull} from '@/ui/Screen';
import {Notice} from '@/ui/kit';
import {Requests} from '@/ui/teammates/Requests';
import {edge} from '@/ui/theme';

export default function RequestsScreen() {
  const me = useMe();
  const refresh = usePull(refreshTeam);
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" refreshControl={refresh} contentContainerStyle={{paddingHorizontal: edge, paddingTop: 8, paddingBottom: 40, gap: 12}}>
      <Stack.Screen options={{title: 'Requests'}} />
      {me.isSuccess && !me.data ? <Notice title="Teammate requests" text="Sign in to see who wants to team up." action="Sign in" onPress={() => router.push('/sign-in')} /> : <Requests />}
    </ScrollView>
  );
}
