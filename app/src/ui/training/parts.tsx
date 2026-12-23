import {router, type Href} from 'expo-router';
import {useEffect, useRef, useState, type ComponentType, type ReactNode} from 'react';
import {Switch, View, type StyleProp, type ViewStyle} from 'react-native';
import Svg, {Path} from 'react-native-svg';
import {haptic} from '@/lib/haptics';
import {clockLabel, dayKey} from '@/lib/training/planner';
import type {Profile} from '@/lib/training/profile';
import {commit, load, useTraining} from '@/lib/training/store';
import {snapshot, toggleTask, type Snapshot, type State, type Work} from '@/lib/training/training';
import {Bone, Icon, Notice, T, Tap} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';

const glyphs = {
  check: 'm5 12 5 5 9-10', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', edit: 'm4 16 12-12q2-2 4 0t0 4L8 20l-5 1ZM14 6l4 4',
  bell: 'M5 10a7 7 0 0 1 14 0q0 5 2 7H3q2-2 2-7Zm5 10q2 2 4 0', book: 'M6 3h13v18H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Zm-3 15a3 3 0 0 1 3-3h13M8 8h6',
  lock: 'M6 11h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2Zm2 0V8a4 4 0 0 1 8 0v3',
  target: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm0 4a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z',
} as const;
export const Glyph = ({name, size = 22, tint = color.ivory, weight = 1.8}: {name: keyof typeof glyphs; size?: number; tint?: string; weight?: number}) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d={glyphs[name]} stroke={tint} strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const go = (path: string) => router.push(path as Href);
export const leave = () => router.canGoBack() ? router.back() : router.replace('/training' as Href);

export type Ready = {state: State; profile: Profile; data: Snapshot};
/** Training screens can be opened by a link, so each one handles loading, failure and a missing profile. */
export function Gate({of: Screen, empty}: {of: ComponentType<Ready>; empty?: ReactNode}) {
  const {status, state, profile} = useTraining();
  if (status === 'loading' && !state) return <View style={{padding: edge, gap: 14}}><Bone height={90} /><Bone height={180} /><Bone height={120} /></View>;
  if (status === 'failed') return <Notice title="Couldn’t load training" text="Your saved progress is untouched." action="Try again" onPress={() => void load()} />;
  if (!state || !profile) return empty ?? <Notice title="Set up your training" text="Answer three quick questions to get a daily plan." action="Get started" onPress={() => router.replace('/training' as Href)} />;
  return <Screen state={state} profile={profile} data={snapshot(state)} />;
}

/** Runs a change and keeps its error for the screen. */
export function useSave() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const run = (work: () => Promise<unknown>, done?: () => void) => {
    setError('');
    setBusy(true);
    work().then(() => {
      setBusy(false);
      done?.();
    }, (e: Error) => {
      haptic.error();
      setBusy(false);
      setError(e.message);
    });
  };
  return {error, busy, run};
}

const reached = (s: State) => {
  const {weekCount, settings} = snapshot(s);
  return weekCount >= settings.days;
};
export async function completeTask(id: string) {
  let met = false, done = false;
  await commit(s => {
    const before = reached(s);
    toggleTask(s, id);
    done = snapshot(s).tasks.some(t => t.id === id && t.done);
    met = !before && reached(s);
    if (met) haptic.success();
    else if (done) haptic.tap();
    else haptic.select();
  });
}

export const Panel = ({children, style}: {children: ReactNode; style?: StyleProp<ViewStyle>}) =>
  <View style={[{borderRadius: 16, borderCurve: 'continuous', borderWidth: 1, borderColor: color.line, padding: 16, gap: 12}, style]}>{children}</View>;

export const Heading = ({title, action, onPress, children}: {title: string; action?: string; onPress?: () => void; children?: ReactNode}) => (
  <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12}}>
    <T v="title" accessibilityRole="header" style={{flexShrink: 1}}>{title}</T>
    {action && <Tap hitSlop={8} accessibilityLabel={action} onPress={onPress} style={{flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44}}>
      {children}<T tint={color.yellow} style={{fontFamily: font.bold}}>{action}</T></Tap>}
  </View>
);

export function Meter({value, max, label}: {value: number; max: number; label: string}) {
  const part = max ? Math.min(1, value / max) : 0;
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{min: 0, max, now: Math.min(value, max)}}
      style={{height: 10, borderRadius: 5, backgroundColor: color.raised, overflow: 'hidden'}}>
      <View style={{height: 10, borderRadius: 5, width: `${part * 100}%`, backgroundColor: color.yellow}} />
    </View>
  );
}

