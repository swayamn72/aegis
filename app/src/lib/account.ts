import {infiniteQueryOptions, queryOptions} from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import {Alert, Platform, Share} from 'react-native';
import {API_URL, ApiError, api} from './api';
import type {Character} from '@/ui/mascot/characters';
import {client} from './queries';

export type News = {unseen: number; notices: {id: string; kind: string; coach: string; tag: string; created: number; seen: boolean}[]};
export type Recovery = {remaining: number; google: {linked: true; passwordSet: boolean} | null};
export type Device = {family: string; label: string; created: number; lastUsed: number; current: boolean};
export type Blocked = {id: string; username: string; created: number};
export type Decision = {id: number; at: number; kind: string; reason: string; role: string};
export type PlayerProfile = {
  username: string; mascot: Character; games: {slug: string; rank: string}[];
  catalog: {slug: string; name: string; ranks: string[]; hidden?: boolean}[];
};

export const noticesQuery = queryOptions({queryKey: ['notices'], queryFn: () => api<News>('notices')});
export const recoveryQuery = queryOptions({queryKey: ['recovery'], queryFn: () => api<Recovery>('recovery_status')});
export const googleQuery = queryOptions({queryKey: ['google'], queryFn: async () => (await api<{google: boolean}>('google_options')).google});
export const devicesQuery = queryOptions({queryKey: ['devices'], staleTime: 0, queryFn: async () => (await api<{devices: Device[]}>('devices')).devices});
export const playerProfileQuery = queryOptions({queryKey: ['player_profile'], queryFn: () => api<PlayerProfile>('player_profile')});
export const blocksQuery = infiniteQueryOptions({
  queryKey: ['blocks'],
  queryFn: ({pageParam}) => api<{blocks: Blocked[]; next?: string | null}>('blocks', pageParam ? {after: pageParam} : {}),
  initialPageParam: '' as string, getNextPageParam: page => page.next || undefined,
});
export const decisionsQuery = (username: string) => infiniteQueryOptions({
  queryKey: ['decisions', username],
  queryFn: ({pageParam}) => api<{decisions: Decision[]; next?: number | null}>('support_decisions', {username, ...(pageParam && {before: pageParam})}),
  initialPageParam: 0, getNextPageParam: page => page.next || undefined,
});

/** A block changes who appears almost everywhere. */
export function blocksChanged() {
  for (const key of ['blocks', 'browse', 'directory', 'detail', 'chat']) void client.invalidateQueries({queryKey: [key]});
}

const titles: Record<string, string> = {
  pro_rejected: 'Pro status declined or removed', listing_hidden: 'Coach profile hidden',
  'report_upheld:reporter': 'Your report was upheld', 'report_dismissed:reporter': 'Your report was dismissed',
  'report_upheld:subject': 'A booking problem reported about you was upheld',
  'report_dismissed:subject': 'A booking problem reported about you was dismissed',
};
const why: Record<string, string> = {
  proof: 'We couldn’t confirm the proof provided.', profile: 'Some profile details need to be corrected.',
  conduct: 'The conduct broke our community rules.', booking: 'The booking terms weren’t met.',
  insufficient: 'There wasn’t enough evidence to uphold the report.',
};
export const decisionTitle = (d: Decision) => titles[d.kind] ?? titles[d.kind + ':' + d.role] ?? 'Staff decision';
export const decisionReason = (d: Decision) => why[d.reason] ?? 'We can’t share further details about this decision.';

const full = new Intl.DateTimeFormat('en-IN', {day: 'numeric', month: 'short', year: 'numeric'});
export const fullDate = (s: number) => full.format(s * 1000);

const recent = new Intl.DateTimeFormat('en-IN', {day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'});
export const lastUsed = (s: number) => recent.format(s * 1000);

export const openPage = (page: string) => void WebBrowser.openBrowserAsync(API_URL + '/' + page + '.html').catch(() => {});

/** The browser build is only for tests and has no alerts. */
export function confirm(title: string, text: string, action: string, go: () => void) {
  if (Platform.OS === 'web') go();
  else Alert.alert(title, text, [{text: 'Not now', style: 'cancel'}, {text: action, style: 'destructive', onPress: go}]);
}

export const recoveryText = (username: string, codes: string[]) =>
  ['Aegis recovery codes for @' + username, '', ...codes, '', 'If you forget your password, one code lets you back in. Each code works once.',
    'Keep these codes private. Creating new codes cancels this set.'].join('\n');

// The share sheet carries text, so each part stays small. A failed page keeps its cursor.
const PART = 150_000, ANDROID_MAX = 400_000;
export type ExportPart = {number: number; after: unknown; size: number; pages: number; done: boolean; data: Record<string, any>};
export const exportPart = (number = 1, after: unknown = null): ExportPart => ({number, after, size: 0, pages: 0, done: false, data: {}});

/** Collects one part and opens the share sheet. Returns the part to use for the next tap. */
export async function shareExport(username: string, part: ExportPart, progress: (page: number) => void): Promise<{part: ExportPart; shared: boolean}> {
  while (!part.done) {
    progress(part.pages + 1);
    const {next, ...page} = await api<Record<string, any>>('export', {username, after: part.after});
    for (const [key, value] of Object.entries(page)) {
      if (!Array.isArray(value)) part.data[key] ??= value;
      else part.data[key] = [...(part.data[key] ?? []), ...value];
    }
    part.size += JSON.stringify(page).length;
    part.pages++;
    part.after = next;
    part.done = !next || part.size >= PART;
  }
  const message = JSON.stringify(part.data);
  if (Platform.OS === 'android' && message.length > ANDROID_MAX) throw new ApiError('This part is too big for Android’s share sheet. Download your data from the Aegis website instead.');
  const result = await Share.share({message, title: part.number === 1 && !part.after ? 'aegis-marketplace.json' : `aegis-marketplace-${part.number}.json`});
  if (result?.action === Share.dismissedAction) return {part, shared: false};
  return {part: part.after ? exportPart(part.number + 1, part.after) : exportPart(), shared: true};
}
