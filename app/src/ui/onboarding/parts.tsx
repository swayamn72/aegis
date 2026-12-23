import {useEffect, type ReactNode} from 'react';
import {Pressable, View, type StyleProp, type ViewStyle} from 'react-native';
import Animated, {Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming} from 'react-native-reanimated';
import Svg, {Circle, Defs, Ellipse, Path, RadialGradient, Stop} from 'react-native-svg';
import {haptic} from '@/lib/haptics';
import {T, Tap} from '@/ui/kit';
import {Mascot, type Mood} from '@/ui/mascot/Mascot';
import {cast, type Character} from '@/ui/mascot/characters';
import {color, font} from '@/ui/theme';
import type {gameLook} from './content';
import {Pop, Sparkles, Twinkle} from './motion';

export const tones = {
  plain: {face: '#17181c', edge: '#35363b', under: '#28292d', mark: '#64656b'},
  on: {face: '#282511', edge: color.yellow, under: '#a28c0c', mark: color.yellow},
  right: {face: '#172b24', edge: '#6ff5c2', under: '#2c8662', mark: '#6ff5c2'},
  almost: {face: '#2d2213', edge: '#ffb35c', under: '#8f5f22', mark: '#ffb35c'},
};
export type Tone = keyof typeof tones;

const glyphs = {
  arrow: 'M3 12h17m-7-7 7 7-7 7', back: 'M21 12H4m7-7-7 7 7 7', check: 'm5 12 4.600 4.600L19 7', again: 'M3 4v6h6M3.500 10A9 9 0 1 1 5 18',
  loud: 'M3 9h4l5-5v16l-5-5H3ZM16 8q4 4 0 8m3-11q7 7 0 14', mute: 'M3 9h4l5-5v16l-5-5H3ZM16 10l5 5m0-5-5 5',
};
export const Glyph = ({name, size = 22, tint = color.ivory, weight = 2.4}: {name: keyof typeof glyphs; size?: number; tint?: string; weight?: number}) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d={glyphs[name]} stroke={tint} strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);
export const GameArt = ({look, size}: {look: ReturnType<typeof gameLook>; size: number}) => (
  <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
    <Path d={look.fill} fill={look.tint} fillOpacity={0.2} stroke={look.tint} strokeWidth={2.3} strokeLinecap="round" strokeLinejoin="round" />
    {look.stroke && <Path d={look.stroke} stroke={look.tint} strokeWidth={2.3} strokeLinecap="round" strokeLinejoin="round" />}
  </Svg>
);

/** A solid key: it sits on its own coloured edge and sinks into it on touch down. */
function Key({depth, under, style, children, disabled, ...rest}: {
  depth: number; under: string; style: ViewStyle; children: ReactNode; disabled?: boolean; onPress: () => void;
  accessibilityLabel: string; accessibilityHint?: string; accessibilityRole?: 'radio' | 'button'; accessibilityState?: {checked?: boolean; disabled?: boolean};
}) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} {...rest} aria-checked={rest.accessibilityState?.checked}
      style={({pressed}) => [{borderCurve: 'continuous', marginBottom: depth}, style,
        {boxShadow: `0 ${pressed ? 0 : depth}px 0 ${under}`}, pressed && {transform: [{translateY: depth}]}]}>
      {children}
    </Pressable>
  );
}
export function Go({title, onPress, disabled, tone = 'yellow', icon = 'arrow', small}: {
  title: string; onPress: () => void; disabled?: boolean; tone?: 'yellow' | 'right' | 'almost'; icon?: 'arrow' | 'again'; small?: boolean;
}) {
  const [face, under] = disabled ? ['#333439', '#202126'] : tone === 'right' ? ['#6ff5c2', '#30ac7e'] : tone === 'almost' ? ['#ffb35c', '#a86c25'] : [color.yellow, '#b29800'];
  const ink = disabled ? '#a5a6a9' : color.ink;
  return (
    <Key depth={5} under={under} disabled={disabled} accessibilityLabel={title} accessibilityState={{disabled}} onPress={() => {haptic.tap(); onPress();}}
      style={{flex: 1, minHeight: small ? 50 : 56, borderRadius: 16, backgroundColor: face, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 12}}>
      <T maxFontSizeMultiplier={1.25} numberOfLines={1} tint={ink} style={{fontFamily: font.bold, fontSize: small ? 16.5 : 18, lineHeight: 24}}>{title}</T>
      <Glyph name={icon} tint={ink} weight={2.7} />
    </Key>
  );
}
export const Back = ({onPress, small}: {onPress: () => void; small?: boolean}) => (
  <Key depth={5} under={tones.plain.under} accessibilityLabel="Go back" onPress={() => {haptic.tap(); onPress();}}
    style={{width: 56, minHeight: small ? 50 : 56, borderRadius: 16, borderWidth: 2, borderColor: tones.plain.edge, backgroundColor: tones.plain.face, alignItems: 'center', justifyContent: 'center'}}>
    <Glyph name="back" weight={2.6} />
  </Key>
);
export const Quiet = ({title, onPress, tint = color.ivory}: {title: string; onPress: () => void; tint?: string}) => (
  <Tap onPress={() => {haptic.tap(); onPress();}} hitSlop={6} style={{minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 8}}>
    <T maxFontSizeMultiplier={1.25} tint={tint} style={{fontFamily: font.semi}}>{title}</T>
  </Tap>
);

