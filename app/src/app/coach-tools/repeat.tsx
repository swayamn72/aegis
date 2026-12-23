import {Stack, router, useLocalSearchParams} from 'expo-router';
import {useState} from 'react';
import {ScrollView, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {onDay, plural, rebase, repeat, saveDraft, useDraft, type Seller, type SellerProfile} from '@/lib/coach-tools';
import {clock, day as dayName, nowSeconds} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {Button, Choice, T} from '@/ui/kit';
import {color, edge} from '@/ui/theme';
import {Gate, Header} from '@/ui/coach-tools/parts';

const week = [['Mon', 1], ['Tue', 2], ['Wed', 3], ['Thu', 4], ['Fri', 5], ['Sat', 6], ['Sun', 0]] as const;
const sets = [['Every day', [0, 1, 2, 3, 4, 5, 6]], ['Weekdays', [1, 2, 3, 4, 5]], ['Weekends', [0, 6]]] as const;
const same = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every(x => b.includes(x));

function Repeat({data, p, user, day}: {data: Seller; p: SellerProfile; user: string; day: number}) {
  const {bottom} = useSafeAreaInsets();
  const draft = useDraft(user);
  const now = nowSeconds();
  const slots = rebase(p.slots, draft.times, now);
  const [days, setDays] = useState<number[]>([new Date(day).getDay()]);
  const [weeks, setWeeks] = useState(4);
  const plan = repeat(slots, data.requests, day, days, weeks, now);
  function apply() {
    haptic.success();
    saveDraft(user, {times: {base: p.slots, slots: plan.slots},
      timesNote: `Added ${plural(plan.added, 'time')}. Save to publish.` + (plan.skipped ? ` Left out ${plan.skipped} that overlap or can’t be booked.` : '')});
    router.back();
  }
  return (
    <ScrollView contentContainerStyle={{padding: edge, paddingTop: 20, paddingBottom: bottom + 20, gap: 14}}>
      <View><T v="title" accessibilityRole="header">Repeat {dayName(day / 1000)}</T><T v="small">{onDay(slots, day).map(clock).join(', ')}</T></View>
      <Header>On these days</Header>
      <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>{sets.map(([name, list]) => <Choice key={name} on={same(days, list)} label={name} onPress={() => setDays([...list])} />)}</View>
      <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>{week.map(([name, d]) => <Choice key={d} on={days.includes(d)} label={name} onPress={() => setDays(days.includes(d) ? days.filter(x => x !== d) : [...days, d])} />)}</View>
      <Header>For the next</Header>
      <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>{[1, 2, 4, 8, 13].map(n => <Choice key={n} on={weeks === n} label={n === 13 ? '90 days' : plural(n, 'week')} onPress={() => setWeeks(n)} />)}</View>
      <T v="small" tint={color.muted}>{plan.skipped ? `${plural(plan.skipped, 'time')} will be left out because they overlap or can’t be booked.` : 'Times you already opened stay open.'}</T>
      <Button title={plan.added ? `Add ${plural(plan.added, 'time')}` : 'Nothing to add'} disabled={!plan.added} onPress={apply} />
    </ScrollView>
  );
}

export default function RepeatSheet() {
  const {day} = useLocalSearchParams<{day: string}>();
  return <>
    <Stack.Screen options={{presentation: 'formSheet', sheetAllowedDetents: [0.75, 1], sheetGrabberVisible: true, headerShown: false}} />
    <Gate title="Repeat" profile>{(data, me) => data.application && <Repeat data={data} p={data.application} user={me.username} day={Number(day)} />}</Gate>
  </>;
}
