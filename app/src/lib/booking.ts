import {useInfiniteQuery, useMutation} from '@tanstack/react-query';
import {useEffect, useState} from 'react';
import {Alert, Platform} from 'react-native';
import {api} from './api';
import {gameName, money, nowSeconds, when} from './format';
import {haptic} from './haptics';
import {bookingsQuery, client, useMe} from './queries';
import type {Booking, Detail, Offer} from './types';

export const HOUR = 3600, DAY = 86400;
export type Problem = {id: number; reason: keyof typeof problems; note?: string | null; response?: string | null; respondedAt?: number | null};
export type Review = {rating: number; text?: string; revealedAt?: number | null};
/** Everything `mine` says about one booking. Amounts from payments are in paise. */
export type Order = Booking & {
  kind?: string; revision: number; valid_days?: number; turnaround_days?: number | null; expires?: number | null; seller_fee?: number;
  proposal?: number | null; proposed_by_seller?: boolean | null; player_done?: boolean; seller_done?: boolean; completed_at?: number | null;
  recording?: string | null; due?: number | null; feedback?: string | null; paid_request?: boolean;
  canReview?: boolean; myReview?: Review | null; theirReview?: Review | null; reviewDeadline?: number | null;
  canReport?: boolean; reported?: boolean; problem?: Problem | null; playerReviewCount?: number; playerRating?: string | null;
  paid?: number; reserved?: number; returned?: number; returnBy?: number; invoice?: string | null; paymentId?: string | null; paymentReview?: boolean; disputed?: boolean;
  refundStatus?: string | null; refundAmount?: number; payoutStatus?: string | null; payoutAmount?: number; releaseAfter?: number;
  cancelQuote?: {reason: string; amount: number} | null;
};
export type Profile = Omit<Detail, 'offers'> & {
  offers: (Offer & {focus?: string[]})[]; nextReview?: string | null; waitlisted?: boolean; noShows?: number; payments?: string; payable?: boolean;
};
export type Delivery = {recording: string; feedback: string; due?: number};

export const problems = {
  no_show: 'Didn’t show up', late: 'Very late', conditions_not_met: 'Didn’t deliver what the offer promised', behaviour: 'Rude or abusive', other: 'Other',
};
export const reportReasons = {
  harassment: 'Harassment', scam_or_payment: 'Scam or payment issue', inappropriate: 'Inappropriate conduct', no_show: 'No-show', other: 'Other',
};
export const kindNames: Record<string, string> = {
  session: 'Coaching session', weekly_plan: 'Weekly plan', monthly_plan: 'Monthly plan', gameplay_review: 'Gameplay review', match_pack: 'Match pack',
};

export const plural = (n: number, one: string, many = one + 's') => n + ' ' + (n === 1 ? one : many);
export const words = (value?: string) => !value ? '' : value === 'vod_review' ? 'VOD review' : value[0].toUpperCase() + value.slice(1).replaceAll('_', ' ');
/** The server counts characters, not UTF-16 units. */
export const letters = (text: string) => [...text].length;

export const otherSide = (r: Booking) => r.incoming ? r.player : r.coach;
export const isReview = (r: Booking) => r.offer_kind === 'gameplay_review';
export const isOpen = (r: Booking) => r.status === 'pending' || r.status === 'accepted';
export const isComplete = (r: Order) => r.status === 'completed' && !!r.offer_kind && r.units_total > 0 && r.units_done === r.units_total;
export const unitNoun = (r: Booking) => r.offer_kind === 'match_pack' ? 'match' : isReview(r) ? 'review' : 'session';
const units = (r: Booking) => r.offer_kind === 'match_pack' ? 'Matches' : isReview(r) ? 'Reviews' : 'Sessions';
export const tracker = (r: Booking) => `${units(r)} ${r.units_done} of ${r.units_total}`;
export function bookingNoun(r: Booking) {
  if (r.offer_kind === 'weekly_plan' || r.offer_kind === 'monthly_plan') return 'Plan';
  if (isReview(r)) return 'Review';
  return r.units_total > 1 ? 'Pack' : r.offer_kind === 'match_pack' ? 'Match' : 'Session';
}
export function describe(r: Order) {
  const game = r.game === 'other' ? 'Other game' : gameName(r.game);
  const count = r.units_total > 1 && plural(r.units_total, unitNoun(r), units(r).toLowerCase());
  const length = isReview(r) ? r.turnaround_days && 'feedback in ' + plural(r.turnaround_days, 'day') : r.units_total > 1 ? '60 min each' : '60 min';
  return [game, words(r.kind), count, length].filter(Boolean).join(' · ');
}

