import {useQuery} from '@tanstack/react-query';
import {router, type Href} from 'expo-router';
import {useState} from 'react';
import {ScrollView, View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {FIELDS, LABELS, LIMITS, profileText, saveDraft, textConflicts, textProblems, useDraft, type SellerProfile, type TextField} from '@/lib/coach-tools';
import {haptic} from '@/lib/haptics';
import {gamesQuery} from '@/lib/queries';
import {Button, Choice, T} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';
import {Gate, HIDDEN, LimitField, confirm} from '@/ui/coach-tools/parts';

const hints: Record<TextField, string> = {
  game: 'The game you coach', language: 'English, Hindi', specialty: 'A role, map pool or skill', bio: 'How you coach and who you work best with',
  achievement: 'Your strongest result, rank or team history',
};

function Editor({p, user}: {p: SellerProfile | null; user: string}) {
  const {bottom} = useSafeAreaInsets();
  const draft = useDraft(user);
  const games = useQuery(gamesQuery).data;
  const [tried, setTried] = useState(false);
  const text = profileText(p, draft), errors = textProblems(text), clash = textConflicts(p, draft);
  const edited = FIELDS.some(f => text[f] !== (p?.[f] ?? ''));
  const hidden = !!p && p.status !== 'approved';
  const set = (f: TextField, value: string) => saveDraft(user, {
    text: {...draft.text, [f]: value}, textBase: {...draft.textBase, [f]: draft.textBase?.[f] ?? p?.[f] ?? ''},
  });
  function settle(keep: boolean) {
    const base = {...draft.textBase}, mine = {...draft.text};
    for (const f of clash) {
      if (keep) base[f] = p?.[f] ?? '';
      else {
        delete base[f];
        delete mine[f];
      }
    }
    saveDraft(user, {text: mine, textBase: base});
  }
  function preview() {
    setTried(true);
    if (Object.values(errors).some(Boolean)) return haptic.error();
    router.push('/coach-tools/preview' as Href);
  }
  return (
    <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{paddingHorizontal: edge, paddingBottom: bottom + 24, gap: 16}}>
      <View><T v="slant" accessibilityRole="header">{p?.pro_status === 'approved' ? 'Pro profile' : 'Coach profile'}</T>
        <T tint={color.muted}>{!p ? 'Tell players who you are. You can change this any time.' : p.status === 'approved' ? 'Published' : p.status === 'rejected' ? 'Hidden' : 'In review'}</T></View>
      {hidden && <T tint={color.yellow}>{p?.status === 'rejected' ? HIDDEN : 'You can publish changes once your profile is approved.'}</T>}
      {clash.length > 0 && <View style={{backgroundColor: color.surface, borderRadius: 14, borderCurve: 'continuous', padding: 14, gap: 8}}>
        <T v="strong">This profile changed on another device</T>
        {clash.map(f => <T key={f} v="small"><T v="small" tint={color.ivory} style={{fontFamily: font.semi}}>{LABELS[f]} now: </T>{p?.[f]}</T>)}
        <View style={{flexDirection: 'row', gap: 10}}><Button outline title="Use latest" onPress={() => settle(false)} style={{flex: 1}} /><Button title="Keep mine" onPress={() => settle(true)} style={{flex: 1}} /></View>
      </View>}
      {FIELDS.map(f => <View key={f} style={{gap: 8}}>
        <LimitField label={LABELS[f]} max={LIMITS[f]} value={text[f]} onChangeText={t => set(f, t)} placeholder={hints[f]} multiline={f === 'bio'} editable={!hidden} error={tried || [...text[f]].length > LIMITS[f] ? errors[f] : ''} />
        {f === 'game' && !hidden && !!games?.length && <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{marginHorizontal: -edge}} contentContainerStyle={{gap: 8, paddingHorizontal: edge}}>
          {games.map(g => <Choice key={g.slug} on={text.game === g.name} label={g.name} onPress={() => set('game', g.name)} />)}
        </ScrollView>}
      </View>)}
      {!hidden && <>
        {edited && <T v="small">Your edits are kept until you close the app. Players see them after you publish.</T>}
        <Button title="Preview profile" icon="arrow" disabled={clash.length > 0 || (!!p && !edited)} onPress={preview} />
        {!!p && edited && <Button outline title="Discard edits" onPress={() => confirm('Discard your edits?', 'Your published profile stays the same.', 'Discard', () => saveDraft(user, {text: undefined, textBase: undefined}), 'Keep editing')} />}
      </>}
    </KeyboardAwareScrollView>
  );
}

export default function ProfileScreen() {
  return <Gate title="">{(data, me) => <Editor p={data.application} user={me.username} />}</Gate>;
}
