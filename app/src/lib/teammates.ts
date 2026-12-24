import {characters} from '@/ui/mascot/characters';
import {queryOptions} from '@tanstack/react-query';
import {router, type Href} from 'expo-router';
import {useSyncExternalStore} from 'react';
import {api} from './api';
import {gameName, mascotFor} from './format';
import {client} from './queries';
import type {Game} from './types';

export const roles = ['entry', 'support', 'flex', 'shotcaller'];
export const ranks = ['new', 'mid', 'high', 'top'];
export const vibes = ['casual', 'focused', 'competitive'];
export const times = ['Mornings', 'Afternoons', 'Evenings', 'Late'];
export const sites = {instagram: 'Instagram', youtube: 'YouTube', twitch: 'Twitch', x: 'X'} as const;
export type Site = keyof typeof sites;

type Style = {role: string; rankBand: string; times: number; vibe: string; voice: boolean};
export type Card = Style & {
  game: string; mascot: string; visible: boolean; achievements?: string[]; links?: Partial<Record<Site, string>>;
  preferredRole?: string | null; language?: string | null; region?: string | null;
};
export type Points = {rank: number; time: number; role: number; vibe: number; language: number; voice: number; region: number};
export type Match = Style & {tag: string; score: number; points?: Points; reasons: string[]};
export type Player = Style & {tag: string; game: string; achievements: string[]; links: Partial<Record<Site, string>>};
export type Invite = Partial<Style> & {id: string; tag: string; note: string; postId?: string; post?: {roles: string[]; rankBand: string}};
export type Invites = {incoming: Invite[]; outgoing: Invite[]; remaining: number};
export type TeamChat = {id: string; tag: string; at: number; text?: string | null; unread: boolean};
type OwnPost = {id: string; game: string; kind: 'need_player' | 'need_team'; headline?: string};

// Every key starts with 'team', so one invalidation refreshes the whole area.
export const cardQuery = queryOptions({
  queryKey: ['team', 'card'],
  queryFn: () => api<{card: Card | null; matchingOptions: {languages: string[]; regions: string[]}}>('team_card_get'),
});
export const matchesQuery = queryOptions({
  queryKey: ['team', 'matches'], queryFn: async () => (await api<{matches: Match[]}>('team_matches')).matches,
});
export const invitesQuery = queryOptions({queryKey: ['team', 'invites'], queryFn: () => api<Invites>('team_invites')});
export const teamChatsQuery = queryOptions({
  queryKey: ['team', 'chats'], queryFn: async () => (await api<{chats: TeamChat[]}>('team_chats')).chats,
});
export const ownPostsQuery = queryOptions({
  queryKey: ['team', 'own-posts'], queryFn: async () => (await api<{posts: OwnPost[]}>('team_my_posts')).posts,
});
export const playerQuery = (tag: string) => queryOptions({
  queryKey: ['team', 'player', tag.toLowerCase()], queryFn: async () => (await api<{profile: Player}>('team_profile', {tag})).profile,
});
export const refreshTeam = () => Promise.all([
  client.invalidateQueries({queryKey: ['team']}), client.invalidateQueries({queryKey: ['me']}),
]);

export async function saveCard(card: Card) {
  await api('team_card_save', card);
  client.setQueryData(cardQuery.queryKey, old => old && {...old, card});
  void refreshTeam();
}
/** The server still stores a card mascot. The app shows everyone by username. */
export const cardMascot = (username: string) => {
  return (['blue', 'orange', 'red', 'yellow'] as const)[characters.indexOf(mascotFor(username)) % 4];
};

