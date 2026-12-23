import {useMutation, useQuery} from '@tanstack/react-query';
import {Stack, router} from 'expo-router';
import {useState} from 'react';
import {ScrollView, View} from 'react-native';
import {gamesQuery, useMe} from '@/lib/queries';
import {
  cardGame, cardQuery, countFilters, filterMatches, invitesQuery, joinTimes, maskTimes, matchesQuery, openCard, openConnect, openFilters, openRequests,
  refreshTeam, roleRank, saveCard, setFilters, title, useFilters,
} from '@/lib/teammates';
import {usePull} from '@/ui/Screen';
import {Bone, Button, Icon, Notice, Problem, T, Tap} from '@/ui/kit';
import {Deck} from '@/ui/teammates/Deck';
import {Glyph, Private} from '@/ui/teammates/parts';
import {color, edge, font} from '@/ui/theme';

export default function Teammates() {
  const me = useMe();
  const mine = useQuery({...cardQuery, enabled: !!me.data});
  const games = useQuery(gamesQuery).data;
  const card = mine.data?.card;
  const inactive = !!card && !!games && !games.some(g => g.slug === card.game);
  const ready = !!card?.visible && !inactive;
  const matches = useQuery({...matchesQuery, enabled: !!me.data && ready});
  const invites = useQuery({...invitesQuery, enabled: !!me.data});
  const filters = useFilters();
  const [skipped, setSkipped] = useState<string[]>([]);
  const refresh = usePull(refreshTeam);
  const show = useMutation({mutationFn: () => card ? saveCard({...card, visible: true}) : Promise.resolve()});

  const all = matches.data ?? [];
  const found = filterMatches(all, filters);
  const people = found.filter(p => !skipped.includes(p.tag));
  const active = countFilters(filters);
  const left = invites.data?.remaining;
  const incoming = invites.data?.incoming.length ?? 0;

  function results() {
    if (mine.isPending || (ready && matches.isPending)) return <><Bone height={76} /><Bone height={380} style={{borderRadius: 24}} /></>;
    if (mine.isError && !mine.data) return <Notice title="Couldn’t load your card" text={mine.error.message} action="Try again" onPress={() => void mine.refetch()} />;
    if (!card) return <Notice title="Create your player card" text="Tell players your game, role and play times. Then we can suggest people who fit." action="Create card" onPress={openCard} />;
    if (inactive) return <Notice title="Choose another game" text="The game on your card is unavailable right now." action="Edit card" onPress={openCard} />;
    if (!card.visible) return (
      <Notice title="Your card is hidden" text="Show it to see matches. Signed-in players will be able to find you.">
        <Button title="Show my card" busy={show.isPending} onPress={() => show.mutate()} style={{marginTop: 8, paddingHorizontal: 28}} />
        <Problem text={show.error?.message} />
      </Notice>
    );
    if (matches.isError && !matches.data) return <Notice title="Couldn’t load players" text={matches.error.message} action="Try again" onPress={() => void matches.refetch()} />;
    if (!all.length) return <Notice title="No matches yet" text="New players join every day. Check back later." action="Refresh" onPress={() => void matches.refetch()} />;
    if (!found.length) return <Notice title="No one fits these filters" action="Clear filters" onPress={() => setFilters({})} />;
    if (!people.length) return <Notice title="That’s everyone for now" text="You’ve been through all your matches." action="See skipped players" onPress={() => setSkipped([])} />;
    return <>
      <Deck people={people} canConnect={left !== 0} onSkip={tag => setSkipped(now => [...now, tag])}
        onConnect={p => openConnect({tag: p.tag, detail: [cardGame(card, games), title(p.role)].join(' · ')})} />
      {left === 0 ? <T v="small" style={{textAlign: 'center'}}>You’ve used your 5 requests. Each one comes back after 24 hours.</T>
        : <View style={{alignItems: 'center'}}><Private text={(left === undefined ? '' : `${left} of 5 requests left. `) + 'Chat opens after they accept.'} /></View>}
    </>;
  }

  if (me.isSuccess && !me.data) return <><Stack.Screen options={{title: 'Find teammates'}} />
    <Notice title="Find your next teammate" text="Sign in to meet players who share your game, rank and play times." action="Sign in" onPress={() => router.push('/sign-in')} /></>;
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" refreshControl={refresh} contentContainerStyle={{paddingHorizontal: edge, paddingTop: 8, paddingBottom: 40, gap: 14}}>
      {/* A full-width back swipe would fight with swiping cards. */}
      <Stack.Screen options={{title: 'Find teammates', fullScreenGestureEnabled: false}} />
      {incoming > 0 && <Tap onPress={openRequests} style={{flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44}}>
        <Glyph name="add" tint={color.yellow} /><T tint={color.yellow} style={{flex: 1, fontFamily: font.semi}}>{incoming === 1 ? '1 player wants to team up' : incoming + ' players want to team up'}</T>
        <Icon name="right" size={18} tint={color.yellow} />
      </Tap>}
      {card && <Tap onPress={openCard} accessibilityLabel="Edit your player card"
        style={{flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: color.surface, borderRadius: 16, borderCurve: 'continuous', padding: 14}}>
        <View style={{flex: 1, gap: 2}}>
          <T numberOfLines={1} style={{fontFamily: font.semi}}>{cardGame(card, games)} · {roleRank(card)}</T>
          <T v="small" numberOfLines={1}>{[joinTimes(maskTimes(card.times)), title(card.vibe), card.voice ? 'Voice' : 'No voice'].join(' · ')}</T>
        </View>
        <Glyph name="edit" size={20} tint={color.yellow} />
      </Tap>}
      {ready && all.length > 0 && <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12}}>
        <T v="small">{people.length} {people.length === 1 ? 'player' : 'players'} to see</T>
        <View style={{flexDirection: 'row', gap: 18}}>
          {skipped.length > 0 && <Tap onPress={() => setSkipped(now => now.slice(0, -1))} accessibilityLabel="Undo skip" style={{flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44}}>
            <Glyph name="undo" size={20} /><T style={{fontFamily: font.semi}}>Undo</T></Tap>}
          <Tap onPress={openFilters} accessibilityLabel={active ? `Filters, ${active} on` : 'Filters'} style={{flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44}}>
            <Glyph name="sliders" size={20} tint={active ? color.yellow : color.ivory} /><T tint={active ? color.yellow : color.ivory} style={{fontFamily: font.semi}}>{active ? `Filters (${active})` : 'Filters'}</T></Tap>
        </View>
      </View>}
      {results()}
    </ScrollView>
  );
}
