import {useEffect, type ReactNode} from 'react';
import {View, useWindowDimensions, type StyleProp, type ViewStyle} from 'react-native';
import Animated, {Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withSpring, withTiming, type SharedValue} from 'react-native-reanimated';
import Svg, {Path} from 'react-native-svg';
import {color} from '@/ui/theme';

/** Slides in from the side the player is heading to. Input works from the first frame. */
export function Enter({from = 24, delay = 0, children, style}: {from?: number; delay?: number; children: ReactNode; style?: StyleProp<ViewStyle>}) {
  const calm = useReducedMotion();
  const at = useSharedValue(calm ? 1 : 0);
  useEffect(() => {at.set(calm ? 1 : withDelay(delay, withTiming(1, {duration: 300, easing: Easing.out(Easing.cubic)})));}, [at, calm, delay]);
  const move = useAnimatedStyle(() => ({opacity: at.get(), transform: [{translateX: (1 - at.get()) * from}]}));
  return <Animated.View style={[style, move]}>{children}</Animated.View>;
}

/** A small spring each time `beat` changes. */
export function Pop({beat, from = 0.9, origin = 'center', children, style}: {beat: unknown; from?: number; origin?: string; children: ReactNode; style?: StyleProp<ViewStyle>}) {
  const calm = useReducedMotion();
  const at = useSharedValue(1);
  useEffect(() => {if (!calm) at.set(withSequence(withTiming(from, {duration: 0}), withSpring(1, {damping: 12, stiffness: 260, mass: 0.6})));}, [beat, at, calm, from]);
  const move = useAnimatedStyle(() => ({transform: [{scale: at.get()}]}));
  return <Animated.View style={[{transformOrigin: origin}, style, move]}>{children}</Animated.View>;
}

const glint = 'M24 0C26 18 30 23 48 27 30 30 26 34 24 54 21 34 18 30 0 27 18 23 21 18 24 0Z';
export const Glint = ({size, tint = color.yellow}: {size: number; tint?: string}) =>
  <Svg width={size} height={size * 1.13} viewBox="0 0 48 54"><Path d={glint} fill={tint} /></Svg>;

export function Twinkle({size, tint, delay = 0, style}: {size: number; tint?: string; delay?: number; style: ViewStyle}) {
  const calm = useReducedMotion();
  const at = useSharedValue(1);
  useEffect(() => {
    if (!calm) at.set(withDelay(delay, withRepeat(withTiming(0.45, {duration: 1100, easing: Easing.inOut(Easing.quad)}), -1, true)));
  }, [at, calm, delay]);
  const move = useAnimatedStyle(() => ({opacity: at.get(), transform: [{scale: 0.6 + at.get() * 0.4}]}));
  return <Animated.View style={[{position: 'absolute'}, style, move]}><Glint size={size} tint={tint} /></Animated.View>;
}

function Spark({at, angle, reach, size, tint}: {at: SharedValue<number>; angle: number; reach: number; size: number; tint: string}) {
  const move = useAnimatedStyle(() => {
    const t = at.get(), far = reach * (0.45 + 0.55 * t);
    return {
      opacity: t <= 0 || t >= 1 ? 0 : Math.min(1, (1 - t) * 2.4),
      transform: [{translateX: Math.cos(angle) * far}, {translateY: Math.sin(angle) * far}, {scale: 0.4 + Math.sin(t * Math.PI) * 0.8}, {rotate: t * 90 + 'deg'}],
    };
  });
  return <Animated.View style={[{position: 'absolute'}, move]}><Glint size={size} tint={tint} /></Animated.View>;
}
const sparks = Array.from({length: 10}, (_, i) => ({angle: i / 10 * Math.PI * 2 + (i % 2) * 0.2, far: 0.85 + (i % 3) * 0.12, size: 9 + (i * 5) % 9}));
/** Stars fly out from the middle of the parent on every new `beat`. */
export function Sparkles({beat, reach, tint}: {beat: number; reach: number; tint: string}) {
  const calm = useReducedMotion();
  const at = useSharedValue(0);
  useEffect(() => {if (!calm && beat > 0) at.set(withSequence(withTiming(0, {duration: 0}), withTiming(1, {duration: 720, easing: Easing.out(Easing.cubic)})));}, [beat, at, calm]);
  if (calm) return null;
  return (
    <View pointerEvents="none" style={{position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center'}}>
      {sparks.map((s, i) => <Spark key={i} at={at} angle={s.angle} reach={reach * s.far} size={s.size} tint={i % 3 === 0 ? color.ivory : i % 3 === 1 ? color.yellow : tint} />)}
    </View>
  );
}

const paper = ['#ffe01b', '#69edcf', '#f5f1e8', '#ff679d', '#a79aff', '#ffaf62'];
const bits = Array.from({length: 34}, (_, i) => {
  const r = (n: number) => {const v = Math.sin((i + 1) * n) * 9973; return v - Math.floor(v);};
  return {x: r(12.9), drift: (r(78.2) - 0.5) * 170, wait: r(37.7) * 0.28, spin: 240 + r(4.1) * 620, wide: 6 + r(9.3) * 4, tall: 9 + r(5.7) * 6, round: i % 5 === 0};
});
function Bit({at, i, width, height}: {at: SharedValue<number>; i: number; width: number; height: number}) {
  const b = bits[i];
  const move = useAnimatedStyle(() => {
    const t = Math.max(0, (at.get() - b.wait) / (1 - b.wait));
    return {
      opacity: t <= 0 || t >= 1 ? 0 : Math.min(1, (1 - t) * 4),
      transform: [{translateX: Math.sin(t * 5 + i) * 14 + b.drift * t}, {translateY: height * t * (0.55 + 0.45 * t)}, {rotate: b.spin * t + 'deg'}, {rotateX: b.spin * 1.4 * t + 'deg'}],
    };
  });
  return <Animated.View style={[{position: 'absolute', top: -16, left: b.x * width, width: b.round ? 8 : b.wide, height: b.round ? 8 : b.tall, borderRadius: b.round ? 4 : 2, backgroundColor: paper[i % paper.length]}, move]} />;
}
/** Light paper confetti over the whole screen on every new `beat`. */
export function Confetti({beat}: {beat: number}) {
  const {width, height} = useWindowDimensions();
  const calm = useReducedMotion();
  const at = useSharedValue(0);
  useEffect(() => {if (!calm && beat > 0) at.set(withSequence(withTiming(0, {duration: 0}), withTiming(1, {duration: 2100, easing: Easing.linear})));}, [beat, at, calm]);
  if (calm || !beat) return null;
  return (
    <View pointerEvents="none" testID="confetti" style={{position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, overflow: 'hidden'}}>
      {bits.map((_, i) => <Bit key={i} at={at} i={i} width={width} height={height} />)}
    </View>
  );
}
