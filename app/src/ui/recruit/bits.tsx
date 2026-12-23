import {ScrollView, View} from 'react-native';
import Svg, {Path} from 'react-native-svg';
import {haptic} from '@/lib/haptics';
import {Icon, T, Tap} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';

const paths = {
  plus: 'M12 5v14M5 12h14', down: 'm6 9 6 6 6-6', check: 'm5 12.500 4.500 4.500L19 7',
  lock: 'M7.500 11V8a4.500 4.500 0 0 1 9 0v3M6 11h12v9H6Z',
  calendar: 'M4 6h16v14H4ZM4 10.500h16M8.500 3v5M15.500 3v5',
  sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  users: 'M9 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7ZM3 20c0-3.500 2.500-6 6-6s6 2.500 6 6M16 4.300a3.500 3.500 0 0 1 0 6.400M18 14.500c2 .8 3 2.800 3 5.500',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3 12h18M12 3c3.500 3.500 3.500 14.500 0 18M12 3c-3.500 3.500-3.500 14.500 0 18',
} as const;
export type GlyphName = keyof typeof paths;
export const Glyph = ({name, size = 20, tint = color.muted}: {name: GlyphName; size?: number; tint?: string}) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d={paths[name]} stroke={tint} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const Fact = ({glyph, text}: {glyph: GlyphName | 'clock' | 'game'; text: string}) => (
  <View style={{flexDirection: 'row', gap: 8}}>
    <View style={{paddingTop: 1}}>{glyph === 'clock' || glyph === 'game' ? <Icon name={glyph} size={20} tint={color.muted} /> : <Glyph name={glyph} />}</View>
    <T tint={color.muted} style={{flex: 1}}>{text}</T>
  </View>
);

export function Tabs<K extends string>({items, value, onChange}: {items: [K, string][]; value: K; onChange: (key: K) => void}) {
  return (
    <View accessibilityRole="tablist" style={{flexDirection: 'row', gap: 28, borderBottomWidth: 1, borderColor: color.line}}>
      {items.map(([key, label]) => (
        <Tap key={key} accessibilityRole="tab" accessibilityState={{selected: key === value}} onPress={() => {
          if (key === value) return;
          haptic.select();
          onChange(key);
        }} style={{minHeight: 46, justifyContent: 'center', borderBottomWidth: 3, marginBottom: -1, borderColor: key === value ? color.yellow : 'transparent'}}>
          <T v="strong" tint={key === value ? color.ivory : color.dim}>{label}</T>
        </Tap>
      ))}
    </View>
  );
}

export function Shortcuts({items}: {items: {label: string; glyph?: GlyphName; count?: number; onPress: () => void}[]}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginHorizontal: -edge, flexGrow: 0}} contentContainerStyle={{gap: 8, paddingHorizontal: edge}}>
      {items.map(({label, glyph, count, onPress}) => (
        <Tap key={label} accessibilityLabel={count ? `${label}, ${count} waiting` : label} onPress={() => {haptic.tap(); onPress();}}
          style={{minHeight: 44, borderRadius: 10, borderCurve: 'continuous', backgroundColor: color.surface, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 8}}>
          {glyph && <Glyph name={glyph} tint={color.ivory} />}
          <T style={{fontFamily: font.semi, fontSize: 15}}>{label}</T>
          {!!count && <View style={{minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, backgroundColor: color.yellow, alignItems: 'center', justifyContent: 'center'}}>
            <T maxFontSizeMultiplier={1} tint={color.ink} style={{fontFamily: font.bold, fontSize: 12, lineHeight: 16}}>{count}</T></View>}
        </Tap>
      ))}
    </ScrollView>
  );
}

/** Plain text only. A short line leading a paragraph reads as its heading. */
export function Message({text}: {text: string}) {
  return (
    <View style={{gap: 10}}>
      {text.split(/\n{2,}/).map((part, i) => {
        const split = part.indexOf('\n');
        const heading = split > 0 && split <= 44;
        return (
          <View key={i}>
            {heading && <T v="strong">{part.slice(0, split)}</T>}
            <T selectable>{heading ? part.slice(split + 1) : part}</T>
          </View>
        );
      })}
    </View>
  );
}
