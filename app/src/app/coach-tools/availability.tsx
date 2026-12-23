import {useMutation} from '@tanstack/react-query';
import {router, type Href} from 'expo-router';
import {useState} from 'react';
import {ScrollView, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {ApiError, api} from '@/lib/api';
import {HORIZON, HOUR, MAX_SLOTS, blocked, changes, dayAfter, holding, localStart, onDay, plural, rebase, refreshSeller, saveDraft, sellerQuery, today, useDraft, type Seller, type SellerProfile} from '@/lib/coach-tools';
import {clock, day as dayName, nowSeconds} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {client} from '@/lib/queries';
import {usePull} from '@/ui/Screen';
import {Button, Choice, Problem, T, Tap} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';
import {Gate, Glyph, confirm} from '@/ui/coach-tools/parts';
import {WeekStrip} from '@/ui/coach-tools/WeekStrip';

const parts = [{name: 'Morning', from: 6}, {name: 'Afternoon', from: 12}, {name: 'Evening', from: 18}, {name: 'Early hours', from: 0}];
const zoneId = Intl.DateTimeFormat().resolvedOptions().timeZone;
const zone = /^Asia\/(Calcutta|Kolkata)$/.test(zoneId) ? 'India' : zoneId.replace(/_/g, ' ');

function Editor({data, p, user}: {data: Seller; p: SellerProfile; user: string}) {
  const {bottom} = useSafeAreaInsets();
  const refresh = usePull(refreshSeller);
  const draft = useDraft(user);
  const now = nowSeconds(), first = today(), last = dayAfter(first, 90);
  const [picked, setPicked] = useState(first);
  const [minute, setMinute] = useState(0);
  const [early, setEarly] = useState(false);
  const [hint, setHint] = useState('');
  const day = Math.max(picked, first);
  const slots = rebase(p.slots, draft.times, now), changed = changes(p.slots, slots, now);
  const moved = !!draft.times && changed > 0 && draft.times.base.filter(s => s > now).join() !== p.slots.filter(s => s > now).join();
  const starts = onDay(slots, day);
  const counts = new Map<number, number>();
  for (const s of slots) {
    const d = new Date(s * 1000).setHours(0, 0, 0, 0);
    counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  const save = useMutation({
    mutationFn: () => api<{slots: number[]; profileRevision: string}>('availability_save', {username: user, slots: slots.filter(s => s > nowSeconds()), profileRevision: data.profileRevision}),
    onSuccess: saved => {
      haptic.success();
      setHint('');
      client.setQueryData(sellerQuery.queryKey, old => old?.application ? {...old, profileRevision: saved.profileRevision, application: {...old.application, slots: saved.slots}} : old);
      saveDraft(user, {times: undefined, timesNote: 'Saved. Players can book these times now.'});
      void refreshSeller();
    },
    onError: error => {
      haptic.error();
      // Fetch what changed. The edits here stay, on top of the newest times.
      if (error instanceof ApiError && error.status === 409) void refreshSeller();
    },
  });
  const update = (next: number[], note = '') => {
    // Saving replaces the draft, so an edit made meanwhile would vanish.
    if (save.isPending) return;
    save.reset();
    setHint('');
    saveDraft(user, {times: {base: p.slots, slots: next}, timesNote: note});
  };
  const add = (list: number[]) => {
    const next = [...slots];
    for (const s of list) if (!blocked(next, data.requests, s, now)) next.push(s);
    if (next.length > slots.length) update(next);
  };
  const free = (s: number) => !holding(data.requests, s);
  const open = starts.filter(free).length;
  const conflict = save.error instanceof ApiError && save.error.status === 409;

  function cell(hour: number) {
    const start = localStart(day, hour, 0);
    if (start === null) return null;
    const within = (s?: number | null) => s != null && s >= start && s < start + HOUR;
    const booking = data.requests.find(r => (r.status === 'accepted' || r.status === 'pending') && within(r.slot));
    const listed = starts.find(within);
    const at = booking?.slot ?? listed ?? start + minute * 60;
    const on = !booking && listed !== undefined;
    const off = !!booking || (!on && (at <= now || at > now + HORIZON || !free(at)));
    return (
      <Tap key={hour} disabled={off} accessibilityState={{selected: on, disabled: off}} accessibilityLabel={`${clock(at)}, ${booking ? 'booked' : on ? 'open' : off ? 'unavailable' : 'closed'}`}
        onPress={() => {
          if (on) {haptic.select(); return update(slots.filter(s => s !== listed));}
          const why = blocked(slots, data.requests, at, now);
          if (why) {haptic.error(); return setHint(why);}
          haptic.select();
          update([...slots, at]);
        }}
        style={{width: '31.5%', flexGrow: 1, minHeight: 50, borderRadius: 10, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', backgroundColor: on ? color.yellow : booking ? color.raised : color.surface}}>
        <T maxFontSizeMultiplier={1.2} tint={on ? color.ink : color.ivory} style={{fontFamily: on ? font.bold : font.medium}}>{clock(at)}</T>
        {booking && <T v="small" maxFontSizeMultiplier={1.2} style={{fontSize: 12, lineHeight: 14}}>{booking.status === 'pending' ? 'Requested' : 'Booked'}</T>}
      </Tap>
    );
  }
  const text = (title: string, onPress: () => void, tint: string = color.yellow, label = title) => (
    <Tap onPress={onPress} accessibilityLabel={label} hitSlop={6} style={{minHeight: 44, justifyContent: 'center'}}><T v="small" tint={tint} style={{fontFamily: font.semi}}>{title}</T></Tap>
  );
  const note = hint || (moved ? 'Your times also changed somewhere else. Your edits here are added on top.' : draft.timesNote);
  return (
    <View style={{flex: 1}}>
      <ScrollView contentInsetAdjustmentBehavior="automatic" refreshControl={refresh} contentContainerStyle={{paddingHorizontal: edge, paddingBottom: 24, gap: 14}}>
        <WeekStrip first={first} last={last} selected={day} counts={counts} onSelect={d => {setPicked(d); setHint('');}} />
        <View>
          <T v="strong" accessibilityRole="header">{dayName(day / 1000)} · {open ? plural(open, 'open time') : 'no open times'}</T>
          <T v="small">Tap an hour to open or close it. Sessions last one hour. Times are in {zone} time.</T>
        </View>
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap'}}>
          <T v="small">Start at</T>{[0, 15, 30, 45].map(m => <Choice key={m} on={minute === m} label={':' + String(m).padStart(2, '0')} onPress={() => setMinute(m)} />)}
        </View>
        {parts.map(({name, from}) => {
          const hours = Array.from({length: 6}, (_, i) => from + i);
          if (!from && !early && !starts.some(s => new Date(s * 1000).getHours() < 6)) return <View key={name} style={{alignItems: 'flex-start'}}>{text('Show 12 AM to 6 AM', () => setEarly(true))}</View>;
          const fill = hours.map(h => localStart(day, h, minute)).filter(s => s !== null);
          return (
            <View key={name} style={{gap: 4}}>
              <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'}}>
                <T style={{fontFamily: font.semi}}>{name}</T>
                {fill.some(s => !blocked(slots, data.requests, s, now)) && text('Open all', () => {haptic.select(); add(fill);}, color.yellow, `Open all ${name.toLowerCase()}`)}
              </View>
              <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>{hours.map(cell)}</View>
            </View>
          );
        })}
        {starts.length > 0 && <Tap onPress={() => {setHint(''); router.push(`/coach-tools/repeat?day=${day}` as Href);}} style={{flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 64, backgroundColor: color.surface, borderRadius: 14, borderCurve: 'continuous', paddingHorizontal: 14, paddingVertical: 10}}>
          <Glyph name="repeat" tint={color.yellow} /><View style={{flex: 1}}><T v="strong">Repeat this day</T><T v="small">Copy these times to other days and weeks</T></View>
        </Tap>}
        <View style={{flexDirection: 'row', gap: 24}}>
          {starts.some(free) && text('Clear this day', () => confirm('Close every time on this day?', 'Booked sessions stay the same.', 'Close times', () => update(slots.filter(s => !starts.includes(s) || !free(s)))), color.error)}
          {slots.some(free) && text('Clear all times', () => confirm('Close all your times?', 'Booked sessions stay the same. Nothing changes until you save.', 'Close all', () => update(slots.filter(s => !free(s)))), color.error)}
        </View>
        <T v="small" tint={color.dim}>{slots.length} of {MAX_SLOTS} times open in the next 90 days. Booking limits still apply.{data.next ? ' Only your latest 200 bookings are checked here.' : ''}</T>
      </ScrollView>
      <View style={{paddingHorizontal: edge, paddingTop: 12, paddingBottom: Math.max(bottom, 12), gap: 8, borderTopWidth: 1, borderColor: color.line}}>
        <Problem text={conflict ? 'Your profile or times changed on another device. We loaded the latest and kept your edits. Check them and save again.' : save.error?.message} />
        {!!note && !save.error && <T v="small" tint={hint ? color.error : color.yellow} accessibilityLiveRegion="polite">{note}</T>}
        {changed > 0 && <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'}}><T v="small">{plural(changed, 'unsaved change')}</T>
          {text('Undo all', () => {save.reset(); saveDraft(user, {times: undefined, timesNote: ''});}, color.ivory)}</View>}
        <Button title="Save availability" busy={save.isPending} disabled={!changed} onPress={() => save.mutate()} />
      </View>
    </View>
  );
}

export default function Availability() {
  return <Gate title="Availability" profile>{(data, me) => data.application && <Editor data={data} p={data.application} user={me.username} />}</Gate>;
}
