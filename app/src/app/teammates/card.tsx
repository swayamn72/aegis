import {useMutation, useQuery} from '@tanstack/react-query';
import {Stack, router} from 'expo-router';
import {usePreventRemove} from 'expo-router/react-navigation';
import {useState} from 'react';
import {Alert, Platform, View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {mascotFor} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {gamesQuery, useMe} from '@/lib/queries';
import {
  cardMascot, cardQuery, leave, oneLine, profileUrl, ranks, roles, saveCard, sites, times, title, vibes, type Card, type Site,
} from '@/lib/teammates';
import type {Game} from '@/lib/types';
import {Aegi, Bone, Button, Choice, Field, Icon, Notice, Problem, T, Tap} from '@/ui/kit';
import {Chips, Pick, Section, Toggle} from '@/ui/teammates/parts';
import {color, edge} from '@/ui/theme';

const siteKeys = Object.keys(sites) as Site[];

function Editor({username, card, games, languages, regions}: {username: string; card: Card | null; games: Game[]; languages: string[]; regions: string[]}) {
  const {bottom} = useSafeAreaInsets();
  const [f, setF] = useState<Partial<Card>>(card ?? {times: 0, voice: false, visible: false});
  const [awards, setAwards] = useState([0, 1, 2].map(i => card?.achievements?.[i] ?? ''));
  const [links, setLinks] = useState<Partial<Record<Site, string>>>(card?.links ?? {});
  const [dirty, setDirty] = useState(false);
  const [problem, setProblem] = useState('');
  const set = (part: Partial<Card>) => {
    setF(now => ({...now, ...part}));
    changed();
  };
  const changed = () => {
    setDirty(true);
    setProblem('');
  };
  const listed = games.map(g => g.slug);
  const gone = card && !listed.includes(card.game) ? card.game : '';
  const release = usePreventRemove(dirty && Platform.OS !== 'web', ({repeat}) => Alert.alert('Discard changes?', 'Your edits haven’t been saved.', [
    {text: 'Keep editing', style: 'cancel'},
    {text: 'Discard', style: 'destructive', onPress: () => {
      setDirty(false);
      repeat();
    }},
  ]));
  const save = useMutation({
    mutationFn: (next: Card) => saveCard(next),
    onSuccess: () => {
      haptic.success();
      release();
      leave();
    },
    onError: error => {
      haptic.error();
      setProblem(error.message);
    },
  });
  function submit() {
    const fail = (text: string) => {
      haptic.error();
      setProblem(text);
    };
    const {game, role, rankBand, vibe} = f;
    if (!game || !role || !rankBand || !vibe) return fail('Choose a game, role, rank and vibe.');
    if (!f.times) return fail('Pick at least one play time.');
    if (f.visible && game === gone) return fail('This game is unavailable. Choose another game or keep your card hidden.');
    if (!awards.every(a => oneLine(a.trim(), 60))) return fail('Use up to 60 characters for each achievement.');
    const urls: Card['links'] = {};
    for (const site of siteKeys) {
      const text = links[site]?.trim();
      if (!text) continue;
      const url = profileUrl(site, text);
      if (!url) return fail(`Use a full ${sites[site]} profile link, like the one in your browser.`);
      urls[site] = url;
    }
    save.mutate({
      game, role, rankBand, vibe, times: f.times, voice: !!f.voice, visible: !!f.visible, mascot: card?.mascot ?? cardMascot(username),
      preferredRole: f.preferredRole ?? null, language: f.language ?? null, region: f.region ?? null,
      achievements: awards.map(a => a.trim()).filter(Boolean), links: urls,
    });
  }
  const wants = [f.preferredRole && title(f.preferredRole), f.language, f.region].filter(Boolean).join(' · ');
  return (
    <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{padding: edge, paddingBottom: Math.max(bottom, 24), gap: 20}}>
      <View style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
        <View style={{flex: 1}}>
          <T v="slant" accessibilityRole="header">{card ? 'Edit player card' : 'Create player card'}</T><T v="strong">@{username}</T>
        </View>
        <Aegi who={mascotFor(username)} size={104} />
      </View>
      <Pick label="Game" options={gone ? [...listed, gone] : listed} name={s => games.find(g => g.slug === s)?.name ?? s + ' (unavailable)'} value={f.game} onPick={game => set({game})} />
      <Pick label="Your role" options={roles} name={title} value={f.role} onPick={role => set({role})} />
      <Pick label="Rank band" options={ranks} name={title} value={f.rankBand} onPick={rankBand => set({rankBand})} />
      <Pick label="Vibe" options={vibes} name={title} value={f.vibe} onPick={vibe => set({vibe})} />
      <Chips label="Play times" hint="Pick one or more">
        {times.map((t, i) => <Choice key={t} on={!!((f.times ?? 0) & (1 << i))} label={t} onPress={() => set({times: (f.times ?? 0) ^ (1 << i)})} />)}
      </Chips>
      <Toggle label="Voice chat" on={!!f.voice} onChange={voice => set({voice})} />
      <View>
        <Section icon="sliders" label="Teammate preferences" summary={wants || 'Automatic role pairing'}>
          <Pick any="Automatic" label="Role you want to play with" options={roles} name={title} value={f.preferredRole} onPick={v => set({preferredRole: v ?? null})} />
          <Pick any="No preference" label="Server region" options={regions} value={f.region} onPick={v => set({region: v ?? null})} />
          <Pick any="No preference" label="Team language" options={languages} value={f.language} onPick={v => set({language: v ?? null})} />
          <T v="small">Automatic picks the role that pairs well with yours in this game. Other players can see points for shared preferences.</T>
        </Section>
        <Section icon="trophy" label="Achievements & links" summary={[...awards, ...siteKeys.map(k => links[k] && sites[k])].filter(Boolean).join(' · ') || 'Optional'}>
          {awards.map((a, i) => <Field key={i} label={`Achievement ${i + 1}`} value={a} placeholder="One line, up to 60 characters"
            onChangeText={text => {setAwards(now => now.map((old, n) => n === i ? text : old)); changed();}} />)}
          <T v="small">Only add profiles you want other players to see.</T>
          {siteKeys.map(k => <Field key={k} label={sites[k]} value={links[k] ?? ''} placeholder="https://…" keyboardType="url" autoCapitalize="none" autoCorrect={false}
            onChangeText={text => {setLinks(now => ({...now, [k]: text})); changed();}} />)}
        </Section>
        <View style={{borderTopWidth: 1, borderColor: color.line, paddingTop: 12, gap: 6}}>
          <Toggle label="Visible to players" on={!!f.visible} onChange={visible => set({visible})} />
          <T v="small">{f.visible ? 'Signed-in players can find your card.' : card
            ? 'Hiding also hides your posts, except public tryouts. Players with an open request or chat can still see your profile.'
            : 'Your card stays hidden until you switch this on. You need it on to get matches.'}</T>
        </View>
      </View>
      <Problem text={problem} />
      <Button title={card ? 'Save changes' : 'Create card'} busy={save.isPending} onPress={submit} style={{backgroundColor: color.yellow}} />
    </KeyboardAwareScrollView>
  );
}

export default function EditCard() {
  const me = useMe();
  const mine = useQuery({...cardQuery, enabled: !!me.data});
  const games = useQuery(gamesQuery);
  const failed = mine.error ?? games.error;
  return (
    <>
      <Stack.Screen options={{presentation: 'modal', title: 'Player card', headerLeft: () => (
        <Tap hitSlop={12} onPress={() => leave()} style={{padding: 6}} accessibilityLabel="Close"><Icon name="close" /></Tap>)}} />
      {me.isSuccess && !me.data ? <Notice title="Your player card" text="Sign in to create one." action="Sign in" onPress={() => router.push('/sign-in')} />
        : me.data && mine.data && games.data
          ? <Editor username={me.data.username} card={mine.data.card} games={games.data} {...mine.data.matchingOptions} />
          : failed ? <Notice title="Couldn’t load your card" text={failed.message} action="Try again" onPress={() => {void mine.refetch(); void games.refetch();}} />
            : <View style={{padding: edge, gap: 16}}><Bone height={100} /><Bone height={90} /><Bone height={90} /></View>}
    </>
  );
}
