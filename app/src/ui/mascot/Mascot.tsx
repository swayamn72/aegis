import {Image} from 'expo-image';
import {useEffect, useRef} from 'react';
import {View} from 'react-native';
import Animated, {Easing, cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withSequence, withSpring, withTiming} from 'react-native-reanimated';
import {cast, type Character} from './characters';

export type Mood = 'idle' | 'wave' | 'cheer' | 'think' | 'oops';

const ease = Easing.inOut(Easing.quad);
const settle = {damping: 9, stiffness: 190, mass: 0.7};

/**
 * One Aegi. It floats while idle and acts out `mood` each time `beat` changes.
 * A new `who` pops in. Nothing moves when `still` is set or the phone asks for less motion.
 */
export function Mascot({who, size, mood = 'idle', beat = 0, still = false}: {who: Character; size: number; mood?: Mood; beat?: number; still?: boolean}) {
  const calm = useReducedMotion() || still;
  const float = useSharedValue(0), jump = useSharedValue(0), turn = useSharedValue(0), stretch = useSharedValue(0), pop = useSharedValue(1);
  const shown = useRef(who);

  useEffect(() => {
    if (calm) return;
    float.set(withRepeat(withTiming(1, {duration: 2200, easing: ease}), -1, true));
    return () => cancelAnimation(float);
  }, [calm, float]);

  useEffect(() => {
    if (shown.current === who) return;
    shown.current = who;
    if (!calm) pop.set(withSequence(withTiming(0.8, {duration: 0}), withSpring(1, settle)));
  }, [who, calm, pop]);

  useEffect(() => {
    if (calm) return;
    const swing = (...angles: number[]) => turn.set(withSequence(...angles.map(a => withTiming(a, {duration: 130, easing: ease})), withSpring(0, settle)));
    if (mood === 'wave') swing(-7, 7, -6, 5);
    if (mood === 'think') swing(6, 6, 6);
    if (mood === 'oops') {
      swing(-5, 4, -3);
      stretch.set(withSequence(withTiming(-0.09, {duration: 160, easing: ease}), withSpring(0, settle)));
    }
    if (mood === 'cheer') {
      stretch.set(withSequence(withTiming(-0.13, {duration: 90}), withTiming(0.1, {duration: 140}), withTiming(-0.08, {duration: 190}), withSpring(0, settle)));
      jump.set(withSequence(withTiming(0, {duration: 90}), withTiming(1, {duration: 190, easing: Easing.out(Easing.quad)}), withTiming(0, {duration: 170, easing: Easing.in(Easing.quad)})));
      swing(0, -6, 6);
    }
  }, [beat, mood, calm, jump, stretch, turn]);

  const move = useAnimatedStyle(() => ({
    transform: [
      {translateY: size * (0.015 - 0.035 * float.get() - 0.13 * jump.get())},
      {rotate: turn.get() + (float.get() - 0.5) * 1.6 + 'deg'},
      {scaleX: pop.get() * (1 - stretch.get())},
      {scaleY: pop.get() * (1 + stretch.get())},
    ],
  }));
  const {art, fit} = cast[who];
  return (
    <View style={{width: size, height: size, alignItems: 'center', justifyContent: 'center'}} pointerEvents="none">
      <Animated.View style={[{transformOrigin: '50% 92%'}, calm ? null : move]}>
        <Image source={art} contentFit="contain" accessible={false} style={{width: size * fit, height: size * fit}} />
      </Animated.View>
    </View>
  );
}
