import {useState, type ReactNode} from 'react';
import {Switch, View} from 'react-native';
import Svg, {Path} from 'react-native-svg';
import type {Match, Points} from '@/lib/teammates';
import {haptic} from '@/lib/haptics';
import {Choice, T, Tap} from '@/ui/kit';
import {color, font} from '@/ui/theme';

const paths = {
  edit: 'M4 20h4L19 9l-4-4L4 16Zm9-13 4 4', down: 'm6 9 6 6 6-6',
  sliders: 'M3 7h10m6 0h2M3 17h2m6 0h10M16 4.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5ZM8 14.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5Z',
  mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM6 11a6 6 0 0 0 12 0m-6 6v4m-3 0h6',
  trophy: 'M8 4h8v6a4 4 0 0 1-8 0Zm0 2H4v1a4 4 0 0 0 4 4m8-5h4v1a4 4 0 0 1-4 4m-4 3v5m-4 1h8',
  lock: 'M6 11h12v9H6Zm2 0V8a4 4 0 0 1 8 0v3', undo: 'M9 5 4 10l5 5m-5-5h10a5 5 0 0 1 0 10h-3',
  add: 'M10 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM3 21v-1a6 6 0 0 1 6-5h2a6 6 0 0 1 5 3m3-10v6m-3-3h6',
} as const;
export const Glyph = ({name, size = 22, tint = color.ivory}: {name: keyof typeof paths; size?: number; tint?: string}) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d={paths[name]} stroke={tint} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const Chips = ({label, hint, children}: {label: string; hint?: string; children: ReactNode}) => (
  <View style={{gap: 10}}>
    <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12}}>
      <T style={{fontFamily: font.bold}}>{label}</T>{hint && <T v="small">{hint}</T>}
    </View>
    <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>{children}</View>
  </View>
);
/** One value from a short list. With `any`, tapping the chosen one again clears it. */
export function Pick({label, options, value, name = v => v, onPick, any}: {
  label: string; options: readonly string[]; value?: string | null; name?: (v: string) => string; onPick: (v?: string) => void; any?: string;
}) {
  return (
    <Chips label={label}>
      {any && <Choice on={!value} label={any} onPress={() => onPick()} />}
      {options.map(o => <Choice key={o} on={o === value} label={name(o)} onPress={() => onPick(any && o === value ? undefined : o)} />)}
    </Chips>
  );
}
export const Toggle = ({label, on, onChange, disabled}: {label: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean}) => (
  <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 44}}>
    <T style={{fontFamily: font.bold, flexShrink: 1}}>{label}</T>
    <Switch accessibilityLabel={label} value={on} disabled={disabled} onValueChange={v => {haptic.select(); onChange(v);}}
      trackColor={{false: color.raised, true: color.yellow}} thumbColor={color.ivory} ios_backgroundColor={color.raised} />
  </View>
);
export function Section({icon, label, summary, children}: {icon: keyof typeof paths; label: string; summary?: string; children: ReactNode}) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{borderTopWidth: 1, borderColor: color.line}}>
      <Tap accessibilityLabel={label} accessibilityState={{expanded: open}} onPress={() => setOpen(!open)}
        style={{flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, minHeight: 60}}>
        <Glyph name={icon} />
        <View style={{flex: 1}}><T v="strong">{label}</T>{summary && <T v="small" numberOfLines={2}>{summary}</T>}</View>
        <View style={{transform: [{rotate: open ? '180deg' : '0deg'}]}}><Glyph name="down" size={20} /></View>
      </Tap>
      {open && <View style={{gap: 18, paddingBottom: 18}}>{children}</View>}
    </View>
  );
}
export const Tag = ({text}: {text: string}) => (
  <View style={{backgroundColor: color.raised, borderRadius: 8, borderCurve: 'continuous', paddingHorizontal: 10, paddingVertical: 5}}>
    <T v="small" tint={color.ivory}>{text}</T>
  </View>
);
export const Private = ({text}: {text: string}) => (
  <View style={{flexDirection: 'row', gap: 10, alignItems: 'center'}}><View style={{flexShrink: 0}}><Glyph name="lock" size={18} tint={color.muted} /></View><T v="small" style={{flexShrink: 1}}>{text}</T></View>
);

const parts: [keyof Points, string, number][] = [
  ['rank', 'Rank band', 25], ['time', 'Shared play times', 25], ['role', 'Role compatibility', 20], ['vibe', 'Same vibe', 10],
  ['region', 'Same server region', 10], ['language', 'Same language', 5], ['voice', 'Both use voice', 5],
];
/** Shows the points the server gave. Nothing is scored again here. */
export const Breakdown = ({match}: {match: Match}) => (
  <View style={{gap: 8}}>
    {parts.map(([key, label, max]) => (
      <View key={key} style={{flexDirection: 'row', justifyContent: 'space-between', gap: 12}}>
        <T v="small">{label}</T><T v="small" tint={color.ivory}>{match.points?.[key] ?? 0} / {max}</T>
      </View>
    ))}
    <T v="small" tint={color.dim}>Language and region count only when you both picked the same one.</T>
  </View>
);