// Only free requests expire at their start time.
export function replyBy(r: Order) {
  const limit = r.created + DAY;
  return r.paid_request ? limit : Math.min(limit, r.slot ?? Infinity);
}
/** A free, scheduled unit can be replaced by agreement once its hour has ended. */
export const canReplace = (r: Order, now: number) => r.status === 'accepted' && !!r.offer_kind && !isReview(r) && r.slot != null &&
  r.slot <= now - HOUR && (r.expires ?? 0) > now && !r.paid && !r.paid_request && !r.reserved && !r.paymentReview;
export const hasProposal = (r: Order, now: number) => (r.proposal ?? 0) > now;
export const canSchedule = (r: Order, now: number) => r.status === 'accepted' && !!r.offer_kind && !isReview(r) && (r.expires ?? 0) > now &&
  (r.slot == null || canReplace(r, now));

export function status(r: Order, now: number): string {
  const other = otherSide(r);
  switch (r.status) {
    case 'pending':
      if (replyBy(r) <= now) return 'The time to reply has passed';
      return r.incoming ? 'Wants to book you' : 'Waiting for reply';
    case 'completed': return 'Completed';
    case 'declined': return r.incoming ? 'You declined' : 'Declined';
    case 'expired': return r.expires ? 'Expired' : r.incoming ? 'Expired before you replied' : 'Expired before they replied';
    case 'cancelled': return r.expires ? 'Booking cancelled' : 'Request cancelled';
  }
  if (r.expires && r.expires <= now) return 'Expired';
  if (isReview(r)) {
    if (!r.recording) return r.incoming ? 'Waiting for their recording' : 'Send your recording link';
    if (r.feedback) return r.incoming ? 'Feedback delivered' : 'Your feedback is ready';
    return (r.due ?? 0) < now ? 'Feedback is overdue' : r.incoming ? 'Recording ready to review' : `Waiting for feedback from ${other}`;
  }
  const mine = r.incoming ? r.seller_done : r.player_done;
  if (r.offer_kind && (r.slot == null || canReplace(r, now)) && hasProposal(r, now)) {
    return r.proposed_by_seller === r.incoming ? `Waiting for ${other} to accept your time` : `${other} proposed a time`;
  }
  if (r.slot == null) return 'Choose a time together';
  if (r.slot > now) return 'Confirmed';
  if (!r.offer_kind) return 'Start time passed';
  if (mine) return `Waiting for ${other} to confirm`;
  return canReplace(r, now) ? 'Did you play? Confirm or pick a new time' : 'Confirm when you’re done';
}
/** True when the next move is this person's. */
export function needsMe(r: Order, now: number) {
  if (r.problem && !r.problem.respondedAt) return true;
  if (r.status === 'pending') return r.incoming && replyBy(r) > now;
  if (r.status !== 'accepted' || !r.offer_kind || (r.expires ?? 0) <= now) return false;
  if (isReview(r)) {
    if (r.feedback) return !r.incoming;
    if (!r.recording) return !r.incoming;
    return (r.due ?? 0) < now ? !r.incoming && !r.paid : r.incoming;
  }
  if (canSchedule(r, now) && hasProposal(r, now)) return r.proposed_by_seller !== r.incoming;
  if (r.slot == null) return true;
  return r.slot <= now && !(r.incoming ? r.seller_done : r.player_done);
}