function Tick({tone, size, style}: {tone: Tone; size: number; style?: ViewStyle}) {
  const {mark} = tones[tone], filled = tone !== 'plain';
  return (
    <Pop beat={tone} from={filled ? 0.6 : 1} style={style}>
      <View style={{width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: mark, backgroundColor: filled ? mark : 'transparent', alignItems: 'center', justifyContent: 'center'}}>
        {filled && <Glyph name={tone === 'almost' ? 'again' : 'check'} size={size * 0.68} tint={color.ink} weight={3.6} />}
      </View>
    </Pop>
  );
}
/** One answer in a radio group. `tile` stacks its content for grids. */
export function Option({tone, label, hint, tile, dense, compact, disabled, onPress, children, style}: {
  tone: Tone; label: string; hint?: string; tile?: boolean; dense?: boolean; compact?: boolean; disabled?: boolean; onPress: () => void; children: ReactNode; style?: ViewStyle;
}) {
  const look = tones[tone];
  return (
    <Key depth={4} under={look.under} disabled={disabled} accessibilityRole="radio" accessibilityState={{checked: tone !== 'plain', disabled}} accessibilityLabel={label} accessibilityHint={hint}
      onPress={() => {haptic.select(); onPress();}}
      style={{borderRadius: 17, borderWidth: 2, borderColor: look.edge, backgroundColor: look.face, ...(tile
        ? {alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5, paddingVertical: compact ? 8 : 13, gap: compact ? 4 : 8}
        : {flexDirection: 'row', alignItems: 'center', paddingVertical: compact ? 8 : 11, paddingHorizontal: compact ? 11 : 14, gap: compact ? 10 : 14}), ...style}}>
      {children}
      <Tick tone={tone} size={tile ? 19 : dense ? 17 : 23} style={tile ? {position: 'absolute', top: 7, right: 7} : {marginLeft: 'auto'}} />
    </Key>
  );
}

function Segment({on}: {on: boolean}) {
  const calm = useReducedMotion();
  const at = useSharedValue(on ? 1 : 0);
  useEffect(() => {at.set(calm ? +on : withDelay(on ? 90 : 0, withTiming(+on, {duration: 380, easing: Easing.out(Easing.cubic)})));}, [on, at, calm]);
  const fill = useAnimatedStyle(() => ({width: `${at.get() * 100}%`}));
  return (
    <View style={{flex: 1, height: 9, borderRadius: 5, backgroundColor: '#2e3035', overflow: 'hidden'}}>
      <Animated.View style={[{height: 9, borderRadius: 5, backgroundColor: color.yellow, overflow: 'hidden'}, fill]}>
        <View style={{height: 2.5, borderRadius: 2, marginTop: 2, marginHorizontal: 5, backgroundColor: 'rgba(255,255,255,0.5)'}} />
      </Animated.View>
    </View>
  );
}
export const Meter = ({at, of}: {at: number; of: number}) => (
  <View accessible accessibilityRole="progressbar" accessibilityLabel={`Step ${at} of ${of}`} accessibilityValue={{min: 0, max: of, now: at}} style={{flex: 1, flexDirection: 'row', gap: 6}}>
    {Array.from({length: of}, (_, i) => <Segment key={i} on={i < at} />)}
  </View>
);

