import {Image} from 'expo-image';
import {forwardRef, useState, type ComponentRef, type ReactNode} from 'react';
import {
  ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View,
  type PressableProps, type StyleProp, type TextInputProps, type TextProps, type ViewStyle,
} from 'react-native';
import Svg, {Path} from 'react-native-svg';
import type {Mascot} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {color, font} from './theme';

const paths = {
  game: 'M7 7h10a5 5 0 0 1 4.8 5.6l-.6 4.2a2.4 2.4 0 0 1-4.2 1.2L15 15.5H9L7 18a2.4 2.4 0 0 1-4.2-1.2l-.6-4.2A5 5 0 0 1 7 7Zm1 3v3m-1.5-1.5h3m5.5-.5h.01m2 1.5h.01',
  right: 'm9 6 6 6-6 6', out: 'M6 18 18 6M8 6h10v10', arrow: 'M4 12h16m-6-6 6 6-6 6', up: 'M12 20V4m-6 6 6-6 6 6',
  chat: 'M4 5h16v11H9l-5 4Z', close: 'M6 6l12 12M6 18 18 6', more: 'M5 12h.01M12 12h.01M19 12h.01',
  star: 'm12 3 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.700l-5.400 3 1.100-6.100L3.200 9.400l6.100-.8Z',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4v5l3 2',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm9.5 16.5L16 16',
} as const;
export function Icon({name, size = 22, tint = color.ivory, weight = 1.8}: {name: keyof typeof paths; size?: number; tint?: string; weight?: number}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d={paths[name]} stroke={tint} strokeWidth={name === 'more' ? 3 : weight} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}
export function Verified({size = 18}: {size?: number}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityLabel="Verified">
      <Path fill={color.ivory} d="m12 1.5 2.900 2.100h3.600l1.100 3.400 2.900 2.100-1.100 3.400 1.100 3.400-2.900 2.100-1.100 3.400h-3.600L12 23.500l-2.900-2.100H5.500L4.400 18l-2.900-2.100 1.100-3.400-1.100-3.400L4.400 7l1.100-3.400h3.600Z" />
      <Path d="m8 12.600 2.800 2.700 5.200-5.400" stroke={color.ink} strokeWidth={2.400} fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}
export function AMark({width, height}: {width: number; height: number}) {
  return (
    <Svg width={width} height={height} viewBox="0 0 452 388" preserveAspectRatio="none">
      <Path d="M184 0h88l180 388H336L156 284 108 388H0ZM228 124l64 156H156Z" fill="#17181a" fillRule="evenodd" stroke="rgba(255,255,255,0.1)" />
    </Svg>
  );
}

const art: Record<Mascot, number> = {
  yellow: require('@assets/images/aegi-yellow.webp'), orange: require('@assets/images/aegi-orange.webp'),
  red: require('@assets/images/aegi-red.webp'), play: require('@assets/images/aegi-play.webp'),
};
export const Aegi = ({who, size}: {who: Mascot; size: number}) =>
  <Image source={art[who]} style={{width: size, height: size}} contentFit="contain" accessible={false} />;
export const Avatar = ({who, size = 56}: {who: Mascot; size?: number}) => (
  <View style={{width: size, height: size, borderRadius: size > 44 ? 12 : size / 2, backgroundColor: color.raised, alignItems: 'center', justifyContent: 'center'}}>
    <Aegi who={who} size={size * 0.86} />
  </View>
);
// The logo file is a square with wide margins, so show only its middle band.
export const Logo = ({width = 96}: {width?: number}) => (
  <View style={{width, height: width / 3.15, overflow: 'hidden'}} accessibilityLabel="Aegis" accessibilityRole="image">
    <Image source={require('@assets/images/logo.webp')} contentFit="contain"
      style={{position: 'absolute', width: width * 1.17, height: width * 1.17, left: -width * 0.082, top: -width * 0.387}} />
  </View>
);

const sizes = {
  body: {fontFamily: font.body, fontSize: 16, lineHeight: 22}, small: {fontFamily: font.body, fontSize: 14, lineHeight: 19},
  strong: {fontFamily: font.bold, fontSize: 17, lineHeight: 22}, title: {fontFamily: font.bold, fontSize: 22, lineHeight: 28},
  display: {fontFamily: font.display, fontSize: 34, lineHeight: 38, textTransform: 'uppercase'},
  slant: {fontFamily: font.displayItalic, fontSize: 36, lineHeight: 40, textTransform: 'uppercase', paddingRight: 4},
} as const;
export function T({v = 'body', tint, style, ...rest}: TextProps & {v?: keyof typeof sizes; tint?: string}) {
  return <Text maxFontSizeMultiplier={1.4} {...rest} style={[sizes[v], {color: tint ?? (v === 'small' ? color.muted : color.ivory)}, style]} />;
}

