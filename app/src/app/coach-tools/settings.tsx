import {router} from 'expo-router';
import {useState} from 'react';
import {View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useSellerAction, type SellerProfile} from '@/lib/coach-tools';
import {haptic} from '@/lib/haptics';
import {Button, Field, Problem, T, Tap} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';
import {Gate, Header} from '@/ui/coach-tools/parts';

const modes = [
  ['instant', 'Instant', 'Players book and pay straight away.'],
  ['approve_first', 'Approve first', 'The first verified payment reserves the time. You have up to 24 hours to accept before the request expires.'],
] as const;
const limits = [['max_per_day', 'Sessions per day', 20], ['max_per_week', 'Sessions per week', 50], ['max_active_orders', 'Active bookings without a time', 50]] as const;

function Settings({p, paid}: {p: SellerProfile; paid: boolean}) {
  const {bottom} = useSafeAreaInsets();
  const [mode, setMode] = useState(p.booking_mode);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(limits.map(([key]) => [key, p[key] ? String(p[key]) : ''])));
  const save = useSellerAction('booking_settings');
  const wrong = limits.some(([key, , max]) => values[key] !== '' && !(Number(values[key]) >= 1 && Number(values[key]) <= max));
  const submit = () => save.mutate({...(paid && {booking_mode: mode}), ...Object.fromEntries(limits.map(([key]) => [key, values[key] ? Number(values[key]) : null]))}, {onSuccess: () => router.back()});
  return (
    <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{padding: edge, paddingBottom: bottom + 24, gap: 14}}>
      <Header>How bookings start</Header>
      {paid ? modes.map(([value, title, help]) => (
        <Tap key={value} accessibilityRole="radio" accessibilityLabel={title} accessibilityState={{checked: mode === value}} onPress={() => {haptic.select(); setMode(value);}}
          style={{padding: 14, borderRadius: 12, borderCurve: 'continuous', backgroundColor: color.surface, borderWidth: 1.5, borderColor: mode === value ? color.yellow : 'transparent'}}>
          <T tint={mode === value ? color.yellow : color.ivory} style={{fontFamily: font.semi}}>{title}</T><T v="small">{help}</T>
        </Tap>
      )) : <T tint={color.muted}>During the free beta you approve every request yourself. You have up to 24 hours to answer.</T>}
      <Header>Booking limits</Header>
      <T v="small">Leave a limit empty for no limit. Days and weeks follow India time, and weeks start on Monday.</T>
      {limits.map(([key, title, max]) => {
        const bad = values[key] !== '' && !(Number(values[key]) >= 1 && Number(values[key]) <= max);
        return <View key={key} style={{gap: 4}}>
          <Field label={title} keyboardType="number-pad" placeholder="No limit" value={values[key]} onChangeText={t => {save.reset(); setValues({...values, [key]: t.replace(/\D/g, '').slice(0, 3)});}} />
          {bad && <T v="small" tint={color.error}>Enter 1 to {max}, or leave it empty.</T>}
        </View>;
      })}
      <Problem text={save.error?.message} />
      <Button title="Save settings" busy={save.isPending} disabled={wrong} onPress={submit} />
    </KeyboardAwareScrollView>
  );
}

export default function SettingsScreen() {
  return <Gate title="Booking settings" profile>{(data, me) => data.application && <Settings p={data.application} paid={!!(data.payments || me.payments)} />}</Gate>;
}
