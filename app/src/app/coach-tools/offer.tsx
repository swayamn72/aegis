import {useQuery} from '@tanstack/react-query';
import {Stack, router, useLocalSearchParams} from 'expo-router';
import {useState} from 'react';
import {ScrollView, Switch, View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {FOCUSES, FORMATS, KINDS, MAX_ACTIVE, capital, plural, saveOfferDraft, size, unitNoun, useDraft, useSellerAction, type OfferForm, type Seller} from '@/lib/coach-tools';
import {fee, money} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {gamesQuery} from '@/lib/queries';
import type {Kind} from '@/lib/types';
import {Bone, Button, Choice, Field, Icon, Line, Notice, Problem, T, Tap} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';
import {Gate, Header, LimitField, Row, Stepper, confirm} from '@/ui/coach-tools/parts';

const days = (kind: Kind) => kind === 'monthly_plan' ? '42' : '30';
const digits = (text: string) => text.replace(/\D/g, '').slice(0, 5);

function Editor({data, user, id}: {data: Seller; user: string; id?: string}) {
  const {bottom} = useSafeAreaInsets();
  const key = id ?? 'new';
  const draft = useDraft(user).offers?.[key];
  const games = useQuery(gamesQuery);
  const save = useSellerAction('offer');
  const [tried, setTried] = useState(false);
  const old = data.offers.find(o => o.id === id);
  const pro = data.application?.pro_status === 'approved';
  const full = !old?.active && data.offers.filter(o => o.active).length >= MAX_ACTIVE;
  const home = games.data?.find(g => g.name.toLowerCase() === data.application?.game.trim().toLowerCase())?.slug ?? '';
  const f: OfferForm = {
    kind: old?.kind ?? 'session', title: old?.title ?? '', game: old?.game ?? home, format: old?.format ?? 'solo', units: old?.units ?? 1,
    price: String(old?.price ?? 500), valid_days: old ? String(old.valid_days) : days(draft?.kind ?? 'session'), turnaround_days: old?.turnaround_days ?? 3,
    focus: old?.focus ?? [], description: old?.description ?? '', active: old?.active ?? true, ...draft,
  };
  const set = (patch: Partial<OfferForm>) => {save.reset(); saveOfferDraft(user, key, patch);};
  const price = Number(f.price), valid = Number(f.valid_days), review = f.kind === 'gameplay_review';
  const priced = price >= 50 && price <= 50000;
  const errors = {
    title: size(f.title) < 3 || size(f.title) > 60 ? 'Use 3 to 60 characters.' : '',
    game: f.game ? '' : 'Choose a game.',
    price: priced ? '' : 'Enter ₹50 to ₹50,000.',
    days: valid >= 7 && valid <= 90 ? '' : 'Enter 7 to 90 days.',
    description: size(f.description) > 400 ? 'Use up to 400 characters.' : '',
  };
  const problem = Object.values(errors).find(Boolean);
  const close = () => {saveOfferDraft(user, key); router.back();};
  function submit() {
    setTried(true);
    if (problem) return haptic.error();
    save.mutate({
      ...(id && {id}), kind: f.kind, title: f.title.trim(), game: f.game, format: f.format, units: f.units, price, valid_days: valid,
      ...(review && {turnaround_days: f.turnaround_days}), focus: f.focus, description: f.description.trim(), active: f.active && !full,
    }, {onSuccess: close});
  }
  // A plan has its own usual length. Keep a length the coach typed.
  const pickKind = (kind: Kind) => set({kind, ...(f.valid_days === days(f.kind) && {valid_days: days(kind)}), ...(kind === 'match_pack' && f.format === 'solo' && {format: 'duo'})});
  if (id && !old) return <Notice title="This offer is gone" text="It may have been deleted on another device." action="Go back" onPress={() => router.back()} />;
  return (
    <View style={{flex: 1}}>
      <Stack.Screen options={{gestureEnabled: !save.isPending, headerLeft: () => (
        <Tap accessibilityLabel="Close" hitSlop={10} style={{width: 44, height: 44, alignItems: 'center', justifyContent: 'center'}} disabled={save.isPending}
          onPress={() => draft ? confirm('Discard your changes?', 'They are not saved yet.', 'Discard', close, 'Keep editing') : close()}><Icon name="close" /></Tap>
      )}} />
      <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentContainerStyle={{padding: edge, gap: 18}}>
        <View style={{gap: 8}}>
          <Header>What are you offering?</Header>
          {(Object.keys(KINDS) as Kind[]).filter(k => k !== 'match_pack' || pro).map(k => (
            <Tap key={k} accessibilityRole="radio" accessibilityState={{checked: f.kind === k}} accessibilityLabel={KINDS[k].name} onPress={() => {haptic.select(); pickKind(k);}}
              style={{minHeight: 56, justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12, borderCurve: 'continuous', backgroundColor: color.surface, borderWidth: 1.5, borderColor: f.kind === k ? color.yellow : 'transparent'}}>
              <T tint={f.kind === k ? color.yellow : color.ivory} style={{fontFamily: font.semi}}>{KINDS[k].name}</T><T v="small">{KINDS[k].hint}</T>
            </Tap>
          ))}
          {!pro && <T v="small">Match packs open up after Pro approval.</T>}
        </View>
        <LimitField label="Title" max={60} value={f.title} onChangeText={title => set({title})} placeholder="Aim and crosshair placement" error={tried ? errors.title : ''} />
        <View style={{gap: 8}}>
          <Header>Game</Header>
          {games.data ? <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{marginHorizontal: -edge}} contentContainerStyle={{gap: 8, paddingHorizontal: edge}}>
            {games.data.map(g => <Choice key={g.slug} on={f.game === g.slug} label={g.name} onPress={() => set({game: g.slug})} />)}
          </ScrollView> : games.isError ? <Button outline title="Load games again" onPress={() => void games.refetch()} /> : <Bone height={44} />}
          <Problem text={tried ? errors.game : ''} />
        </View>
        <View style={{gap: 8}}>
          <Header>Group size</Header>
          <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>{FORMATS.map(x => <Choice key={x} on={f.format === x} label={capital(x)} onPress={() => set({format: x})} />)}</View>
        </View>
        <Stepper label={{match: 'Matches', review: 'Reviews', session: 'Sessions'}[unitNoun(f.kind)]!} value={f.units} min={1} max={20} onChange={units => set({units})}
          text={plural(f.units, unitNoun(f.kind)) + (review ? '' : f.units === 1 ? ' · 1 hour' : ' · 1 hour each')} />
        {review && <Stepper label="Feedback time" value={f.turnaround_days} min={1} max={14} onChange={turnaround_days => set({turnaround_days})} text={'Within ' + plural(f.turnaround_days, 'day')} />}
        <View style={{gap: 10}}>
          <Field label="Price for the whole offer (₹)" keyboardType="number-pad" value={f.price} onChangeText={t => set({price: digits(t)})} />
          {!priced ? <T v="small" tint={color.error}>{errors.price}</T> : (
            <View style={{backgroundColor: color.surface, borderRadius: 12, borderCurve: 'continuous', padding: 14, gap: 8}}>
              <Row left="Your price" right={money(price)} />
              <Row left={`Player’s service fee (${data.fees.player}%)`} right={'+ ' + money(fee(price, data.fees.player))} />
              <Row strong left="Players see" right={money(price + fee(price, data.fees.player))} />
              <Line />
              <Row left={`Aegis commission (${data.fees.seller}%)`} right={'− ' + money(fee(price, data.fees.seller))} />
              <Row strong left={data.payments ? 'You receive' : 'Your share'} right={money(price - fee(price, data.fees.seller))} tint={color.yellow} />
              {!data.payments && <T v="small">Bookings are free during the beta, so no money moves yet.</T>}
            </View>)}
        </View>
        <View style={{gap: 4}}>
          <Field label="Valid for how many days after you accept" keyboardType="number-pad" value={f.valid_days} onChangeText={t => set({valid_days: digits(t).slice(0, 2)})} />
          {errors.days ? <T v="small" tint={color.error}>{errors.days}</T> : <T v="small">Everything in this offer has to be done in this time.</T>}
        </View>
        <View style={{gap: 8}}>
          <Header>Focus (optional)</Header>
          <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>{Object.entries(FOCUSES).map(([tag, name]) =>
            <Choice key={tag} on={f.focus.includes(tag)} label={name} onPress={() => set({focus: f.focus.includes(tag) ? f.focus.filter(x => x !== tag) : [...f.focus, tag]})} />)}</View>
        </View>
        <LimitField label="Description (optional)" max={400} multiline value={f.description} onChangeText={description => set({description})} placeholder="What players get out of it" error={errors.description} />
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
          <View style={{flex: 1}}><T style={{fontFamily: font.semi}}>Open for bookings</T>
            <T v="small">{full ? 'You have 12 active offers. This one will be saved as paused.' : f.active ? 'Players can see and book it.' : 'Saved as paused.'}</T></View>
          <Switch accessibilityLabel="Open for bookings" value={f.active && !full} disabled={full} onValueChange={active => {haptic.select(); set({active});}} trackColor={{true: color.yellow, false: color.raised}} thumbColor={color.ivory} ios_backgroundColor={color.raised} />
        </View>
      </KeyboardAwareScrollView>
      <View style={{paddingHorizontal: edge, paddingTop: 12, paddingBottom: Math.max(bottom, 12), gap: 10, borderTopWidth: 1, borderColor: color.line}}>
        <Problem text={save.error?.message ?? (tried ? problem : '')} />
        <Button title={id ? 'Save offer' : f.active && !full ? 'Publish offer' : 'Save as paused'} busy={save.isPending} onPress={submit} />
      </View>
    </View>
  );
}

export default function OfferScreen() {
  const {id} = useLocalSearchParams<{id?: string}>();
  return <>
    <Stack.Screen options={{presentation: 'modal'}} />
    <Gate title={id ? 'Edit offer' : 'New offer'} profile>{(data, me) => <Editor data={data} user={me.username} id={id} />}</Gate>
  </>;
}
