import {useMutation, useQuery} from '@tanstack/react-query';
import {useState} from 'react';
import {Modal, Platform, ScrollView, View, useWindowDimensions} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {playerProfileQuery, type PlayerProfile} from '@/lib/account';
import {api} from '@/lib/api';
import {changePhoto, removePhoto} from '@/lib/faces';
import {asMascot, mascotFor} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {client} from '@/lib/queries';
import type {Me} from '@/lib/types';
import {Face} from '@/ui/Face';
import {AMark, Aegi, Button, Icon, Problem, T, Tap} from '@/ui/kit';
import type {Character} from '@/ui/mascot/characters';
import {CompanionOptions} from '@/ui/onboarding/steps';
import {color, edge, font} from '@/ui/theme';
import {Failed, Glyph, Group, Loading} from './parts';

const LIMIT = 10;
type Pick = {title: string; value?: string; options: {id: string; name: string}[]};

function Picker({pick, onPick, onClose}: {pick: Pick | null; onPick: (id: string) => void; onClose: () => void}) {
  const {top, bottom} = useSafeAreaInsets();
  return (
    <Modal visible={!!pick} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{flex: 1, backgroundColor: color.ink, paddingTop: Platform.OS === 'android' ? top : 8}}>
        <View style={{flexDirection: 'row', alignItems: 'center', padding: edge}}>
          <T v="title" accessibilityRole="header" style={{flex: 1}}>{pick?.title}</T>
          <Tap accessibilityLabel="Close" onPress={onClose} style={{width: 44, height: 44, alignItems: 'center', justifyContent: 'center'}}><Icon name="close" /></Tap>
        </View>
        <ScrollView key={pick?.title} contentContainerStyle={{padding: edge, paddingTop: 0, paddingBottom: bottom + 24}}>
          <Group>
            {pick?.options.map(o => (
              <Tap key={o.id} accessibilityLabel={o.name} accessibilityState={{selected: o.id === pick.value}} onPress={() => {haptic.select(); onPick(o.id);}}
                style={{minHeight: 52, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center'}}>
                <T tint={o.id === pick.value ? color.yellow : undefined} style={{flex: 1, fontFamily: font.semi}}>{o.name}</T>
                {o.id === pick.value && <Glyph name="check" size={20} tint={color.yellow} weight={2.2} />}
              </Tap>
            ))}
          </Group>
        </ScrollView>
      </View>
    </Modal>
  );
}

function Form({me, saved, onDone}: {me: Me; saved: PlayerProfile; onDone: () => void}) {
  const [mascot, setMascot] = useState<Character>(asMascot(me.mascot) ?? mascotFor(me.username));
  const [games, setGames] = useState(saved.games);
  const {width} = useWindowDimensions();
  // Empty while choosing a game, then the game whose rank is being chosen.
  const [picking, setPicking] = useState<string | null>(null);
  const title = (slug: string) => saved.catalog.find(g => g.slug === slug);
  const free = saved.catalog.filter(g => !g.hidden && !games.some(x => x.slug === g.slug));
  const save = useMutation({
    mutationFn: () => api('player_profile_save', {username: me.username, mascot, games}),
    onSuccess: () => {
      haptic.success();
      client.setQueryData(playerProfileQuery.queryKey, {...saved, mascot, games});
      void client.invalidateQueries({queryKey: ['player_profile']});
      void client.invalidateQueries({queryKey: ['me']});
      void client.invalidateQueries({queryKey: ['face']});
    },
    onError: () => haptic.error(),
  });
  const photo = useMutation({mutationFn: changePhoto, onSuccess: done => {if (done) haptic.success();}, onError: () => haptic.error()});
  const drop = useMutation({mutationFn: removePhoto, onError: () => haptic.error()});
  const pick: Pick | null = picking === null ? null
    : !picking ? {title: 'Choose a game', options: free.map(g => ({id: g.slug, name: g.name}))}
    : {title: 'Your rank in ' + (title(picking)?.name ?? picking), value: games.find(g => g.slug === picking)?.rank, options: (title(picking)?.ranks ?? []).map(r => ({id: r, name: r}))};
  function choose(id: string) {
    if (!picking) return setPicking(id);
    // A game joins the list only once it has a rank, which the server requires.
    setGames(games.some(g => g.slug === picking) ? games.map(g => g.slug === picking ? {...g, rank: id} : g) : [...games, {slug: picking, rank: id}]);
    setPicking(null);
  }
  return <>
    <View style={{flexDirection: 'row', alignItems: 'center', minHeight: 170}}>
      <View style={{position: 'absolute', right: -edge, top: 0}}><AMark width={200} height={170} /></View>
      <View style={{flex: 1}}>
        <T v="slant" accessibilityRole="header" style={{fontSize: 46, lineHeight: 48}}>{'Player\nprofile'}</T>
        <T tint={color.muted}>@{me.username}</T>
      </View>
      {me.photo ? <Face name={me.username} size={140} /> : <Aegi who={mascot} size={160} />}
    </View>
    <View style={{gap: 10}}>
      <View style={{flexDirection: 'row', gap: 10}}>
        <Button outline title={me.photo ? 'Change photo' : 'Add a photo'} busy={photo.isPending} disabled={drop.isPending} onPress={() => photo.mutate()} style={{flex: 1}} />
        {me.photo && <Button outline title="Remove" busy={drop.isPending} disabled={photo.isPending} onPress={() => drop.mutate()} />}
      </View>
      <T v="small">Everyone on Aegis can see your photo. Without one, they see your Aegi.</T>
      <Problem text={photo.error?.message ?? drop.error?.message} />
    </View>
    <View style={{gap: 10}}>
      <T v="strong" accessibilityRole="header">Choose your Aegi</T>
      <CompanionOptions compact={width < 371} wide={false} value={mascot} onPick={setMascot} />
    </View>
    <View style={{gap: 10}}>
      <T v="strong" accessibilityRole="header">Your games</T>
      <Group>
        {games.map(g => (
          <View key={g.slug} style={{flexDirection: 'row', alignItems: 'center'}}>
            <Tap accessibilityLabel={`${title(g.slug)?.name ?? g.slug}, ${g.rank}. Change rank`} onPress={() => setPicking(g.slug)}
              style={{flex: 1, minHeight: 60, paddingLeft: 16, paddingVertical: 10, justifyContent: 'center'}}>
              <T style={{fontFamily: font.semi}}>{title(g.slug)?.name ?? g.slug}</T><T v="small">{g.rank}</T>
            </Tap>
            <Tap accessibilityLabel={'Remove ' + (title(g.slug)?.name ?? g.slug)} onPress={() => {haptic.select(); setGames(games.filter(x => x.slug !== g.slug));}}
              style={{width: 52, height: 52, alignItems: 'center', justifyContent: 'center'}}><Icon name="close" size={18} tint={color.dim} /></Tap>
          </View>
        ))}
        {games.length < LIMIT && free.length > 0 && (
          <Tap accessibilityLabel="Add game" onPress={() => {haptic.select(); setPicking('');}} style={{minHeight: 56, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 10}}>
            <Glyph name="plus" size={20} tint={color.yellow} weight={2.2} /><T tint={color.yellow} style={{fontFamily: font.semi}}>Add game</T>
          </Tap>
        )}
      </Group>
      <T v="small">Only you can see your games and ranks here. Saving won’t list you on the recruitment board.</T>
    </View>
    <Problem text={save.error?.message} />
    <Button title="Save profile" busy={save.isPending} onPress={() => save.mutate(undefined, {onSuccess: onDone})} />
    <Picker pick={pick} onPick={choose} onClose={() => setPicking(null)} />
  </>;
}

export function PlayerProfileForm({me, onDone}: {me: Me; onDone: () => void}) {
  const q = useQuery(playerProfileQuery);
  if (q.isPending) return <Loading />;
  if (!q.data) return <Failed q={q} />;
  return <Form key={me.username} me={me} saved={q.data} onDone={onDone} />;
}
