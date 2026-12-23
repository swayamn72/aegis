import {useRef, useState} from 'react';
import {FlatList, View, useWindowDimensions} from 'react-native';
import {dayAfter} from '@/lib/coach-tools';
import {haptic} from '@/lib/haptics';
import {T, Tap} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';
import {Glyph} from './parts';

const month = new Intl.DateTimeFormat('en-IN', {month: 'long', year: 'numeric'});
const weekday = new Intl.DateTimeFormat('en-IN', {weekday: 'short'});
const full = new Intl.DateTimeFormat('en-IN', {weekday: 'long', day: 'numeric', month: 'long'});

/** Swipeable Monday-to-Sunday pages covering the 90 days a coach can open. */
export function WeekStrip({first, last, selected, counts, onSelect}: {
  first: number; last: number; selected: number; counts: Map<number, number>; onSelect: (day: number) => void;
}) {
  const {width} = useWindowDimensions();
  const list = useRef<FlatList<number>>(null);
  const monday = dayAfter(first, -((new Date(first).getDay() + 6) % 7));
  const weeks: number[] = [];
  for (let w = monday; w <= last; w = dayAfter(w, 7)) weeks.push(w);
  const [page, setPage] = useState(() => Math.max(0, weeks.findLastIndex(w => w <= selected)));
  // While an arrow scrolls the list, ignore the pages it passes.
  const goal = useRef<number | null>(null);
  const turn = (to: number) => {
    goal.current = to;
    haptic.select();
    setPage(to);
    list.current?.scrollToIndex({index: to, animated: true});
  };
  const arrow = (label: string, to: number, flip: boolean) => (
    <Tap accessibilityLabel={label} disabled={to < 0 || to >= weeks.length} onPress={() => turn(to)} style={{width: 44, height: 44, alignItems: 'center', justifyContent: 'center', transform: [{rotate: flip ? '180deg' : '0deg'}]}}>
      <Glyph name="left" size={22} /></Tap>
  );
  return (
    <View>
      <View style={{flexDirection: 'row', alignItems: 'center'}}>
        <T v="title" style={{flex: 1}}>{month.format(dayAfter(weeks[Math.min(page, weeks.length - 1)], 3))}</T>
        {arrow('Previous week', page - 1, false)}{arrow('Next week', page + 1, true)}
      </View>
      <FlatList ref={list} horizontal pagingEnabled data={weeks} keyExtractor={String} showsHorizontalScrollIndicator={false} style={{marginHorizontal: -edge}}
        initialScrollIndex={page} getItemLayout={(_, index) => ({length: width, offset: width * index, index})} extraData={[selected, counts]} scrollEventThrottle={64}
        onScrollBeginDrag={() => {goal.current = null;}}
        onScroll={e => {
          const at = Math.max(0, Math.min(weeks.length - 1, Math.round(e.nativeEvent.contentOffset.x / width)));
          if (goal.current === null) setPage(at);
          else if (goal.current === at) goal.current = null;
        }}
        renderItem={({item}) => (
          <View style={{width, flexDirection: 'row', gap: 4, paddingHorizontal: edge}}>
            {Array.from({length: 7}, (_, i) => dayAfter(item, i)).map(d => {
              const on = d === selected, n = counts.get(d) ?? 0;
              return (
                <Tap key={d} disabled={d < first || d > last} accessibilityState={{selected: on}} accessibilityLabel={`${full.format(d)}, ${n ? n + ' open' : 'no times'}`} onPress={() => {haptic.select(); onSelect(d);}}
                  style={{flex: 1, minHeight: 66, borderRadius: 12, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', gap: 1, backgroundColor: on ? color.yellow : 'transparent'}}>
                  <T v="small" maxFontSizeMultiplier={1.1} tint={on ? color.ink : color.muted} style={{fontSize: 13}}>{weekday.format(d)}</T>
                  <T maxFontSizeMultiplier={1.1} tint={on ? color.ink : color.ivory} style={{fontFamily: font.bold, fontSize: 18}}>{new Date(d).getDate()}</T>
                  <View style={{width: 6, height: 6, borderRadius: 3, backgroundColor: !n ? 'transparent' : on ? color.ink : color.yellow}} />
                </Tap>
              );
            })}
          </View>
        )} />
    </View>
  );
}
