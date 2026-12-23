import {useQueries} from '@tanstack/react-query';
import type {Goal, Picks} from '@/lib/onboarding';
import {browseQuery} from '@/lib/queries';
import {goals, pickedGame} from './content';

export type Plan = {kind: Goal; game: string; action: string; note: string; open: boolean};

/**
 * The best place to send a player, checked against what is really listed.
 * While loading or offline it is simply what they asked for.
 */
export function usePlan(goal: Goal | null, game: string, gameName: string, enabled: boolean): Plan | null {
  const other = goal ? goals[goal].other.kind : 'session';
  const kind = goal ?? 'session';
  const tries: [Goal, string][] = [[kind, game], [other, game], [kind, ''], [other, '']];
  const found = useQueries({queries: tries.slice(0, game ? 4 : 2).map(([k, g]) => ({...browseQuery(k, g), enabled}))});
  if (!goal) return null;
  const info = goals[goal];
  const asked = {kind: goal, game, action: 'See my picks', note: '', open: false};
  const first = found[0].data;
  if (!first) return asked;
  const count = first.coaches.length;
  if (count) return {...asked, open: true, note: `${count}${first.next ? '+' : ''} ${info.people[count === 1 && !first.next ? 0 : 1]}`};
  const best = found.findIndex(q => !!q.data?.coaches.length);
  const none = `${info.none} for ${game ? pickedGame({game, gameName}) : 'any game'} yet. `;
  if (best < 0) return {...asked, note: found.every(q => q.data) ? none + 'Have a look around while more people join.' : none, action: 'Look around'};
  const [k, g] = tries[best];
  if (g !== game) return {kind: k, game: g, open: false, note: none + 'Other games have people ready to help.', action: 'See all games'};
  return {kind: k, game: g, open: false, note: none + info.other.text, action: info.other.action};
}
