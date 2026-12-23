import {infiniteQueryOptions, queryOptions, useQuery} from '@tanstack/react-query';
import {router, type Href} from 'expo-router';
import {useSyncExternalStore} from 'react';
import {ApiError, api} from './api';
import {nowSeconds} from './format';
import {client, useMe} from './queries';
import {cardQuery, invitesQuery, ranks, refreshTeam, roles, teamChatsQuery, times, title as cap} from './teammates';

export type PostKind = 'need_player' | 'need_team';
export type Post = {
  id: string; tag: string; kind: PostKind; game: string; slug?: string; roles: string[]; rankBand: string; times: number;
  headline?: string; schedule?: string; note?: string; created: number; expires?: number; public?: boolean;
};
type Cursor = {created: number; id: string};
type FeedPage = {posts: Post[]; next?: Cursor | null};

export const kinds: Record<PostKind, string> = {need_player: 'Find a team', need_team: 'Find players'};
export {cap, ranks, roles, times};
export const MAX_POSTS = 2;

export const playTimes = (mask: number) => times.filter((_, i) => mask & (1 << i)).join(', ');
export const rolesAndRank = (p: Pick<Post, 'roles' | 'rankBand'>) => p.roles.map(cap).join(', ') + ' · ' + cap(p.rankBand) + ' rank';
export const postTitle = (p: Post) => p.headline || (p.roles.map(cap).join(' / ') || 'Player') + (p.kind === 'need_team' ? ' looking for a team' : ' needed');
export const inviting = (p: Post) => p.kind === 'need_team';
export function expiry(at: number) {
  const left = at - nowSeconds();
  // The limit covers a phone clock slightly behind the server.
  const [count, unit] = left > 82800 ? [Math.min(14, Math.ceil(left / 86400)), 'day'] : [Math.max(1, Math.ceil(left / 3600)), 'hour'];
  return `Expires in ${count} ${unit}${count === 1 ? '' : 's'}`;
}
/** The server refuses control characters, which pasted text often carries. */
export const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ');
export const paragraphs = (s: string) => s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]+/g, ' ');

export type Filters = {kind: PostKind; game: string; role: string; rank: string};
let filters: Filters = {kind: 'need_player', game: '', role: '', rank: ''};
const listeners = new Set<() => void>();
const current = () => filters;
export function setFilters(next: Partial<Filters>) {
  filters = {...filters, ...next};
  listeners.forEach(tell => tell());
}
export const useFilters = () => useSyncExternalStore(tell => {
  listeners.add(tell);
  return () => {listeners.delete(tell);};
}, current, current);
export const fits = (p: Post, f: Filters) => p.kind === f.kind && (!f.role || p.roles.includes(f.role)) && (!f.rank || p.rankBand === f.rank);

const publicPosts = async (game: string) => (await api<{posts: Post[]}>('explore_posts', {game})).posts.map(p => ({...p, public: true}));
/** Kept under ['browse'] so pulling to refresh on Explore covers it. */
export const latestQuery = (game: string) => queryOptions({queryKey: ['browse', 'posts', game], queryFn: () => publicPosts(game)});
/** The full board needs an account and one game. Everything else shows the newest public posts. */
export const wholeBoard = (f: Filters, signedIn: boolean) => signedIn && !!f.game;
export const feedQuery = (f: Filters, signedIn: boolean) => infiniteQueryOptions({
  queryKey: ['recruit', 'feed', ...(wholeBoard(f, signedIn) ? [f.game, f.kind, f.role] : ['public', f.game])],
  queryFn: async ({pageParam}): Promise<FeedPage> => wholeBoard(f, signedIn)
    ? api('team_posts', {kind: f.kind, game: f.game, ...(f.role && {role: f.role}), ...(pageParam && {after: pageParam})})
    : {posts: await publicPosts(f.game)},
  initialPageParam: null as Cursor | null,
  getNextPageParam: page => page.next ?? undefined,
});
/** The same call and key as the teammates area, which reads fewer fields. */
export const myPostsQuery = queryOptions({queryKey: ['team', 'own-posts'], queryFn: async () => (await api<{posts: Post[]}>('team_my_posts')).posts});

const postKey = (id: string) => ['tryout', id];
/** There is no call for a single post, so lists hand it over and a cold link searches the public ones. */
export const postQuery = (id: string, game = '') => queryOptions({
  queryKey: postKey(id), staleTime: Infinity,
  queryFn: async () => {
    const found = (await publicPosts(game)).find(p => p.id === id);
    if (!found) throw new ApiError('It may have been closed or expired.', 404);
    return found;
  },
});
const go = (pathname: string, params: Record<string, string> = {}) => router.push({pathname, params} as unknown as Href);
const keep = (p: Post) => {
  client.setQueryData(postKey(p.id), p);
  return {id: p.id, game: p.slug ?? ''};
};
export const openPost = (p: Post) => go('/recruit/[id]', keep(p));
export const openApply = (p: Post) => go('/recruit/apply', keep(p));
export const visit = (pathname: string, params?: Record<string, string>) => go(pathname, params);

export function recruitChanged() {
  void client.invalidateQueries({queryKey: ['recruit']});
  void client.invalidateQueries({queryKey: ['browse', 'posts']});
  void refreshTeam();
}

/** Where this player stands with someone: the server allows one open request or chat per pair. */
export function useRelation(tag: string) {
  const me = useMe().data;
  const on = {enabled: !!me};
  const invites = useQuery({...invitesQuery, ...on}), threads = useQuery({...teamChatsQuery, ...on}), card = useQuery({...cardQuery, ...on});
  return {
    me, own: me?.username === tag, cardVisible: !!card.data?.card?.visible,
    loading: !!me && (invites.isPending || threads.isPending || card.isPending),
    chat: threads.data?.find(t => t.tag === tag),
    incoming: invites.data?.incoming.some(i => i.tag === tag), outgoing: invites.data?.outgoing.some(i => i.tag === tag),
  };
}