const rupees = (paise = 0) => money(paise / 100);
export const isFree = (r: Order) => !(r.paid || r.paid_request || r.reserved || r.returned || r.returnBy || r.invoice || r.paymentReview);
export function paymentNote(r: Order): string {
  if (r.paymentReview) return 'Payment under review. Please contact Aegis.';
  if (r.disputed) return 'Payment disputed with the bank.';
  if (r.refundStatus === 'review') return 'Refund waiting for staff review.';
  if (r.paid && r.incoming) {
    const payout = rupees(r.payoutAmount);
    if (r.payoutStatus === 'released') return `Paid out ${payout}.`;
    if (r.refundStatus === 'processed') return `${rupees(r.refundAmount)} returned to the player.`;
    if (r.refundStatus === 'denied') return r.payoutAmount ? `Refund denied. Payout ${payout}.` : 'Refund denied. No payout.';
    if (r.refundStatus) return `Refund processing. Payout ${payout}.`;
    return r.releaseAfter ? `Payout ${payout}, held until ${when(r.releaseAfter)}.` : `Payout ${payout}.`;
  }
  if (r.refundStatus === 'denied') return 'Refund denied by staff.';
  if (r.refundStatus === 'processed') return `Refunded ${rupees(r.refundAmount)}.`;
  if (r.refundStatus) return `Refund of ${rupees(r.refundAmount)} is processing. It usually takes 5 to 7 working days.`;
  if (r.reserved && r.status === 'pending') {
    return `${rupees(r.reserved)} reserved. ${r.incoming ? 'It is collected only if you accept.' : 'It isn’t collected yet, and you can cancel free before they accept.'}`;
  }
  if (r.returnBy) return `Payment not collected. Any debit or hold should clear by ${when(r.returnBy)}.`;
  return r.invoice ? `Paid ${rupees(r.paid)}. Receipt ${r.invoice}.` : '';
}
export function cancelText(r: Order) {
  const quote = r.cancelQuote;
  if (!quote) return '';
  const amount = rupees(quote.amount), partial = quote.reason === 'partly_delivered';
  if (r.incoming) return `${r.player} gets ${partial ? amount + ' for undelivered units' : 'a full refund'}, and this counts as a strike.`;
  const terms = partial ? 'the units not delivered' : quote.reason === 'player_cancel_late' ? '50%, as it starts in less than 24 hours' : `everything except the ${money(r.player_fee ?? 0)} service fee`;
  return `You’ll get back ${amount} (${terms}).`;
}

/** Paid packs and plans are scheduled after checkout, so only single units need a time then. */
export const picksTime = (offer: Pick<Offer, 'kind' | 'units'>, paid: boolean) =>
  paid ? offer.kind === 'session' || (offer.kind === 'match_pack' && offer.units === 1) : offer.kind !== 'gameplay_review';

/** Alert needs a phone. The browser build is only for tests, so it acts at once. */
export function ask(title: string, text: string, action: string, run: () => void, destructive = true) {
  if (Platform.OS === 'web') return run();
  Alert.alert(title, text, [{text: 'Not now', style: 'cancel'}, {text: action, style: destructive ? 'destructive' : 'default', onPress: run}]);
}

/** The list reloads after every try, so a changed booking is already up to date here. */
export const failure = (error: Error | null) => error?.message.startsWith('This has changed') ? 'This booking just changed. Check it and try again.' : error?.message;

export function useNow() {
  const [now, setNow] = useState(nowSeconds);
  useEffect(() => {
    const timer = setInterval(() => setNow(nowSeconds()), 20_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const refresh = () => client.invalidateQueries({queryKey: ['mine']});
/** One booking from the same list the tab uses, so both always agree. */
export function useBooking(id: string, live = false) {
  const me = useMe();
  const q = useInfiniteQuery({...bookingsQuery, enabled: !!me.data, ...(live && {refetchInterval: 15_000, staleTime: 5000})});
  const order = q.data?.pages.flatMap(p => p.requests).find(r => r.id === id) as Order | undefined;
  const {hasNextPage, isFetching, isError, fetchNextPage} = q;
  const older = !order && hasNextPage && !isError;
  useEffect(() => {if (older && !isFetching) void fetchNextPage();}, [older, isFetching, fetchNextPage]);
  return {order, me, error: q.error, loading: !order && (me.isPending || q.isLoading || older), refetch: q.refetch};
}
export function useAct<V extends object | void>(action: string, input: (value: V) => object, done?: () => void) {
  return useMutation({
    mutationFn: (value: V) => api(action, input(value)),
    onSuccess: () => {haptic.success(); done?.();},
    onError: () => haptic.error(),
    onSettled: () => {
      void client.invalidateQueries({queryKey: ['detail']});
      return refresh();
    },
  });
}
/** Every step carries the revision this person saw, so nobody confirms something that has changed. */
export const useUnit = (r: Order | undefined, done?: () => void) =>
  useAct<{op: string; slot?: number; recording?: string; feedback?: string; cancelReason?: string}>('unit', v => ({id: r?.id, revision: r?.revision, ...v}), done);
