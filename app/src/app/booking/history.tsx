import {useQuery} from '@tanstack/react-query';
import {FlashList} from '@shopify/flash-list';
import {Stack, router, useLocalSearchParams} from 'expo-router';
import {View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {api} from '@/lib/api';
import type {Delivery} from '@/lib/booking';
import {useMe} from '@/lib/queries';
import {usePull} from '@/ui/Screen';
import {Recording} from '@/ui/booking/Delivery';
import {Panel} from '@/ui/booking/parts';
import {Bone, Notice, T} from '@/ui/kit';
import {edge} from '@/ui/theme';

export default function History() {
  const {id} = useLocalSearchParams<{id: string}>();
  const {bottom} = useSafeAreaInsets();
  const me = useMe();
  const q = useQuery({queryKey: ['deliveries', id], queryFn: () => api<Delivery[]>('deliveries', {id}), enabled: !!me.data, staleTime: 0});
  const refresh = usePull(() => q.refetch());
  return (
    <>
      <Stack.Screen options={{title: 'Previous feedback'}} />
      <FlashList data={q.data ?? []} keyExtractor={(_, i) => String(i)} refreshControl={refresh} contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{padding: edge, paddingBottom: bottom + 24}} ItemSeparatorComponent={() => <View style={{height: 12}} />}
        renderItem={({item, index}) => <Panel><T v="strong">Review {index + 1}</T><Recording url={item.recording} /><T selectable>{item.feedback}</T></Panel>}
        ListEmptyComponent={me.isSuccess && !me.data ? <Notice title="Sign in to see feedback" action="Sign in" onPress={() => router.push('/sign-in')} />
          : q.isError ? <Notice title="Couldn’t load feedback" text={q.error.message} action="Try again" onPress={() => void q.refetch()} />
          : q.isPending ? <Bone height={160} /> : <Notice title="No feedback yet" />} />
    </>
  );
}
