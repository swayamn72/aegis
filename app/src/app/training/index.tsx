import {useInfiniteQuery} from '@tanstack/react-query';
import {Stack, router} from 'expo-router';
import {View, ScrollView} from 'react-native';
import {mascotFor} from '@/lib/format';
import {bookingsQuery, useMe} from '@/lib/queries';
import {nextAction, weekSummary} from '@/lib/training/home';
import {clockLabel, greeting} from '@/lib/training/planner';
import {useTraining} from '@/lib/training/store';
import {focuses} from '@/lib/training/training';
import {AMark, Aegi, Button, Icon, Line, Problem, T, Tap} from '@/ui/kit';
import {Setup} from '@/ui/training/Setup';
import {Check, Gate, Glyph, Heading, LinkRow, Meter, Panel, completeTask, go, useSave, type Ready} from '@/ui/training/parts';
import {color, edge, font} from '@/ui/theme';

function Home({state, profile, data}: Ready) {
  const me = useMe().data;
  const timer = useTraining().timer;
  const bookings = useInfiniteQuery({...bookingsQuery, enabled: !!me && me.adult !== false});
  const save = useSave();
  const {tasks, settings, weekCount} = data;
  const count = tasks.filter(t => t.done).length;
  const week = weekSummary(state, data);
  const next = nextAction(profile, data, bookings.data?.pages.flatMap(p => p.requests) ?? []);
  const open = () => {
    if (next.to === 'sessions') router.navigate('/bookings');
    else if (next.to === 'coaches') router.navigate('/');
    else if (next.to === 'work' && next.assignment) go('/training/homework/' + next.assignment.id);
    else go(next.to === 'profile' ? '/training/setup' : '/training/week');
  };
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{paddingHorizontal: edge, paddingBottom: 40, gap: 14}}>
      <View style={{minHeight: 116, justifyContent: 'center'}}>
        <View pointerEvents="none" style={{position: 'absolute', right: -6, top: 0}}><AMark width={140} height={116} /></View>
        <View pointerEvents="none" style={{position: 'absolute', right: 8, top: 0}}><Aegi who={mascotFor(me?.username ?? profile.handle)} size={112} /></View>
        <T v="slant" accessibilityRole="header" style={{fontSize: 46, lineHeight: 50}}>Training</T>
        <T tint={color.muted} style={{paddingRight: 140}}>{greeting(profile)}</T>
      </View>
      <Line />
      <View>
        <Heading title="Today’s plan" action="Edit plan" onPress={() => go('/training/plan')}><Glyph name="edit" size={18} tint={color.yellow} /></Heading>
        <View style={{flexDirection: 'row', justifyContent: 'space-between', gap: 12, marginBottom: 12}}>
          <T tint={color.muted} style={{flexShrink: 1}}>{focuses[settings.focus]} · {settings.minutes} min{Object.keys(state.today.changes).length ? ' · Today only' : ''}</T>
          <T style={{fontFamily: font.bold}}>{count} of {tasks.length} done</T>
        </View>
        <Meter value={count} max={tasks.length} label="Today’s activities" />
        <View style={{marginTop: 8}}>
          {tasks.map(t => <Check key={t.id} title={t.title} right={t.minutes + ' min'} on={t.done} onPress={() => save.run(() => completeTask(t.id))} />)}
        </View>
      </View>
      <Problem text={save.error} />
      <Button title={count === tasks.length ? 'All done for today' : timer?.endsAt ? 'Back to your timer' : count ? 'Continue session' : 'Start session'} icon={count === tasks.length ? undefined : 'arrow'}
        disabled={count === tasks.length} onPress={() => go('/training/session')} />
      <View style={{flexDirection: 'row', alignItems: 'center', gap: 8}}><Glyph name="lock" size={18} tint={color.muted} /><T v="small" style={{flex: 1}}>Private training</T><T v="small">Saved on this phone</T></View>
      <Panel>
        <Heading title="This week" action={`${weekCount} of ${settings.days} ${settings.days === 1 ? 'day' : 'days'}`} onPress={() => go('/training/week')} />
        <Meter value={weekCount} max={settings.days} label="Weekly training days" />
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44}}><Glyph name="target" tint={color.yellow} />
          <T tint={color.muted} style={{flex: 1}}>{week.done} {week.done === 1 ? 'activity' : 'activities'} done · {count} of {tasks.length} today</T></View>
        <View style={{marginBottom: -8}}>
          <Line />
          <LinkRow icon={<Glyph name="book" tint={color.yellow} />} title={`Homework · ${week.open} open · ${week.completed} done`} onPress={() => go('/training/homework')} />
          <LinkRow last icon={<Glyph name="bell" tint={color.yellow} />} title={'Reminders · ' + (state.reminder ? clockLabel(state.reminder) : 'Off')} onPress={() => go('/training/reminder')} />
        </View>
      </Panel>
      {next.to !== 'week' && <Panel>
        <View><T v="small" tint={color.yellow} style={{fontFamily: font.semi}}>{next.label}</T><T v="title">{next.title}</T><T tint={color.muted}>{next.detail}</T></View>
        <Button outline title={next.button} icon="arrow" onPress={open} />
      </Panel>}
      <View>
        <LinkRow icon={<Icon name="chat" tint={color.yellow} />} title="Ask Aegi" detail="Adjust your plan or get a drill" onPress={() => go('/training/ask')} />
        <LinkRow last icon={<Icon name="game" tint={color.yellow} />} title="Training preferences" detail="Goal, play style, time and tag" onPress={() => go('/training/setup')} />
      </View>
    </ScrollView>
  );
}

export default function Training() {
  const ready = !!useTraining().state;
  return <>
    <Stack.Screen options={{title: '', headerRight: ready ? () => <Tap hitSlop={12} accessibilityLabel="Training reminder" onPress={() => go('/training/reminder')} style={{padding: 6}}><Glyph name="bell" /></Tap> : undefined}} />
    <Gate of={Home} empty={<Setup />} />
  </>;
}
