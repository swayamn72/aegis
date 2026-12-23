import {View, useWindowDimensions} from 'react-native';
import {GestureDetector, usePanGesture} from 'react-native-gesture-handler';
import Animated, {interpolate, useAnimatedStyle, useSharedValue, withSpring, withTiming, type SharedValue} from 'react-native-reanimated';
import {scheduleOnRN} from 'react-native-worklets';
import {mascotFor} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {openPlayer, roleRank, sharedTimes, title, type Match} from '@/lib/teammates';
import {AMark, Aegi, Button, Icon, T, Tap} from '@/ui/kit';
import {color, font} from '@/ui/theme';
import {Tag} from './parts';

const REACH = 110;
const box = {backgroundColor: color.surface, borderRadius: 24, borderCurve: 'continuous', borderWidth: 1, borderColor: color.line, overflow: 'hidden'} as const;

function Face({p, onOpen}: {p: Match; onOpen?: () => void}) {
  const shared = sharedTimes(p);
  const tags = ['Role match', 'Similar rank', title(p.vibe), 'Voice', 'Same language', 'Same server region'].filter(t => p.reasons.includes(t));
  return (
    <Tap onPress={onOpen} accessibilityLabel={`${p.tag}, ${roleRank(p)}, ${p.score}% match. View profile`} style={{padding: 18, gap: 12}}>
      <View style={{height: 170, alignItems: 'center', justifyContent: 'flex-end'}}>
        <View style={{position: 'absolute', top: 0}}><AMark width={200} height={166} /></View>
        <Aegi who={mascotFor(p.tag)} size={158} />
      </View>
      <View style={{flexDirection: 'row', alignItems: 'flex-end', gap: 12}}>
        <View style={{flex: 1, minWidth: 0}}>
          <T v="slant" numberOfLines={1} adjustsFontSizeToFit>@{p.tag}</T><T tint={color.muted}>{roleRank(p)}</T>
        </View>
        <View style={{alignItems: 'flex-end'}}><T v="slant" tint={color.yellow}>{p.score}%</T><T v="small">match</T></View>
      </View>
      <View style={{flexDirection: 'row', alignItems: 'center', gap: 8}}>
        <Icon name="clock" size={18} tint={color.muted} /><T v="small" tint={color.ivory}>{shared ? 'You both play ' + shared.toLowerCase() : 'No shared play times'}</T>
      </View>
      <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8, minHeight: 66, alignContent: 'flex-start'}}>{(tags.length ? tags : ['Same game']).map(t => <Tag key={t} text={t} />)}</View>
    </Tap>
  );
}

function Stamp({x, side, text}: {x: SharedValue<number>; side: 1 | -1; text: string}) {
  const style = useAnimatedStyle(() => ({opacity: interpolate(x.get() * side, [20, REACH], [0, 1], 'clamp')}));
  return (
    <Animated.View pointerEvents="none" style={[{position: 'absolute', top: 22, [side > 0 ? 'left' : 'right']: 20, borderWidth: 2, borderRadius: 10,
      borderColor: side > 0 ? color.yellow : color.ivory, paddingHorizontal: 12, paddingVertical: 4, backgroundColor: color.ink, transform: [{rotate: side > 0 ? '-8deg' : '8deg'}]}, style]}>
      <T tint={side > 0 ? color.yellow : color.ivory} style={{fontFamily: font.bold}}>{text}</T>
    </Animated.View>
  );
}

type Props = {next?: Match; canConnect: boolean; onSkip: (tag: string) => void; onConnect: (p: Match) => void};
/** Remounted for each player, so the next card always starts in the middle. */
function Top({p, next, canConnect, onSkip, onConnect}: Props & {p: Match}) {
  const {width} = useWindowDimensions();
  const x = useSharedValue(0);
  const skip = () => {
    x.set(withTiming(-width * 1.3, {duration: 200}, done => {
      'worklet';
      if (done) scheduleOnRN(onSkip, p.tag);
    }));
  };
  // The end of a swipe is not a tap.
  const open = () => {if (Math.abs(x.get()) < 6) openPlayer(p.tag);};
  const connect = () => {if (canConnect) onConnect(p); else haptic.error();};
  const pan = usePanGesture({
    activeOffsetX: [-14, 14], failOffsetY: [-12, 12],
    onUpdate: e => {
      'worklet';
      const was = Math.abs(x.get()) > REACH;
      x.set(e.translationX);
      if (!was && Math.abs(e.translationX) > REACH) scheduleOnRN(haptic.select);
    },
    onDeactivate: e => {
      'worklet';
      const to = e.translationX + e.velocityX * 0.12;
      if (!e.canceled && to < -REACH) return scheduleOnRN(skip);
      if (!e.canceled && to > REACH) scheduleOnRN(connect);
      x.set(withSpring(0, {damping: 18, stiffness: 180}));
    },
  });
  const front = useAnimatedStyle(() => ({transform: [{translateX: x.get()}, {rotate: interpolate(x.get(), [-width, width], [-14, 14], 'clamp') + 'deg'}]}));
  const back = useAnimatedStyle(() => ({transform: [{scale: interpolate(Math.abs(x.get()), [0, width], [0.95, 1], 'clamp')}], opacity: interpolate(Math.abs(x.get()), [0, REACH], [0.4, 1], 'clamp')}));
  return (
    <View style={{gap: 14}}>
      <View>
        {next && <Animated.View key={next.tag} pointerEvents="none" aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[box, {position: 'absolute', top: 0, bottom: 0, left: 0, right: 0}, back]}><Face p={next} /></Animated.View>}
        <GestureDetector gesture={pan}>
          <Animated.View style={[box, front]}><Face p={p} onOpen={open} /><Stamp x={x} side={1} text="Connect" /><Stamp x={x} side={-1} text="Skip" /></Animated.View>
        </GestureDetector>
      </View>
      <View style={{flexDirection: 'row', gap: 10}}>
        <Button outline title="Skip" onPress={skip} style={{flex: 1}} />
        <Button title="Connect" disabled={!canConnect} onPress={connect} style={{flex: 1.6, backgroundColor: color.yellow}} />
      </View>
    </View>
  );
}
export const Deck = ({people, ...rest}: {people: Match[]} & Omit<Props, 'next'>) =>
  people.length ? <Top key={people[0].tag} p={people[0]} next={people[1]} {...rest} /> : null;