export const Box = ({on}: {on: boolean}) => (
  <View style={{width: 24, height: 24, borderRadius: 6, borderWidth: on ? 0 : 1.5, borderColor: color.dim, backgroundColor: on ? color.yellow : 'transparent', alignItems: 'center', justifyContent: 'center'}}>
    {on && <Glyph name="check" size={18} tint={color.ink} weight={2.6} />}
  </View>
);
export function Check({title, on, onPress, right, detail, last}: {title: string; on: boolean; onPress: () => void; right?: string; detail?: string; last?: boolean}) {
  return (
    <Tap accessibilityRole="checkbox" accessibilityLabel={[title, right].filter(Boolean).join(', ')} aria-checked={on} onPress={onPress}
      style={{flexDirection: 'row', alignItems: detail ? 'flex-start' : 'center', gap: 12, minHeight: 52, paddingVertical: 13, borderBottomWidth: last ? 0 : 1, borderColor: color.line}}>
      <Box on={on} />
      <View style={{flex: 1, gap: 2}}>
        <T v="strong" tint={on ? color.muted : color.ivory} style={on && {textDecorationLine: 'line-through'}}>{title}</T>
        {detail && <T v="small">{detail}</T>}
      </View>
      {right && <T tint={color.muted} style={{fontSize: 15}}>{right}</T>}
    </Tap>
  );
}

export const LinkRow = ({icon, title, detail, onPress, last}: {icon: ReactNode; title: string; detail?: string; onPress: () => void; last?: boolean}) => (
  <Tap accessibilityLabel={[title, detail].filter(Boolean).join(', ')} onPress={onPress} style={{flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingVertical: 8, borderBottomWidth: last ? 0 : 1, borderColor: color.line}}>
    {icon}
    <View style={{flex: 1}}><T style={{fontFamily: font.semi}}>{title}</T>{detail && <T v="small">{detail}</T>}</View>
    <Icon name="right" size={18} tint={color.muted} />
  </Tap>
);

export const Toggle = ({label, on, onChange, disabled}: {label: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean}) => (
  <View style={{flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 48}}>
    <T style={{flex: 1}}>{label}</T>
    <Switch accessibilityLabel={label} value={on} disabled={disabled} onValueChange={v => {haptic.select(); onChange(v);}}
      trackColor={{true: color.yellow, false: color.raised}} thumbColor={color.ivory} ios_backgroundColor={color.raised} />
  </View>
);

/** Minus and plus around a value. Hold either one to move quickly. */
export function Stepper({label, value, onStep}: {label: string; value: string; onStep: (way: 1 | -1) => void}) {
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const stop = () => clearInterval(timer.current);
  useEffect(() => () => clearInterval(timer.current), []);
  const step = (way: 1 | -1) => {
    haptic.select();
    onStep(way);
  };
  const side = (way: 1 | -1) => (
    <Tap accessibilityLabel={(way > 0 ? 'More: ' : 'Less: ') + label} onPress={() => step(way)} onPressOut={stop}
      onLongPress={() => {stop(); timer.current = setInterval(() => step(way), 90);}}
      style={{width: 52, height: 50, alignItems: 'center', justifyContent: 'center'}}><Glyph name={way > 0 ? 'plus' : 'minus'} /></Tap>
  );
  return (
    <View style={{gap: 6}}>
      <T v="small" style={{fontFamily: font.semi}}>{label}</T>
      <View style={{flexDirection: 'row', alignItems: 'center', borderRadius: 12, borderCurve: 'continuous', borderWidth: 1, borderColor: '#5c5b58', backgroundColor: color.surface}}>
        {side(-1)}<T v="strong" accessibilityLiveRegion="polite" style={{flex: 1, textAlign: 'center'}}>{value}</T>{side(1)}
      </View>
    </View>
  );
}
/** Moves to the next multiple of `by`, so odd values settle onto the grid. */
export const nudge = (n: number, way: number, by: number) => way > 0 ? (Math.floor(n / by) + 1) * by : (Math.ceil(n / by) - 1) * by;
export function TimeField({label, value, onChange}: {label: string; value: string; onChange: (update: (time: string) => string) => void}) {
  return <Stepper label={label} value={clockLabel(value)} onStep={way => onChange(time => {
    const [h, m] = time.split(':').map(Number);
    const t = (nudge(h * 60 + m, way, 5) + 1440) % 1440;
    return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  })} />;
}

export const showDate = (key: string) => new Date(key + 'T12:00:00').toLocaleDateString('en-IN', {weekday: 'short', day: 'numeric', month: 'short'});
export const dueText = (item: Pick<Work, 'due' | 'minutes' | 'coach'> & {done?: boolean}) =>
  `@${item.coach} · ${item.minutes} min · ${!item.done && item.due < dayKey() ? 'Overdue' : 'Due'} ${showDate(item.due)}`;