export function Bubble({title, text, tail, large, style}: {title: string; text: string; tail: 'left' | 'down'; large?: boolean; style?: StyleProp<ViewStyle>}) {
  const down = tail === 'down';
  return (
    <Pop beat={title + text} from={0.92} origin={down ? '50% 100%' : '0% 55%'} style={style}>
      <View accessible accessibilityLiveRegion="polite" accessibilityLabel={`${title} ${text}`}
        style={{backgroundColor: color.ivory, borderRadius: large ? 24 : 19, borderCurve: 'continuous', paddingVertical: large ? 17 : 13, paddingHorizontal: large ? 26 : 16, gap: 3, boxShadow: '0 4px 0 #cfcabd'}}>
        <T maxFontSizeMultiplier={1.25} tint={color.ink} style={{fontFamily: font.bold, fontSize: large ? 23 : 18.5, lineHeight: large ? 28 : 23, letterSpacing: -0.5, textAlign: down ? 'center' : 'left'}}>{title}</T>
        <T maxFontSizeMultiplier={1.25} tint="#35343b" style={{fontFamily: font.medium, fontSize: large ? 17 : 14.5, lineHeight: large ? 23 : 19, textAlign: down ? 'center' : 'left'}}>{text}</T>
      </View>
      <View style={down ? {position: 'absolute', top: '100%', left: '45%', marginTop: -1} : {position: 'absolute', left: -13, top: '50%', marginTop: -9}}>
        {down
          ? <Svg width={28} height={20} viewBox="0 0 28 20"><Path d="M0 0H28L10 18Q7 20 6 16Z" fill={color.ivory} /></Svg>
          : <Svg width={15} height={19} viewBox="0 0 15 19"><Path d="M15 0V19L1.500 11.500Q0 10 2 9Z" fill={color.ivory} /></Svg>}
      </View>
    </Pop>
  );
}

// Three paths instead of two hundred circles keep the stage cheap to draw.
const dots = [0.05, 0.09, 0.15].map((opacity, band) => ({opacity, d: Array.from({length: 17 * 17}, (_, i) => {
  const x = (i % 17) * 40 - 70, y = Math.floor(i / 17) * 40 - 70, near = 1 - Math.hypot(x - 250, y - 250) / 330;
  return near > 0 && Math.min(2, Math.floor(near * 3.4)) === band ? `M${x} ${y}h.1` : '';
}).join('')}));
/** The little stage every Aegi stands on. All lengths follow `size`. */
export function Scene({who, size, mood, beat}: {who: Character; size: number; mood: Mood; beat: number}) {
  const {glow} = cast[who];
  const k = size / 500;
  return (
    <View style={{width: size, height: size}} accessible accessibilityRole="image" accessibilityLabel={cast[who].name + ', your Aegi'}>
      <Svg style={{position: 'absolute', left: -110 * k, top: -110 * k}} width={720 * k} height={720 * k} viewBox="-110 -110 720 720">
        <Defs>
          <RadialGradient id={'glow-' + who} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={glow} stopOpacity={0.24} /><Stop offset="0.55" stopColor={glow} stopOpacity={0.08} /><Stop offset="1" stopColor={glow} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id={'floor-' + who} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={glow} stopOpacity={0.42} /><Stop offset="1" stopColor={glow} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={250} cy={250} r={355} fill={`url(#glow-${who})`} />
        {dots.map(b => <Path key={b.opacity} d={b.d} stroke={color.ivory} strokeOpacity={b.opacity} strokeWidth={4} strokeLinecap="round" />)}
        <Path d="M204 42h92l186 400H363L154 334l-46 108H0ZM249 168l68 161H182Z" fill={color.ivory} fillOpacity={0.055} fillRule="evenodd" />
        <Path d="M78 222C-70 328 96 398 305 325S566 142 399 153" stroke={color.yellow} strokeOpacity={0.62} strokeWidth={3} strokeDasharray="5 12" strokeLinecap="round" fill="none" />
        <Ellipse cx={250} cy={468} rx={135} ry={19} fill={`url(#floor-${who})`} />
        <Path d="M388 92l9-33m5 45 27-20m-17 36 25-4M70 398l-19 13m31 0-8 19" stroke={color.yellow} strokeWidth={8.500} strokeLinecap="round" fill="none" />
      </Svg>
      <View style={{position: 'absolute', left: 50 * k, top: 30 * k}}><Mascot who={who} size={400 * k} mood={mood} beat={beat} /></View>
      <Twinkle size={36 * k} style={{left: 34 * k, top: 128 * k}} />
      <Twinkle size={15 * k} tint={color.ivory} delay={500} style={{left: 76 * k, top: 118 * k}} />
      <Twinkle size={38 * k} delay={800} style={{left: 414 * k, top: 362 * k}} />
      <Twinkle size={16 * k} tint={color.ivory} delay={300} style={{left: 456 * k, top: 346 * k}} />
      <Sparkles beat={beat} reach={size * 0.55} tint={glow} />
    </View>
  );
}

export const Title = ({lead, accent, size, center}: {lead: string; accent: string; size: number; center?: boolean}) => (
  <T v="slant" accessibilityRole="header" maxFontSizeMultiplier={1.15} style={{fontSize: size, lineHeight: size * 1.06, textAlign: center ? 'center' : 'left', paddingLeft: 2}}>
    {lead} <T v="slant" maxFontSizeMultiplier={1.15} tint={color.yellow} style={{fontSize: size, lineHeight: size * 1.06}}>{accent}</T>
  </T>
);
