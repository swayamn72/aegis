import {QueryClient, infiniteQueryOptions, queryOptions, useQuery} from '@tanstack/react-query';
import {ApiError, api} from './api';
import type {Booking, Detail, Game, Kind, Me, Page} from './types';

export const client = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 30 * 60_000,
      retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
    },
  },
});

export const meQuery = queryOptions({queryKey: ['me'], queryFn: () => api<Me | null>('me')});
export const gamesQuery = queryOptions({
  queryKey: ['games'], staleTime: 60 * 60_000,
  queryFn: async () => (await api<{games: Game[]}>('games')).games.filter(g => g.slug !== 'other'),
});
export const browseQuery = (kind: Kind, game = '') => queryOptions({
  queryKey: ['browse', kind, game],
  queryFn: () => api<Page>('browse', {kind, limit: 12, ...(game && {game})}),
});
export const directoryQuery = (kind: Kind, game = '') => infiniteQueryOptions({
  queryKey: ['directory', kind, game],
  queryFn: ({pageParam}) => api<Page>('browse', {kind, limit: 20, ...(game && {game}), ...(pageParam && {cursor: pageParam})}),
  initialPageParam: '' as string,
  getNextPageParam: page => page.next || undefined,
});
export const detailQuery = (coachId: string) => queryOptions({
  queryKey: ['detail', coachId], queryFn: () => api<Detail>('detail', {coachId}),
});
export const bookingsQuery = infiniteQueryOptions({
  queryKey: ['mine'],
  queryFn: ({pageParam}) => api<{requests: Booking[]; next?: string | null}>('mine', pageParam ? {cursor: pageParam} : {}),
  initialPageParam: '' as string,
  getNextPageParam: page => page.next || undefined,
});

export const useMe = () => useQuery(meQuery);

/** Drop everything the previous account could see, then show the new one at once. */
export function accountChanged(me: Me | null) {
  client.removeQueries({predicate: q => q.queryKey[0] !== 'games' && q.queryKey[0] !== 'me'});
  // An answer still on its way belongs to the previous account.
  void client.cancelQueries({queryKey: ['me']});
  client.setQueryData(meQuery.queryKey, me);
  // The sign-in reply lacks presentation hints such as the mascot.
  if (me) void client.invalidateQueries({queryKey: ['me']});
}
