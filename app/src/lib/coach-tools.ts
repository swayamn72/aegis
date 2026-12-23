import {queryOptions, useMutation} from '@tanstack/react-query';
import {useSyncExternalStore} from 'react';
import {api} from './api';
import {clock, day, nowSeconds} from './format';
import {haptic} from './haptics';
import {client} from './queries';
import type {Booking, Fees, Kind, Offer} from './types';

export type SellerProfile = {
  id: string; tag: string; status: 'pending' | 'approved' | 'rejected'; pro_status: 'none' | 'pending' | 'approved' | 'rejected';
  game: string; language: string; specialty: string; bio: string; achievement: string; proof?: string; slots: number[];
  booking_mode: 'instant' | 'approve_first'; max_per_day: number | null; max_per_week: number | null; max_active_orders: number | null;
  review_count: number; rating_sum: number;
};
export type SellerOffer = Offer & {active: boolean; focus: string[]};
export type SellerRequest = Booking & {
  seller_fee?: number; paid_request?: boolean; paid?: number; playerReviewCount?: number; playerRating?: string | null;
  problem?: {respondedAt?: number | null} | null;
};
export type Seller = {
  application: SellerProfile | null; accountVerified: boolean; profileOwner: string; profileRevision: string;
  offers: SellerOffer[]; afterOffer?: string | null; requests: SellerRequest[]; next?: string | null; nextOpen?: number | null;
  fees: Fees; payments?: string; kyc?: string | null; strikeWarning?: boolean;
};
type Totals = {held: number; paid: number; returned: number};
export type Earnings = {totals?: {recent: Totals; all: Totals}};

export const sellerQuery = queryOptions({
  queryKey: ['mine', 'seller'],
  queryFn: async () => {
    const data = await api<Seller>('mine', {dashboard: true});
    // Offers come in pages of 24. Counts and limits need all of them.
    for (let n = 0; data.afterOffer && n < 20; n++) {
      const page = await api<Seller>('mine', {afterOffer: data.afterOffer});
      data.offers.push(...page.offers);
      data.afterOffer = page.afterOffer;
    }
    return data;
  },
});
export const earningsQuery = queryOptions({queryKey: ['mine', 'earnings'], queryFn: () => api<Earnings>('earnings')});

export async function refreshSeller() {
  void client.invalidateQueries({queryKey: ['browse']});
  void client.invalidateQueries({queryKey: ['directory']});
  void client.invalidateQueries({queryKey: ['detail']});
  await client.invalidateQueries({queryKey: ['mine']});
}
export const useSellerAction = <R = any>(action: string) => useMutation<R, Error, object>({
  mutationFn: input => api<R>(action, input),
  onSuccess: () => haptic.success(), onError: () => haptic.error(), onSettled: refreshSeller,
});

export const LIMITS = {game: 40, language: 40, specialty: 60, bio: 400, achievement: 160} as const;
export type TextField = keyof typeof LIMITS;
export const FIELDS = Object.keys(LIMITS) as TextField[];
export const LABELS: Record<TextField, string> = {
  game: 'Game', language: 'Language', specialty: 'Specialty', bio: 'About you', achievement: 'Best achievement',
};
/** The server trims, then counts code points. */
export const size = (text: string) => [...text.trim()].length;

