import {Stack} from 'expo-router';
import {ScrollView, View} from 'react-native';
import {mascotFor} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {useMe} from '@/lib/queries';
import {clockLabel, dayKey, weekDays} from '@/lib/training/planner';
import {commit} from '@/lib/training/store';
import {focuses} from '@/lib/training/training';
import {Aegi, Problem, T, Tap} from '@/ui/kit';
import {Check, Gate, Glyph, Heading, Meter, Panel, completeTask, go, useSave, type Ready} from '@/ui/training/parts';
import {color, edge, font} from '@/ui/theme';

function Week({state, profile, data}: Ready) {
  const me = useMe().data;
  const save = useSave();
  const {tasks, settings, weekCount} = data;
  const today = dayKey(), days = weekDays();
  const minutes = days.reduce((sum, k) => sum + (state.log[k]?.minutes || 0), 0);
  const count = tasks.filter(t => t.done).length;
  const next = tasks.find(t => !t.done);
  const met = weekCount >= settings.days;
  const status = (key: string) => {
    const entry = state.log[key];
    return entry?.complete ? 'Complete' : entry?.minutes ? 'In progress' : key === today ? 'Planned' : key < today ? 'No activity' : '';
  };
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{padding: edge, paddingBottom: 40, gap: 14}}>
      <Panel>
        <Heading title="Weekly goal" action="Edit" onPress={() => go('/training/goals')}><Glyph name="edit" size={18} tint={color.yellow} /></Heading>
        <T tint={color.muted}>{weekCount} of {settings.days} {settings.days === 1 ? 'day' : 'days'} · {minutes} min logged</T>
        <Meter value={weekCount} max={settings.days} label="Weekly training days" />
        <View style={{flexDirection: 'row', justifyContent: 'space-between'}}>
          {days.map(key => {
            const date = new Date(key + 'T12:00:00'), entry = state.log[key];
            return (
              <View key={key} accessible accessibilityLabel={date.toLocaleDateString('en', {weekday: 'long'}) + (status(key) && ', ' + status(key))} style={{alignItems: 'center', gap: 6, flex: 1}}>
                <T v="small" maxFontSizeMultiplier={1.1} tint={key === today ? color.yellow : color.muted} style={{fontSize: 13}}>{date.toLocaleDateString('en', {weekday: 'short'})}</T>
                <View style={{width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderWidth: key === today || entry?.minutes ? 1.5 : 0,
                  borderColor: color.yellow, borderStyle: entry?.minutes || key === today ? 'solid' : 'dashed', backgroundColor: entry?.complete ? color.yellow : entry?.minutes ? 'rgba(255,224,27,0.16)' : color.surface}}>
                  {entry?.complete ? <Glyph name="check" size={20} tint={color.ink} weight={2.6} /> : <T maxFontSizeMultiplier={1.1} style={{fontFamily: font.semi, fontSize: 15}}>{date.getDate()}</T>}
                </View>
              </View>
            );
          })}
        </View>
        {state.week.goal ? <Check last title={state.week.goal} on={state.week.done} onPress={() => save.run(() => commit(s => {s.week.done = !s.week.done;}), haptic.tap)} />
          : <Tap onPress={() => go('/training/goals')} style={{flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44}}><Glyph name="plus" size={20} tint={color.yellow} /><T tint={color.yellow} style={{fontFamily: font.semi}}>Add a personal goal</T></Tap>}
        {(met || !next) && <View style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
          <Aegi who={mascotFor(me?.username ?? profile.handle)} size={64} /><T style={{flex: 1}}>{met ? 'Nice work! You reached your weekly goal.' : 'Time for a well-earned break.'}</T></View>}
      </Panel>
      <Problem text={save.error} />
      <Panel>
        <Heading title="Today’s training" action="Edit plan" onPress={() => go('/training/plan')}><Glyph name="edit" size={18} tint={color.yellow} /></Heading>
        <T tint={color.muted}>{focuses[settings.focus]} · {settings.minutes} min{Object.keys(state.today.changes).length ? ' · Today only' : ''}</T>
        <View>{tasks.map((t, i) => <Check key={t.id} title={t.title} detail={clockLabel(t.start) + ' · ' + t.detail} right={t.minutes + ' min'} on={t.done} last={i === tasks.length - 1} onPress={() => save.run(() => completeTask(t.id))} />)}</View>
        <Meter value={count} max={tasks.length} label="Completed activities" />
        <T v="small">{count} of {tasks.length} done{count && next ? `. Up next, ${next.title.toLowerCase()} for ${next.minutes} minutes.` : ''}</T>
      </Panel>
      <Panel>
        <T v="title" accessibilityRole="header">Activity this week</T>
        {days.filter(key => key <= today).map(key => (
          <View key={key} style={{flexDirection: 'row', justifyContent: 'space-between', gap: 12}}>
            <T>{new Date(key + 'T12:00:00').toLocaleDateString('en', {weekday: 'long'})}</T>
            <T tint={color.muted}>{status(key)}{state.log[key]?.minutes ? ` · ${state.log[key]?.minutes} min` : ''}</T>
          </View>
        ))}
      </Panel>
    </ScrollView>
  );
}

export default function WeekScreen() {
  return <><Stack.Screen options={{title: 'My week'}} /><Gate of={Week} /></>;
}
