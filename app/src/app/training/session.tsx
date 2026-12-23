import {Stack, router, type Href} from 'expo-router';
import {useEffect, useState} from 'react';
import {ScrollView, View} from 'react-native';
import Svg, {Circle} from 'react-native-svg';
import {mascotFor} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {useMe} from '@/lib/queries';
import {setTimer, useTraining} from '@/lib/training/store';
import {begin, countdown, pause, remaining, resume} from '@/lib/training/timer';
import {Aegi, Button, Notice, Problem, T} from '@/ui/kit';
import {Gate, completeTask, useSave, type Ready} from '@/ui/training/parts';
import {color, edge, font} from '@/ui/theme';

const SIZE = 252, R = 116, AROUND = 2 * Math.PI * R;

function Session({state, profile, data}: Ready) {
  const me = useMe().data;
  const saved = useTraining().timer;
  const save = useSave();
  const [now, setNow] = useState(() => Date.now());
  const {tasks, weekCount, settings} = data;
  const task = tasks.find(t => !t.done);
  const total = (task?.minutes ?? 0) * 60_000;
  // Editing the plan changes an activity's length, so its old timer no longer fits.
  const timer = saved && task && saved.task === task.id && saved.day === state.today.key && saved.total === total ? saved : null;
  const left = timer ? remaining(timer, now) : total;
  const running = !!timer?.endsAt && left > 0;
  const over = !!timer && left === 0;

  useEffect(() => {
    if (!running) return;
    const every = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(every);
  }, [running]);
  useEffect(() => {if (over) haptic.success();}, [over]);

  if (!task) {
    const met = weekCount >= settings.days;
    return <ScrollView contentContainerStyle={{flexGrow: 1, justifyContent: 'center'}}>
      <Notice title={met ? 'Weekly goal reached' : 'Done for today'} text={met ? 'Nice work! You reached your weekly goal.' : `Time for a well-earned break. ${weekCount} of ${settings.days} training days this week.`} action="Back to training" onPress={() => router.dismissTo('/training' as Href)} />
    </ScrollView>;
  }
  const start = () => {
    setNow(Date.now());
    setTimer(resume(timer ?? begin(state.today.key, task.id, task.minutes)));
  };
  const finish = () => save.run(async () => {
    await completeTask(task.id);
    setTimer(null);
  });
  const later = tasks.filter(t => !t.done).slice(1);
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{padding: edge, paddingBottom: 40, gap: 18}}>
      <View style={{alignItems: 'center', gap: 4}}>
        <T v="small">Activity {tasks.indexOf(task) + 1} of {tasks.length}</T>
        <T v="display" accessibilityRole="header" style={{textAlign: 'center'}}>{task.title}</T>
        <T tint={color.muted} style={{textAlign: 'center'}}>{task.detail}</T>
      </View>
      <View style={{alignSelf: 'center', width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center'}}>
        <Svg width={SIZE} height={SIZE} style={{position: 'absolute', transform: [{rotate: '-90deg'}]}}>
          <Circle cx={SIZE / 2} cy={SIZE / 2} r={R} stroke={color.raised} strokeWidth={12} fill="none" />
          {left > 0 && <Circle cx={SIZE / 2} cy={SIZE / 2} r={R} stroke={color.yellow} strokeWidth={12} strokeLinecap="round" fill="none" strokeDasharray={`${AROUND}`} strokeDashoffset={AROUND * (1 - left / total)} />}
        </Svg>
        <Aegi who={mascotFor(me?.username ?? profile.handle)} size={92} />
        <T accessibilityRole="timer" maxFontSizeMultiplier={1.1} style={{fontFamily: font.display, fontSize: 58, lineHeight: 64, fontVariant: ['tabular-nums']}}>{countdown(left)}</T>
        <T v="small">{over ? 'Time’s up' : running ? 'Stay with it' : timer ? 'Paused' : task.minutes + ' minutes'}</T>
      </View>
      <Problem text={save.error} />
      {over ? <Button title="Mark as done" icon="arrow" busy={save.busy} onPress={finish} /> : <>
        <Button title={running ? 'Pause' : timer ? 'Resume' : 'Start timer'} onPress={() => running && timer ? setTimer(pause(timer)) : start()} />
        <Button outline title="Mark as done" busy={save.busy} onPress={finish} />
      </>}
      {later.length > 0 && <View>
        <T v="strong" accessibilityRole="header" style={{marginBottom: 4}}>Up next</T>
        {later.map((t, i) => <View key={t.id} style={{flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 12, borderBottomWidth: i === later.length - 1 ? 0 : 1, borderColor: color.line}}>
          <T style={{flex: 1}}>{t.title}</T><T tint={color.muted}>{t.minutes} min</T></View>)}
      </View>}
    </ScrollView>
  );
}

export default function SessionScreen() {
  return <><Stack.Screen options={{title: 'Today’s session'}} /><Gate of={Session} /></>;
}
