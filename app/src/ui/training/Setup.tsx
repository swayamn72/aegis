import {useEffect, useState} from 'react';
import {BackHandler, View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {mascotFor} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {useMe} from '@/lib/queries';
import {TAG_PATTERN} from '@/lib/training/homework';
import {TAG_HELP, steps, type Profile} from '@/lib/training/profile';
import {saveProfile} from '@/lib/training/store';
import {Aegi, Button, Choice, Field, Icon, Problem, T, Tap} from '@/ui/kit';
import {color, edge} from '@/ui/theme';
import {Meter, useSave} from './parts';

const tagField = {label: 'Player tag', autoCapitalize: 'none', autoCorrect: false, maxLength: 20, placeholder: 'SkyRunner', returnKeyType: 'done'} as const;

/** The first visit: three taps and a name. */
export function Setup() {
  const me = useMe().data;
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Partial<Profile>>({});
  const [typed, setTyped] = useState<string>();
  const save = useSave();
  const tag = (typed ?? me?.username ?? '').trim();
  const step = steps[index];

  useEffect(() => {
    if (!index) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setIndex(n => n - 1);
      return true;
    });
    return () => sub.remove();
  }, [index]);

  const create = () => save.run(async () => {
    if (!TAG_PATTERN.test(tag)) throw new Error(TAG_HELP);
    await saveProfile({...answers, handle: tag} as Profile);
  }, haptic.success);
  return (
    <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{paddingHorizontal: edge, paddingBottom: 40, gap: 14}}>
      <View style={{flexDirection: 'row', alignItems: 'center'}}>
        <View style={{flex: 1, gap: 4}}>
          <T v="small">Step {index + 1} of 4</T>
          <T v="display" accessibilityRole="header">{step?.title ?? 'Make it yours'}</T>
          <T tint={color.muted}>{step?.hint ?? 'Pick the tag Aegi will greet you with.'}</T>
        </View>
        <Aegi who={mascotFor(tag || 'aegis')} size={110} />
      </View>
      <Meter value={index + 1} max={4} label="Setup progress" />
      {step ? step.options.map(o => {
        const on = answers[step.key] === o.value;
        return (
          <Tap key={o.value} accessibilityLabel={o.label + '. ' + o.detail} accessibilityState={{selected: on}}
            onPress={() => {haptic.select(); setAnswers(a => ({...a, [step.key]: o.value})); setIndex(index + 1);}}
            style={{flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 72, padding: 16, borderRadius: 16, borderCurve: 'continuous', borderWidth: 1.5, borderColor: on ? color.yellow : 'transparent', backgroundColor: color.surface}}>
            <View style={{flex: 1, gap: 2}}><T v="strong">{o.label}</T><T v="small">{o.detail}</T></View><Icon name="right" size={18} tint={color.muted} />
          </Tap>
        );
      }) : <>
        <Field {...tagField} value={typed ?? me?.username ?? ''} onChangeText={setTyped} onSubmitEditing={create} />
        <T v="small">Your training stays on this phone. Your tag is only shared inside homework codes you create.</T>
        <Problem text={save.error} />
        <Button title="Create my plan" icon="arrow" busy={save.busy} disabled={!tag} onPress={create} />
      </>}
      {index > 0 && <Button outline title="Back" onPress={() => setIndex(index - 1)} />}
    </KeyboardAwareScrollView>
  );
}

export function Preferences({profile, onDone}: {profile: Profile; onDone: () => void}) {
  const [draft, setDraft] = useState(profile);
  const save = useSave();
  const submit = () => save.run(async () => {
    const handle = draft.handle.trim();
    if (!TAG_PATTERN.test(handle)) throw new Error(TAG_HELP);
    await saveProfile({...draft, handle});
  }, () => {haptic.success(); onDone();});
  return (
    <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{padding: edge, paddingBottom: 40, gap: 18}}>
      {steps.map(step => (
        <View key={step.key} style={{gap: 10}}>
          <T v="strong" accessibilityRole="header">{step.summary}</T>
          <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
            {step.options.map(o => <Choice key={o.value} on={draft[step.key] === o.value} label={o.label} onPress={() => setDraft(d => ({...d, [step.key]: o.value}))} />)}
          </View>
        </View>
      ))}
      <Field {...tagField} value={draft.handle} onChangeText={handle => setDraft(d => ({...d, handle}))} />
      <T v="small">New answers update the parts of your plan you haven’t changed yourself.</T>
      <Problem text={save.error} />
      <Button title="Save changes" busy={save.busy} onPress={submit} />
    </KeyboardAwareScrollView>
  );
}
