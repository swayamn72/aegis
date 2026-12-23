import {FlashList} from '@shopify/flash-list';
import {useInfiniteQuery, useMutation} from '@tanstack/react-query';
import {Stack} from 'expo-router';
import {View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {blocksChanged, blocksQuery, confirm, fullDate, type Blocked} from '@/lib/account';
import {api} from '@/lib/api';
import {mascotFor} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {usePull} from '@/ui/Screen';
import {Failed, Gate, Loading} from '@/ui/account/parts';
import {Avatar, Button, Notice, Problem, T} from '@/ui/kit';
import {color, edge} from '@/ui/theme';

function Person({p}: {p: Blocked}) {
  const undo = useMutation({
    mutationFn: () => api('unblock', {targetId: p.id}),
    onSuccess: () => {
      haptic.success();
      blocksChanged();
    },
    onError: () => haptic.error(),
  });
  return (
    <View style={{paddingVertical: 12, borderBottomWidth: 1, borderColor: color.line, gap: 6}}>
      <View style={{flexDirection: 'row', alignItems: 'center', gap: 14}}>
        <Avatar who={mascotFor(p.username)} size={48} />
        <View style={{flex: 1, minWidth: 0}}><T v="strong" numberOfLines={1}>@{p.username}</T><T v="small">Blocked {fullDate(p.created)}</T></View>
        <Button outline title="Unblock" busy={undo.isPending} style={{minHeight: 44}}
          onPress={() => confirm(`Unblock @${p.username}?`, 'They may be able to find and message you again.', 'Unblock', () => undo.mutate())} />
      </View>
      <Problem text={undo.error?.message} />
    </View>
  );
}
function List() {
  const {bottom} = useSafeAreaInsets();
  const q = useInfiniteQuery(blocksQuery);
  const refresh = usePull(() => q.refetch());
  if (q.isPending) return <View style={{padding: edge, gap: 14}}><Loading /></View>;
  if (!q.data) return <Failed q={q} />;
  return (
    <FlashList data={q.data.pages.flatMap(p => p.blocks)} keyExtractor={p => p.id} renderItem={({item}) => <Person p={item} />} refreshControl={refresh}
      contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{paddingHorizontal: edge, paddingBottom: bottom + 24}}
      onEndReached={() => {if (q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage();}}
      ListEmptyComponent={<Notice title="No one is blocked" text="People you block show up here, and you can unblock them at any time." />}
      ListFooterComponent={q.isFetchNextPageError ? <Button outline title="Try again" onPress={() => void q.fetchNextPage()} style={{marginTop: 16}} /> : null} />
  );
}
export default function BlockedScreen() {
  return <Gate title="Blocked people">{() => <><Stack.Screen options={{title: 'Blocked people'}} /><List /></>}</Gate>;
}