/** Everything tappable answers on touch down, before any work starts. */
export function Tap({style, children, ...rest}: Omit<PressableProps, 'style'> & {style?: StyleProp<ViewStyle>}) {
  return (
    <Pressable accessibilityRole="button" {...rest}
      style={({pressed}) => [style, rest.disabled && {opacity: 0.45}, pressed && {opacity: 0.6, transform: [{scale: 0.985}]}]}>
      {children}
    </Pressable>
  );
}
export function Button({title, busy, outline, icon, onPress, disabled, style}: {
  title: string; busy?: boolean; outline?: boolean; icon?: keyof typeof paths; onPress: () => void; disabled?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const ink = outline ? color.ivory : color.ink;
  return (
    <Tap accessibilityLabel={title} accessibilityState={{busy, disabled}} disabled={disabled || busy}
      onPress={() => {haptic.tap(); onPress();}} style={[s.button, outline && s.outline, style]}>
      {busy ? <ActivityIndicator color={ink} /> : <>
        <Text maxFontSizeMultiplier={1.3} numberOfLines={1} style={{fontFamily: font.bold, fontSize: 17, color: ink}}>{title}</Text>
        {icon && <Icon name={icon} tint={ink} weight={2.2} />}
      </>}
    </Tap>
  );
}
export const Field = forwardRef<ComponentRef<typeof TextInput>, TextInputProps & {label: string}>(function Field({label, style, secureTextEntry, ...rest}, ref) {
  const [focus, setFocus] = useState(false);
  const [shown, setShown] = useState(false);
  return (
    <View style={{gap: 6}}>
      <T v="small" style={{fontFamily: font.semi}}>{label}</T>
      <View style={[s.field, focus && {borderColor: color.yellow}]}>
        <TextInput ref={ref} accessibilityLabel={label} placeholderTextColor={color.dim} keyboardAppearance="dark" selectionColor={color.yellow}
          maxFontSizeMultiplier={1.3} secureTextEntry={secureTextEntry && !shown} {...rest}
          onFocus={e => {setFocus(true); rest.onFocus?.(e);}} onBlur={e => {setFocus(false); rest.onBlur?.(e);}} style={[s.input, style]} />
        {secureTextEntry && <Tap hitSlop={12} accessibilityLabel={(shown ? 'Hide ' : 'Show ') + label.toLowerCase()} onPress={() => setShown(!shown)}>
          <T v="small" tint={color.yellow} style={{fontFamily: font.semi}}>{shown ? 'Hide' : 'Show'}</T></Tap>}
      </View>
    </View>
  );
});
export function Choice({on, label, onPress}: {on: boolean; label: string; onPress: () => void}) {
  return (
    <Tap accessibilityState={{selected: on}} onPress={() => {haptic.select(); onPress();}}
      style={[s.chip, on && {borderColor: color.yellow}]}>
      <Text maxFontSizeMultiplier={1.3} style={{fontFamily: font.semi, fontSize: 15, color: on ? color.yellow : color.ivory}}>{label}</Text>
    </Tap>
  );
}
export const Line = ({gap = 0}: {gap?: number}) => <View style={{height: StyleSheet.hairlineWidth, backgroundColor: color.line, marginVertical: gap}} />;
export const Problem = ({text}: {text?: string}) => text ? <T v="small" tint={color.error} accessibilityRole="alert" accessibilityLiveRegion="polite">{text}</T> : null;
export const Bone = ({height, style}: {height: number; style?: StyleProp<ViewStyle>}) =>
  <View accessibilityLabel="Loading" style={[{height, borderRadius: 12, backgroundColor: color.surface}, style]} />;

/** One empty, failed or signed-out state, always with a way forward. */
export function Notice({title, text, action, onPress, children}: {title: string; text?: string; action?: string; onPress?: () => void; children?: ReactNode}) {
  return (
    <View style={{alignItems: 'center', gap: 10, paddingVertical: 48, paddingHorizontal: 24}}>
      <Aegi who="yellow" size={110} />
      <T v="title" style={{textAlign: 'center'}}>{title}</T>
      {text && <T tint={color.muted} style={{textAlign: 'center'}}>{text}</T>}
      {action && onPress && <Button title={action} onPress={onPress} style={{marginTop: 8, paddingHorizontal: 28}} />}
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  button: {minHeight: 52, borderRadius: 12, borderCurve: 'continuous', backgroundColor: color.ivory, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 18},
  outline: {backgroundColor: 'transparent', borderWidth: 1.5, borderColor: color.ivory},
  field: {minHeight: 52, borderRadius: 12, borderCurve: 'continuous', borderWidth: 1, borderColor: '#5c5b58', backgroundColor: color.surface, flexDirection: 'row', alignItems: 'center', paddingRight: 14},
  input: {flex: 1, minWidth: 0, paddingHorizontal: 14, paddingVertical: 12, color: color.ivory, fontFamily: font.body, fontSize: 17},
  chip: {minHeight: 44, borderRadius: 10, borderCurve: 'continuous', borderWidth: 1.5, borderColor: 'transparent', backgroundColor: color.surface, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center'},
});