export const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export function joinTimes(labels: string[]) {
  const parts = labels.map((label, i) => i ? label.toLowerCase() : label);
  return parts.length < 3 ? parts.join(' & ') : parts.slice(0, -1).join(', ') + ' & ' + parts[parts.length - 1];
}
export const maskTimes = (mask: number) => times.filter((_, i) => mask & (1 << i));
export const sharedTimes = (m: Match) => joinTimes(times.filter(t => m.reasons.includes(t)));
export const roleRank = (p: Partial<Style>) => [p.role && title(p.role), p.rankBand && title(p.rankBand) + ' rank'].filter(Boolean).join(' · ');
export const cardGame = (card: Card, games: Game[] = []) => gameName(card.game, games) || card.game;
export function ago(at: number) {
  const age = Date.now() / 1000 - at;
  if (age < 60) return 'Just now';
  if (age < 3600) return Math.floor(age / 60) + 'm ago';
  if (age < 86400) return Math.floor(age / 3600) + 'h ago';
  return Math.floor(age / 86400) + 'd ago';
}
export const oneLine = (text: string, max: number) => [...text].length <= max && !/[\p{Cc}\u2028\u2029]/u.test(text);

/** Same rules as the server, so only plain profile links are saved or opened. */
export function profileUrl(site: Site, url?: string) {
  if (!url || url.length > 256 || /[^\x21-\x7e]/.test(url)) return null;
  const match = /^https?:\/\/(?:www\.|m\.)?([^/]+)\/(.+?)\/?$/i.exec(url);
  if (!match) return null;
  const host = match[1].toLowerCase(), path = match[2];
  const domain = {instagram: 'instagram.com', youtube: 'youtube.com', twitch: 'twitch.tv', x: 'x.com'}[site];
  if (host !== domain && !(site === 'x' && host === 'twitter.com')) return null;
  const handle = site === 'youtube' ? /^(?:@|c\/|channel\/|user\/)(.+)$/.exec(path)?.[1] : path;
  if (!handle || !/^[a-z0-9_.-]+$/i.test(handle) || !/[a-z0-9_]/i.test(handle)) return null;
  const canonical = `https://${domain}/${path}`;
  return canonical.length <= 256 ? canonical : null;
}

/** Never pair a score with a card that has changed since it was scored. */
export function currentMatch(p: Player, matches: Match[] = []) {
  const m = matches.find(x => x.tag === p.tag);
  return m && (['role', 'rankBand', 'vibe', 'voice', 'times'] as const).every(k => m[k] === p[k]) ? m : undefined;
}

export type Filters = {role?: string; rankBand?: string; shared?: string; vibe?: string; voice?: boolean; language?: boolean; region?: boolean};
let filters: Filters = {};
const listeners = new Set<() => void>();
export function setFilters(next: Filters) {
  filters = next;
  listeners.forEach(tell => tell());
}
const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => {listeners.delete(tell);};
};
export const useFilters = () => useSyncExternalStore(subscribe, () => filters, () => filters);
export const countFilters = (f: Filters) => Object.values(f).filter(Boolean).length;
export const filterMatches = (list: Match[], f: Filters) => list.filter(p =>
  (!f.role || p.role === f.role) && (!f.rankBand || p.rankBand === f.rankBand) && (!f.shared || p.reasons.includes(f.shared)) &&
  (!f.vibe || p.vibe === f.vibe) && (!f.voice || p.voice) && (!f.language || !!p.points?.language) && (!f.region || !!p.points?.region));

const go = (pathname: string, params?: Record<string, string | undefined>) => router.push({pathname, params} as Href);
export const openTeammates = () => go('/teammates');
export const openCard = () => go('/teammates/card');
export const openFilters = () => go('/teammates/filters');
export const openRequests = () => go('/teammates/requests');
export const openTeamChat = (id: string, tag: string) => go('/teammates/chat/[id]', {id, tag});
/** Pass a tryout as well when the profile or request is about one. */
export type Tryout = {post?: string; kind?: string};
export const openPlayer = (tag: string, tryout: Tryout = {}) => go('/teammates/player/[tag]', {tag, ...tryout});
export const openConnect = (p: {tag: string; detail?: string} & Tryout) => go('/teammates/connect', p);
export const openSafety = (p: {name: string; tag?: string; requestId?: string; blocked?: string; leave?: string}) => go('/teammates/safety', p);
export const leave = (fallback = '/teammates') => router.canGoBack() ? router.back() : router.replace(fallback as Href);
