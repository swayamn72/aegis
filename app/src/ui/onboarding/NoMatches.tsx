import {useQueries, useQuery} from '@tanstack/react-query';
import {router} from 'expo-router';
import {View} from 'react-native';
import {gameName} from '@/lib/format';
import {goalKinds, useOnboarding, type Goal} from '@/lib/onboarding';
import {browseQuery, gamesQuery} from '@/lib/queries';
import type {Kind} from '@/lib/types';
import {Button, T} from '@/ui/kit';
import {Mascot} from '@/ui/mascot/Mascot';
import {color} from '@/ui/theme';
import {goalOf, goals} from './content';

/** An empty directory that offers only the lists that really have someone in them. */
export function NoMatches({kind, game, onAllGames}: {kind: Kind; game: string; onAllGames: () => void}) {
  const {companion} = useOnboarding().picks;
  const games = useQuery(gamesQuery);
  const goal = goalOf(kind);
  const others = goalKinds.filter((k): k is Goal => k !== goal);
  const found = useQueries({queries: [browseQuery(kind, ''), ...others.map(k => browseQuery(k, game))]});
  const has = (i: number) => !!found[i].data?.coaches.length;
  const pick = others.filter((_, i) => has(i + 1));
  const any = (game && has(0)) || pick.length > 0, name = gameName(game, games.data);
  return (
    <View style={{alignItems: 'center', gap: 10, paddingTop: 28, paddingBottom: 48, paddingHorizontal: 20}}>
      <Mascot who={companion ?? goals[goal].buddy} size={150} mood="wave" />
      <T v="title" style={{textAlign: 'center'}}>{kind === 'monthly_plan' ? 'No monthly plans' : goals[goal].none}{name ? ` for ${name}` : ''} yet</T>
      <T tint={color.muted} style={{textAlign: 'center'}}>{any ? 'You can still find someone to play or train with.' : 'Try another game, or check back soon.'}</T>
      <View style={{alignSelf: 'stretch', gap: 10, marginTop: 10}}>
        {!!game && has(0) && <Button title="Show all games" onPress={onAllGames} />}
        {pick.map((k, i) => <Button key={k} outline={i > 0 || (!!game && has(0))} title={goals[k].title} onPress={() => router.setParams({kind: k} as object)} />)}
      </View>
    </View>
  );
}