export const KINDS: Record<Kind, {name: string; hint: string}> = {
  session: {name: 'Coaching session', hint: 'Live one-hour coaching'},
  weekly_plan: {name: 'Weekly plan', hint: 'Several sessions close together'},
  monthly_plan: {name: 'Monthly plan', hint: 'Sessions spread over weeks'},
  gameplay_review: {name: 'Gameplay review', hint: 'Feedback on a recording, no time needed'},
  match_pack: {name: 'Match pack', hint: 'Play matches together'},
};
export const FORMATS = ['solo', 'duo', 'squad', 'team'];
export const FOCUSES: Record<string, string> = {
  aim: 'Aim', positioning: 'Positioning', game_sense: 'Game sense', communication: 'Communication', mindset: 'Mindset', vod_review: 'VOD review',
};
export const MAX_ACTIVE = 12;
export const capital = (s: string) => s && s[0].toUpperCase() + s.slice(1);
export const unitNoun = (kind: Kind) => kind === 'match_pack' ? 'match' : kind === 'gameplay_review' ? 'review' : 'session';
export const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : noun === 'match' ? 'es' : 's'}`;
export type OfferForm = {
  kind: Kind; title: string; game: string; format: string; units: number; price: string; valid_days: string;
  turnaround_days: number; focus: string[]; description: string; active: boolean;
};

export const HOUR = 3600, HORIZON = 90 * 86400, MAX_SLOTS = 900;
type Held = Pick<SellerRequest, 'status' | 'slot'>[];
/** The booking holding any part of the hour from this start, as coach or as player. */
export const holding = (requests: Held, slot: number) =>
  requests.find(r => (r.status === 'accepted' || r.status === 'pending') && r.slot != null && Math.abs(r.slot - slot) < HOUR);
export type Times = {base: number[]; slots: number[]};
/** Put this phone's edits on top of the times that are published right now. */
export function rebase(published: number[], edit: Times | undefined, now: number) {
  const live = published.filter(s => s > now);
  if (!edit) return live;
  const base = new Set(edit.base), kept = new Set(edit.slots);
  const next = live.filter(s => kept.has(s) || !base.has(s));
  for (const s of edit.slots) if (!base.has(s) && s > now && !next.some(n => Math.abs(n - s) < HOUR)) next.push(s);
  return next.sort((a, b) => a - b);
}
export function changes(published: number[], slots: number[], now: number) {
  const live = published.filter(s => s > now), before = new Set(live), after = new Set(slots);
  return slots.filter(s => !before.has(s)).length + live.filter(s => !after.has(s)).length;
}
/** Why a start can't be offered, in plain language. */
export function blocked(slots: number[], requests: Held, slot: number, now: number) {
  if (slot <= now) return 'That time has passed.';
  if (slot > now + HORIZON) return 'You can open times up to 90 days ahead.';
  if (holding(requests, slot)) return 'You already have a booking then.';
  const near = slots.find(s => Math.abs(s - slot) < HOUR);
  if (near !== undefined) return `Leave an hour between starts. ${clock(near)} is already open.`;
  return slots.length >= MAX_SLOTS ? 'You can open up to 900 times.' : '';
}
/** A local wall-clock time, or null when a clock change skips it. */
export function localStart(dayMs: number, hour: number, minute: number) {
  const d = new Date(dayMs);
  const at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, minute);
  return at.getHours() === hour && at.getMinutes() === minute ? at.getTime() / 1000 : null;
}
export function dayAfter(dayMs: number, days: number) {
  const d = new Date(dayMs);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
}
export const today = () => dayAfter(Date.now(), 0);
export const onDay = (slots: number[], dayMs: number) => {
  const from = dayMs / 1000, to = dayAfter(dayMs, 1) / 1000;
  return slots.filter(s => s >= from && s < to);
};
/** Copy one day's starts to the chosen weekdays (0 is Sunday) over the next weeks. */
export function repeat(slots: number[], requests: Held, dayMs: number, weekdays: number[], weeks: number, now: number) {
  const next = [...slots], source = onDay(slots, dayMs).map(s => new Date(s * 1000));
  let added = 0, skipped = 0;
  for (let i = 1; i <= weeks * 7; i++) {
    const target = dayAfter(dayMs, i);
    if (!weekdays.includes(new Date(target).getDay()) || target / 1000 > now + HORIZON) continue;
    for (const s of source) {
      const at = localStart(target, s.getHours(), s.getMinutes());
      if (at !== null && next.includes(at)) continue;
      if (at === null || blocked(next, requests, at, now)) skipped++;
      else {
        next.push(at);
        added++;
      }
    }
  }
  return {slots: next.sort((a, b) => a - b), added, skipped};
}

export const nextOpening = (s?: number | null) => s ? `Next open · ${day(s)}, ${clock(s)}` : 'No open times';
/** A free request also ends when its start time comes. */
export const answerBy = (r: SellerRequest) => Math.min(r.created + 86400, r.paid_request ? Infinity : r.slot ?? Infinity);
export function timeLeft(until: number, now = nowSeconds()) {
  const minutes = Math.floor((until - now) / 60);
  if (until <= now) return 'The time to answer has passed';
  return 'Expires in ' + (minutes < 1 ? 'under a minute' : (minutes >= 60 ? Math.floor(minutes / 60) + 'h ' : '') + minutes % 60 + 'm');
}
export function limitSummary(p: SellerProfile) {
  return [p.max_per_day && p.max_per_day + ' per day', p.max_per_week && p.max_per_week + ' per week',
    p.max_active_orders && p.max_active_orders + ' without a time'].filter(Boolean).join(' · ') || 'No limits set';
}

/**
 * Unsaved edits, by username, for as long as the app stays open. Only edited values are kept,
 * so everything else follows the server. Private proof never touches device storage.
 */
export type Draft = {
  text?: Partial<Record<TextField, string>>; textBase?: Partial<Record<TextField, string>>;
  times?: Times; timesNote?: string; proof?: string; offers?: Record<string, Partial<OfferForm>>;
};
const EMPTY: Draft = {};
let drafts: Record<string, Draft> = {};
const listeners = new Set<() => void>();
const listen = (run: () => void) => {
  listeners.add(run);
  return () => {listeners.delete(run);};
};
export function saveDraft(user: string, patch: Partial<Draft>) {
  drafts = {...drafts, [user]: {...drafts[user], ...patch}};
  listeners.forEach(run => run());
}
export function saveOfferDraft(user: string, id: string, patch?: Partial<OfferForm>) {
  const {[id]: old, ...rest} = drafts[user]?.offers ?? {};
  saveDraft(user, {offers: patch ? {...rest, [id]: {...old, ...patch}} : rest});
}
export const useDraft = (user = '') => useSyncExternalStore(listen, () => drafts[user] ?? EMPTY, () => EMPTY);

export function profileText(p: SellerProfile | null | undefined, draft: Draft) {
  return Object.fromEntries(FIELDS.map(f => [f, draft.text?.[f] ?? p?.[f] ?? ''])) as Record<TextField, string>;
}
/** Edited fields whose published text also changed since the edit began. */
export const textConflicts = (p: SellerProfile | null | undefined, draft: Draft) =>
  FIELDS.filter(f => draft.text?.[f] !== undefined && draft.textBase?.[f] !== (p?.[f] ?? '') && draft.text[f] !== p?.[f]);
export function textProblems(text: Record<TextField, string>) {
  return Object.fromEntries(FIELDS.map(f => [f, !size(text[f]) ? `${LABELS[f]} is missing.` : size(text[f]) > LIMITS[f] ? `Use up to ${LIMITS[f]} characters.` : ''])) as Record<TextField, string>;
}
