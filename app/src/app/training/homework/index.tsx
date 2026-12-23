import {FlashList} from '@shopify/flash-list';
import {Stack} from 'expo-router';
import {View} from 'react-native';
import type {Work} from '@/lib/training/training';
import {Button, Icon, Notice, T, Tap} from '@/ui/kit';
import {Box, Gate, Glyph, dueText, go, type Ready} from '@/ui/training/parts';
import {color, edge} from '@/ui/theme';

const Row = ({item}: {item: Work}) => (
  <Tap accessibilityLabel={(item.done ? 'Completed. ' : '') + item.title + '. ' + dueText(item)} onPress={() => go('/training/homework/' + item.id)}
    style={{flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 68, paddingVertical: 10, borderBottomWidth: 1, borderColor: color.line}}>
    {!item.created && <Box on={item.done} />}
    <View style={{flex: 1, gap: 2}}>
      <T v="strong" numberOfLines={2} tint={item.done ? color.muted : color.ivory} style={item.done && {textDecorationLine: 'line-through'}}>{item.title}</T>
      <T v="small" tint={dueText(item).includes('Overdue') ? color.error : color.muted}>{dueText(item)}</T>
    </View>
    <Icon name="right" size={18} tint={color.muted} />
  </Tap>
);

function List({state, profile, data}: Ready) {
  const created = state.homework.filter(h => h.created);
  const rows: (Work | string)[] = [...data.homework, ...(created.length ? ['Created by you', ...created] : [])];
  return (
    <FlashList data={rows} keyExtractor={r => typeof r === 'string' ? r : r.id} getItemType={r => typeof r} contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{paddingHorizontal: edge, paddingBottom: 40}}
      renderItem={({item}) => typeof item === 'string' ? <T v="title" accessibilityRole="header" style={{marginTop: 24, marginBottom: 4}}>{item}</T> : <Row item={item} />}
      ListHeaderComponent={data.homework.length ? null : <Notice title="No homework yet" text="Add a code from your coach to track your next assignment." action="Add homework" onPress={() => go('/training/homework/add')} />}
      ListFooterComponent={profile.goal === 'teach' ? <Button outline title="Create assignment" onPress={() => go('/training/homework/create')} style={{marginTop: 20}} /> : null} />
  );
}

export default function Homework() {
  return <>
    <Stack.Screen options={{title: 'Homework', headerRight: () => <Tap hitSlop={12} accessibilityLabel="Add homework code" onPress={() => go('/training/homework/add')} style={{padding: 6}}><Glyph name="plus" size={26} /></Tap>}} />
    <Gate of={List} />
  </>;
}
