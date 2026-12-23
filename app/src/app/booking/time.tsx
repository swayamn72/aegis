import {Stack, router, useLocalSearchParams} from 'expo-router';
import {useState} from 'react';
import {ScrollView, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {DAY, canSchedule, failure, otherSide, useBooking, useNow, useUnit} from '@/lib/booking';
import {clock, day, when} from '@/lib/format';
import {Bone, Button, Choice, Notice, Problem, T} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';

const at = (offset: number, hour: number, minute: number) => {
  const d = new Date();
  return Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset, hour, minute).getTime() / 1000);
};
const hours = Array.from({length: 24}, (_, h) => h);

export default function Time() {
  const {id} = useLocalSearchParams<{id: string}>();
  const {bottom} = useSafeAreaInsets();
  const {order: r, loading} = useBooking(id);
  const now = useNow();
  const unit = useUnit(r, () => router.back());
  const [picked, setPicked] = useState<number>();
  const [hour, setHour] = useState<number>();
  const [minute, setMinute] = useState(0);
  const options = <Stack.Screen options={{title: 'Pick a time', presentation: 'formSheet', sheetAllowedDetents: [0.75, 1], sheetGrabberVisible: true}} />;
  if (!r) return <View style={{padding: edge}}>{options}{loading ? <Bone height={200} /> : <Notice title="Booking not found" action="Close" onPress={() => router.back()} />}</View>;
  if (!canSchedule(r, now) && !unit.isPending && !unit.isSuccess) {
    return <View style={{padding: edge}}>{options}<Notice title="This booking has changed" text="Go back to see the latest." action="Go back" onPress={() => router.back()} /></View>;
  }
  const end = Math.min(r.expires ?? 0, now + 90 * DAY);
  const open = (d: number, h: number, m: number) => at(d, h, m) > now && at(d, h, m) < end;
  const days = Array.from({length: 91}, (_, d) => d).filter(d => at(d, 23, 45) > now && at(d, 0, 0) < end);
  const date = picked ?? days.find(d => hours.some(h => open(d, h, minute))) ?? 0;
  const slot = hour !== undefined && open(date, hour, minute) ? at(date, hour, minute) : undefined;
  const free = hours.filter(h => open(date, h, minute));
  return (
    <View style={{flex: 1}}>
      {options}
      <ScrollView contentContainerStyle={{padding: edge, gap: 14}}>
        <T tint={color.muted}>{r.slot != null ? `The time changes only if ${otherSide(r)} accepts.` : `${otherSide(r)} needs to accept it.`}</T>
        <T v="strong" accessibilityRole="header">Day</T>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginHorizontal: -edge}} contentContainerStyle={{gap: 8, paddingHorizontal: edge}}>
          {days.map(d => <Choice key={d} on={d === date} label={day(at(d, 12, 0))} onPress={() => setPicked(d)} />)}
        </ScrollView>
        <T v="strong" accessibilityRole="header">Minutes past the hour</T>
        <View style={{flexDirection: 'row', gap: 8}}>
          {[0, 15, 30, 45].map(m => <Choice key={m} on={m === minute} label={':' + String(m).padStart(2, '0')} onPress={() => setMinute(m)} />)}
        </View>
        <T v="strong" accessibilityRole="header">Start time</T>
        <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
          {free.map(h => <Choice key={h} on={h === hour} label={clock(at(date, h, minute))} onPress={() => setHour(h)} />)}
          {!free.length && <T tint={color.muted}>No times left on this day.</T>}
        </View>
        <T v="small">Times are in your phone’s time zone.</T>
      </ScrollView>
      <View style={{paddingHorizontal: edge, paddingTop: 12, paddingBottom: Math.max(bottom, 12), gap: 10, borderTopWidth: 1, borderColor: color.line}}>
        {slot && <T tint={color.yellow} style={{fontFamily: font.semi}}>{when(slot)}</T>}
        <Problem text={failure(unit.error)} />
        <Button title="Send this time" busy={unit.isPending} disabled={!slot} onPress={() => unit.mutate({op: 'propose', slot})} />
      </View>
    </View>
  );
}
