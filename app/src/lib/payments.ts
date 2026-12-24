import AsyncStorage from '@react-native-async-storage/async-storage';
import {infiniteQueryOptions, queryOptions} from '@tanstack/react-query';
import type {Href} from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import {API_URL, api} from './api';
import {money} from './format';
import {client} from './queries';
import type {Kind} from './types';

/** What /book hands to checkout. Only a session or a single match has a slot; packs, plans and reviews leave it out. */
export type Target = {coachId: string; offerId: string; revision: number; slot?: number | null};
export const checkoutHref = ({coachId, offerId, revision, slot}: Target) =>
  ({pathname: '/payments/checkout', params: {coachId, offerId, revision, ...(slot && {slot})}}) as unknown as Href;
export const receiptHref = (paymentId: string) => ({pathname: '/payments/receipt/[id]', params: {id: paymentId}}) as unknown as Href;

/** The version of the terms the server accepts at checkout. */
export const TERMS = '2026-12-23';
export const rupees = (paise: number) => paise % 100 ? '₹' + (paise / 100).toLocaleString('en-IN', {minimumFractionDigits: 2}) : money(paise / 100);
const longDate = new Intl.DateTimeFormat('en-IN', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata'});
export const indiaDate = (seconds: number) => longDate.format(seconds * 1000);
export const person = (name: string) => name === 'deleted user' ? name : '@' + name;
export const testText = (mode?: string) => (mode === 'fake' ? 'Simulated payment.' : 'Test payment.') + ' No real money moves.';

type Signed = {paymentId: string; providerPayment: string; signature: string};
export type Order = {paymentId: string; orderId?: string; keyId?: string; session?: string; amount: number; request: boolean; breakdown: {price: number; playerFee: number; total: number}; others: number};
export type Status = {
  state: 'open' | 'pending' | 'booked' | 'slot_taken' | 'voided' | 'failed'; processing?: boolean; review?: boolean; taken?: boolean;
  others?: number; message?: string; returnBy?: number; invoice?: string;
};
/** The one checkout this account has open. It survives leaving the screen or closing the app, so nobody pays twice to find out what happened. */
export type Saved = Target & {
  paymentId: string; orderId?: string; keyId?: string; session?: string; amount?: number; tag: string; title: string; kind: Kind; request: boolean; breakdown: Order['breakdown']; opened: number; tried?: boolean; signed?: Signed;
};
/**
 * The payment window opens over the app. Null when it was closed, though the payment may still have gone through.
 * Razorpay hands back a signed proof. Cashfree doesn't, so the server asks Cashfree itself.
 */
export async function openPayment({paymentId, orderId, keyId, session, amount}: Saved): Promise<Signed | null> {
  if (session) {
    await WebBrowser.openAuthSessionAsync(`${API_URL}/pay.html#${new URLSearchParams({session})}`, 'app.aegis.play://pay');
    return null;
  }
  if (!orderId || !keyId || !amount) throw new Error('Could not open the payment window. Nothing was charged.');
  const result = await WebBrowser.openAuthSessionAsync(`${API_URL}/pay.html#${new URLSearchParams({order: orderId, key: keyId, amount: String(amount)})}`, 'app.aegis.play://pay');
  const value = (name: string) => decodeURIComponent((result.type === 'success' && new RegExp(`[?&]${name}=([^&#]+)`).exec(result.url)?.[1]) || '');
  const providerPayment = value('payment'), signature = value('signature');
  return providerPayment && signature ? {paymentId, providerPayment, signature} : null;
}
const place = (username: string) => 'aegis.checkout.' + username;
export const savedQuery = (username: string) => queryOptions({
  queryKey: ['checkout', username], staleTime: Infinity, gcTime: Infinity,
  queryFn: async (): Promise<Saved | null> => JSON.parse(await AsyncStorage.getItem(place(username)) ?? 'null'),
});
export async function keep(username: string, saved: Saved | null) {
  client.setQueryData(savedQuery(username).queryKey, saved);
  await (saved ? AsyncStorage.setItem(place(username), JSON.stringify(saved)) : AsyncStorage.removeItem(place(username))).catch(() => {});
}
export const sameTarget = (a: Target, b: Target) =>
  a.coachId === b.coachId && a.offerId === b.offerId && a.revision === b.revision && (a.slot ?? null) === (b.slot ?? null);
/** With Cashfree, asking also settles a payment that just went through. */
export const checkPayment = (saved: Saved) => api<Status>(saved.session && saved.tried ? 'checkout_confirm' : 'checkout_status', {paymentId: saved.paymentId});
export const statusQuery = (paymentId: string) => queryOptions({
  queryKey: ['checkout-status', paymentId], queryFn: () => api<Status>('checkout_status', {paymentId}), staleTime: 0, retry: false,
});

let busy = false;
/** A second tap before the first one has finished does nothing, even in the same frame. */
export async function once(run: () => Promise<unknown>) {
  if (busy) return;
  busy = true;
  try {await run();} catch {/* The mutation shows it. */} finally {busy = false;}
}

export type End = {title: string; text: string; next: 'bookings' | 'time' | 'again' | 'back'; receipt?: boolean};
const released = (total: number, returnBy: number) =>
  `Payment not collected. If your bank or payment app shows ${rupees(total)} as debited or held, expect it back by ${indiaDate(returnBy)}.`;
export const LIMIT = 20 * 60_000;
export const expired: End = {title: 'Checkout expired', text: 'Nothing was charged. Please start again.', next: 'again'};
export const lost: End = {title: 'We couldn’t find this checkout', text: 'Check your bookings before paying again.', next: 'bookings'};

/** How a checkout ended, or nothing while it is still open. */
export function ending(r: Status, s: Saved): End | undefined {
  const total = s.breakdown.total;
  if (r.state === 'booked') return {title: 'You’re booked', text: `${rupees(total)} paid.${r.invoice ? ` Receipt ${r.invoice}.` : ''}`, next: 'bookings', receipt: true};
  if (r.state === 'pending') return {title: 'Request sent', next: 'bookings', text: `${s.slot ? `This time is held for you while @${s.tag} decides. ` : ''}${rupees(total)} is reserved, and Aegis collects it only if @${s.tag} accepts within 24 hours. Cancel before they accept and you pay nothing.`};
  if (r.state === 'slot_taken') {
    const by = r.returnBy ?? 0;
    return {title: 'You weren’t booked', next: 'time', text: r.message ? `${r.message} ${released(total, by)}`
      : `${s.slot ? 'This slot was booked a moment before your payment was confirmed.' : 'This booking couldn’t be confirmed.'} Aegis collects nothing. If your bank or payment app shows a debit or hold, expect the money back by ${indiaDate(by)}.`};
  }
  if (r.review) return {title: 'Your payment needs review', text: 'Please contact Aegis before paying again.', next: 'back'};
  // The server also fails an order nobody tried to pay.
  if (r.state === 'failed') return s.tried ? {title: 'Payment failed', text: 'Nothing was charged. Please try again.', next: 'again'} : expired;
  if (r.state === 'voided') return {title: 'Payment not collected', text: r.returnBy ? released(total, r.returnBy) : 'The booking was cancelled.', next: 'back'};
  if (r.taken && !r.processing && !s.signed) return {title: 'That time is gone', text: 'It was just booked or held by another player. Nothing was charged.', next: 'time'};
}
export const othersLine = (count = 0) => count ? count + (count === 1 ? ' other is' : ' others are') + ' booking this slot right now' : '';
/** Delivered feedback can't be handed back, so a review has no start time to count from. */
export const refundTerms = (tag: string, request: boolean, review: boolean) => (request ? `After @${tag} accepts, cancel` : 'Cancel') +
  (review ? ' before feedback is delivered for a refund minus the service fee. Once it’s delivered, report a problem instead.'
    : ' before scheduling or at least 24 hours ahead for a refund minus the service fee. Inside 24 hours you get 50% of the offer price.') +
  ' Partly delivered orders are refunded for unused units.';

type Cursor = {at: number; id: string} | null;
export type Payment = {
  id: string; at: number; title: string; coach: string; total: number; number?: string | null; status: string; refunded: number; pending: number; refundReview: boolean;
};
export const paymentStates: Record<string, string> = {
  authorised: 'Reserved', captured: 'Paid', failed: 'Failed', voided: 'Not collected', partly_refunded: 'Partly refunded', refunded: 'Refunded',
  disputed: 'Disputed', review: 'Under review',
};
// Kept under 'mine' so any change to a booking also refreshes its payment.
export const historyQuery = infiniteQueryOptions({
  queryKey: ['mine', 'payments'],
  queryFn: ({pageParam}) => api<{items: Payment[]; next: Cursor}>('payment_history', pageParam ? {before: pageParam} : {}),
  initialPageParam: null as Cursor, getNextPageParam: page => page.next || undefined,
});

type Totals = {held: number; paid: number; returned: number};
export type Earning = {
  id: string; at: number; title: string; number?: string | null; paymentId?: string; player: string; share: number; returned: number;
  updated: number; releaseAfter: number; status: string;
};
export const payoutsQuery = infiniteQueryOptions({
  queryKey: ['mine', 'payouts'],
  queryFn: ({pageParam}) => api<{totals?: {recent: Totals; all: Totals}; items: Earning[]; next: Cursor}>('earnings', pageParam ? {before: pageParam} : {}),
  initialPageParam: null as Cursor, getNextPageParam: page => page.next || undefined,
});
export function payoutText(e: Earning) {
  const back = 'Returned ' + rupees(e.returned);
  if (e.status === 'reversed') return back;
  const state = {
    review: 'Payout under review', pending: 'Confirming transfer', dispute: 'Frozen: bank dispute', report: 'Frozen: report open', released: 'Paid out ' + indiaDate(e.updated),
  }[e.status] ?? 'On hold until ' + indiaDate(e.releaseAfter);
  return e.returned ? state + ' · ' + back : state;
}
const unpaid = 'Players can’t pay for your offers for now. Get help from your Profile tab.';
/** Staff set every status after the first request, so anything unknown is still being set up. */
export const payoutState = (kyc?: string | null): [string, string] => !kyc
  ? ['Payouts not set up', 'Request payouts so players can pay for your offers. Aegis staff will review your request.']
  : ({
    active: ['Payouts active', 'Your share goes to the bank account you verified with Razorpay. Aegis never sees your bank details.'],
    rejected: ['Payouts rejected', unpaid], suspended: ['Payouts suspended', unpaid],
  } as Record<string, [string, string]>)[kyc] ?? ['Waiting for setup', 'Aegis staff will send you Razorpay’s verification link. Never share bank details in chat.'];

type Refund = {id: string; amount: number; date: number; status: string};
export type Receipt = {
  number: string; date: number; title: string; status: string; heading: string; mode: string; business?: {name: string; address: string; gstin: string} | null;
  player: string; coach: string; price: number; serviceFee: number; total: number; fee: number; gst: number; refunds: Refund[]; next?: string | null;
};
export const receiptQuery = (paymentId: string) => queryOptions({
  queryKey: ['mine', 'receipt', paymentId],
  queryFn: async () => {
    const receipt = await api<Receipt>('receipt', {paymentId});
    while (receipt.next) {
      const page = await api<Receipt>('receipt', {paymentId, after: receipt.next});
      receipt.refunds.push(...page.refunds);
      receipt.next = page.next;
    }
    return receipt;
  },
});
const refundStates: Record<string, string> = {pending: 'Processing', review: 'Waiting for staff review', failed: 'Delayed', processed: 'Processed', denied: 'Denied'};
export const receiptState = (status: string) => ({disputed: 'Disputed with the bank'})[status] ?? paymentStates[status] ?? 'Checking status';
/** A denied refund never reduces the total. One still on its way is shown apart from the net. */
export function refundTotals(r: Receipt) {
  const sum = (states: string[]) => r.refunds.filter(f => states.includes(f.status)).reduce((n, f) => n + f.amount, 0);
  const refunded = sum(['processed']);
  return {refunded, waiting: sum(['pending', 'review', 'failed']), net: r.total - refunded};
}
export function receiptRows(r: Receipt): [string, string?][] {
  const {refunded, waiting, net} = refundTotals(r);
  return [
    ...(r.business ? [[r.business.name], [r.business.address], ['GSTIN', r.business.gstin]] as [string, string?][] : []),
    ['Receipt number', r.number], ['Date', indiaDate(r.date)], ['Booking', r.title], ['Coach', person(r.coach)], ['Player', person(r.player)],
    ['Offer price', rupees(r.price)], ['Service fee', rupees(r.serviceFee)], ['Total paid', rupees(r.total)],
    [`Aegis fee ${rupees(r.fee)} includes GST ${rupees(r.gst)}`], ['Payment status', receiptState(r.status)],
    ...r.refunds.map((f): [string, string] => ['Refund · ' + indiaDate(f.date), `${rupees(f.amount)} · ${refundStates[f.status] ?? 'Processing'}`]),
    ...(r.refunds.length ? [['Total refunded', rupees(refunded)], ...(waiting ? [['Refund pending', rupees(waiting)]] : []), ['Net total', rupees(net)]] as [string, string][] : []),
  ];
}
export const receiptText = (r: Receipt) => [r.heading, ...receiptRows(r).map(row => row.filter(Boolean).join('  ')), testText(r.mode)].join('\n');
