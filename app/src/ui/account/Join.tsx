import {useRef, useState, type ComponentRef} from 'react';
import {TextInput, View} from 'react-native';
import {isoDate} from '@/lib/format';
import {T} from '@/ui/kit';
import {Glyph} from './parts';
import {color, font} from '@/ui/theme';

export const goodName = (name: string) => /^[a-zA-Z0-9_]{3,20}$/.test(name);
/** `text` is day/month/year with each part as typed. */
export const birthDate = (text: string) => isoDate(text.split('/').map(p => p.padStart(2, '0')).join('/'));

const box = (focus: boolean, bad = false) => ({minHeight: 62, borderRadius: 16, borderCurve: 'continuous', borderWidth: 2, borderColor: bad ? color.error : focus ? color.yellow : '#35363b', backgroundColor: '#17181c'}) as const;
const Label = ({text}: {text: string}) => <T style={{fontFamily: font.bold, fontSize: 17}}>{text}</T>;

export function UsernameField({value, onChange, onDone}: {value: string; onChange: (name: string) => void; onDone?: () => void}) {
  const [focus, setFocus] = useState(false);
  const good = goodName(value);
  return (
    <View style={{gap: 8}}>
      <Label text="Username" />
      <View style={[box(focus), {flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, gap: 4}]}>
        <T tint={value ? color.yellow : color.dim} style={{fontFamily: font.bold, fontSize: 22, lineHeight: 28}}>@</T>
        <TextInput accessibilityLabel="Username" placeholder="yourname" placeholderTextColor={color.dim} value={value} onChangeText={t => onChange(t.replace(/\s/g, ''))} maxLength={20}
          autoCapitalize="none" autoCorrect={false} spellCheck={false} textContentType="username" autoComplete="username-new" keyboardAppearance="dark" selectionColor={color.yellow} maxFontSizeMultiplier={1.2}
          returnKeyType="next" submitBehavior="submit" onSubmitEditing={onDone} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
          style={{flex: 1, minHeight: 58, padding: 0, color: color.ivory, fontFamily: font.bold, fontSize: 22}} />
        {good && <View style={{width: 26, height: 26, borderRadius: 13, backgroundColor: '#6ff5c2', alignItems: 'center', justifyContent: 'center'}}><Glyph name="check" size={16} tint={color.ink} weight={3.4} /></View>}
      </View>
      <T v="small">3 to 20 letters, numbers or underscores. Everyone can see it.</T>
    </View>
  );
}

const parts = [['Day', 'DD', 2, 1], ['Month', 'MM', 2, 1], ['Year', 'YYYY', 4, 1.5]] as const;
export function BirthFields({value, onChange, first}: {value: string; onChange: (text: string) => void; first?: React.RefObject<ComponentRef<typeof TextInput> | null>}) {
  const own = useRef<ComponentRef<typeof TextInput>>(null), month = useRef<ComponentRef<typeof TextInput>>(null), year = useRef<ComponentRef<typeof TextInput>>(null);
  const refs = [first ?? own, month, year];
  const [focus, setFocus] = useState(-1);
  const now = [0, 1, 2].map(i => value.split('/')[i] ?? '');
  const wrong = now[2].length === 4 && !!now[0] && !!now[1] && !birthDate(value);
  function type(i: number, text: string) {
    const digits = text.replace(/\D/g, '');
    const next = [...now];
    // A pasted or autofilled date fills every box.
    if (i === 0 && digits.length === 8) next.splice(0, 3, digits.slice(0, 2), digits.slice(2, 4), digits.slice(4));
    else next[i] = digits.slice(0, parts[i][2]);
    onChange(next.join('/'));
    // 4 to 9 can only be a whole day, and 2 to 9 a whole month.
    const full = next[i].length === parts[i][2] || (i === 0 && next[0] > '3') || (i === 1 && next[1] > '1' && next[1].length === 1);
    if (i < 2 && full && next[i].length > now[i].length) refs[digits.length === 8 ? 2 : i + 1].current?.focus();
  }
  return (
    <View style={{gap: 8}}>
      <Label text="Your birthday" />
      <View style={{flexDirection: 'row', gap: 10}}>
        {parts.map(([label, hint, size, flex], i) => (
          <View key={label} style={{flex, gap: 5}}>
            <TextInput ref={refs[i]} accessibilityLabel={label} placeholder={hint} placeholderTextColor={color.dim} value={now[i]} onChangeText={t => type(i, t)} maxLength={i ? size : 10}
              keyboardType="number-pad" keyboardAppearance="dark" selectionColor={color.yellow} maxFontSizeMultiplier={1.2}
              onKeyPress={e => {if (e.nativeEvent.key === 'Backspace' && !now[i] && i) refs[i - 1].current?.focus();}}
              onFocus={() => setFocus(i)} onBlur={() => setFocus(-1)}
              style={[box(focus === i, wrong), {width: '100%', textAlign: 'center', color: color.ivory, fontFamily: font.bold, fontSize: 22}]} />
            <T v="small" style={{textAlign: 'center'}}>{label}</T>
          </View>
        ))}
      </View>
      <T v="small" tint={wrong ? color.error : undefined}>{wrong ? 'That date doesn’t exist. Check the day and month.' : 'You need to be 18 or over. We check it once and don’t keep the date.'}</T>
    </View>
  );
}
