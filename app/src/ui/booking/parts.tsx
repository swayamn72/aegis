import {useState, type ComponentProps, type ReactNode} from 'react';
import {View} from 'react-native';
import Svg, {Path} from 'react-native-svg';
import {letters} from '@/lib/booking';
import {haptic} from '@/lib/haptics';
import {Aegi, Field, Icon, T, Tap} from '@/ui/kit';
import {color, font} from '@/ui/theme';

const paths = {
  calendar: 'M4 6h16v14H4ZM4 10.500h16M8 3.500V7m8-3.500V7', clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4v5l3 2',
  lock: 'M5 11h14v9H5Zm3 0V8a4 4 0 0 1 8 0v3', flag: 'M6 21V4h12l-3 4 3 4H6', check: 'm5 12.500 4.500 4.500L19 7',
  link: 'M10 14a4 4 0 0 0 6 .5l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-6-.5l-3 3a4 4 0 0 0 5.700 5.700l1-1',
  chat: 'M4 5h16v11H9l-5 4Z', book: 'M5 4h12a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2ZM9 8.500h6M9 12.500h6',
  share: 'M12 15V3.500M7.500 8 12 3.500 16.500 8M6 11.500v9h12v-9',
} as const;
const star = 'm12 3 2.700 5.600 6.100.8-4.500 4.200 1.100 6.100L12 16.700l-5.400 3 1.100-6.100L3.200 9.400l6.100-.8Z';
export const Glyph = ({name, size = 22, tint = color.ivory}: {name: keyof typeof paths; size?: number; tint?: string}) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d={paths[name]} stroke={tint} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const Heading = ({title, text}: {title: string; text?: string}) => (
  <View style={{gap: 4}}>
    <T v="slant" accessibilityRole="header" style={{fontSize: 26, lineHeight: 30}}>{title}</T>
    {text && <T tint={color.muted}>{text}</T>}
  </View>
);
export const Fact = ({icon, children, tint}: {icon: keyof typeof paths; children: ReactNode; tint?: string}) => (
  <View style={{flexDirection: 'row', gap: 12, alignItems: 'center'}}><Glyph name={icon} tint={tint ?? color.muted} /><T tint={tint} style={{flex: 1}}>{children}</T></View>
);
export const Panel = ({children}: {children: ReactNode}) =>
  <View style={{backgroundColor: color.surface, borderRadius: 16, borderCurve: 'continuous', padding: 16, gap: 12}}>{children}</View>;
export const Hero = ({title, text}: {title: string; text: string}) => (
  <View style={{flexDirection: 'row', alignItems: 'center'}}>
    <View style={{flex: 1, gap: 4}}>
      <T v="slant" accessibilityRole="header" style={{fontSize: 44, lineHeight: 46}}>{title}</T>
      <T tint={color.muted}>{text}</T>
    </View>
    <Aegi who="yellow" size={120} />
  </View>
);
export const LinkRow = ({icon, title, onPress}: {icon: keyof typeof paths; title: string; onPress: () => void}) => (
  <Tap accessibilityLabel={title} onPress={() => {haptic.tap(); onPress();}}
    style={{flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 56, borderBottomWidth: 1, borderColor: color.line}}>
    <Glyph name={icon} /><T style={{flex: 1, fontFamily: font.medium}}>{title}</T><Icon name="right" size={18} tint={color.muted} />
  </Tap>
);
export const TextLink = ({title, onPress, disabled}: {title: string; onPress: () => void; disabled?: boolean}) => (
  <Tap disabled={disabled} accessibilityLabel={title} onPress={onPress} style={{minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start'}}>
    <T tint={color.yellow} style={{fontFamily: font.semi}}>{title}</T>
  </Tap>
);
export const CloseSheet = ({onPress}: {onPress: () => void}) => (
  <Tap hitSlop={12} accessibilityLabel="Close" onPress={onPress}><T style={{fontFamily: font.semi, paddingHorizontal: 8}}>Close</T></Tap>
);

export function Progress({done, total}: {done: number; total: number}) {
  return (
    <View accessible={false} style={{flexDirection: 'row', gap: total > 10 ? 3 : 6}}>
      {Array.from({length: total}, (_, i) => <View key={i} style={{flex: 1, height: 6, borderRadius: 3, backgroundColor: i < done ? color.yellow : '#3a3b3e'}} />)}
    </View>
  );
}
/** A tall text box that counts the same characters the server does. */
export function Area({max, height = 120, value, ...rest}: ComponentProps<typeof Field> & {max: number; height?: number; value: string}) {
  const used = letters(value);
  return (
    <View style={{gap: 4}}>
      <Field multiline scrollEnabled={false} value={value} {...rest} style={{minHeight: height, textAlignVertical: 'top', lineHeight: 23}} />
      <T v="small" tint={used > max ? color.error : color.dim} style={{textAlign: 'right'}}>{used.toLocaleString('en-IN')} / {max.toLocaleString('en-IN')}</T>
    </View>
  );
}
export function Stars({value, onChange}: {value: number; onChange: (value: number) => void}) {
  return (
    <View accessibilityRole="radiogroup" style={{flexDirection: 'row', justifyContent: 'space-between'}}>
      {[1, 2, 3, 4, 5].map(n => (
        <Tap key={n} accessibilityRole="radio" accessibilityLabel={n === 1 ? '1 star' : n + ' stars'} accessibilityState={{checked: n === value}}
          onPress={() => {haptic.select(); onChange(n);}} style={{padding: 8}}>
          <Svg width={40} height={40} viewBox="0 0 24 24">
            <Path d={star} fill={n <= value ? color.yellow : 'none'} stroke={n <= value ? color.yellow : color.dim} strokeWidth={1.6} strokeLinejoin="round" />
          </Svg>
        </Tap>
      ))}
    </View>
  );
}
export function LongText({text, lines = 4}: {text: string; lines?: number}) {
  const [open, setOpen] = useState(false);
  const long = text.length > 180 || text.split('\n').length > lines;
  return (
    <View>
      <T numberOfLines={long && !open ? lines : undefined}>{text}</T>
      {long && <TextLink title={open ? 'Show less' : 'Read more'} onPress={() => setOpen(!open)} />}
    </View>
  );
}
