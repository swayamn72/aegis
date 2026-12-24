import {characters, type Character} from '@/ui/mascot/characters';
import type {Kind, Listing, Offer} from './types';

export const money = (value: number) => '₹' + value.toLocaleString('en-IN');
export const fee = (price: number, percent: number) => Math.floor((price * percent + 50) / 100);
export const nowSeconds = () => Date.now() / 1000;

const DAY = 86400, IST = 19800;
const indiaDay = (s: number) => Math.floor((s + IST) / DAY);
const slotTime = new Intl.DateTimeFormat('en-IN', {
  weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata',
});
export const indiaTime = (s: number) => slotTime.format(s * 1000) + ' IST';

const localTime = new Intl.DateTimeFormat('en-IN', {hour: 'numeric', minute: '2-digit'});
const localDay = new Intl.DateTimeFormat('en-IN', {weekday: 'short', day: 'numeric', month: 'short'});
export const clock = (s: number) => localTime.format(s * 1000).toUpperCase();
export const day = (s: number) => localDay.format(s * 1000);
export const when = (s: number) => day(s) + ' · ' + clock(s);

export function openSlots(c: Pick<Listing, 'slots' | 'fullyBooked'>) {
  return c.fullyBooked ? [] : (c.slots ?? []).filter(s => s > nowSeconds()).sort((a, b) => a - b);
}
export const isTonight = (s: number) => indiaDay(s) === indiaDay(nowSeconds()) && (s + IST) % DAY >= 17 * 3600;
export function availability(c: Pick<Listing, 'slots' | 'fullyBooked'>) {
  if (c.fullyBooked) return 'Fully booked';
  const open = openSlots(c);
  if (!open.length) return 'No open times';
  if (open.some(isTonight)) return 'Available tonight';
  const days = indiaDay(open[0]) - indiaDay(nowSeconds());
  return days === 0 ? 'Available today' : days === 1 ? 'Available tomorrow' : 'Next: ' + indiaTime(open[0]);
}

const names: Record<string, string> = {bgmi: 'BGMI', valorant: 'VALORANT'};
export const gameName = (slug?: string, games: {slug: string; name: string}[] = []) =>
  !slug || slug === 'other' ? '' : games.find(g => g.slug === slug)?.name ?? names[slug] ??
    slug.split('-').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');

export function amount(kind: Kind, units: number) {
  const noun = kind === 'match_pack' ? ['match', 'matches'] : kind === 'gameplay_review' ? ['review', 'reviews'] : ['session', 'sessions'];
  return units + ' ' + noun[units === 1 ? 0 : 1] + (kind === 'gameplay_review' ? '' : units === 1 ? ' · 60 min' : ' · 60 min each');
}
export const duration = (units?: number) => !units ? '' : units === 1 ? '60 min' : units + ' × 60 min';
export const needsTime = (offer: Pick<Offer, 'kind'>) => offer.kind !== 'gameplay_review';

const old: Record<string, Character> = {play: 'pixel', yellow: 'sunny', orange: 'blaze', red: 'berry'};
/** A mascot saved on an account. The website still uses the first four names. */
export const asMascot = (name?: string | null) => name ? old[name] ?? characters.find(c => c === name) : undefined;
/** Always the same mascot for the same person. */
export function mascotFor(id: string): Character {
  let n = 2166136261;
  for (const c of id) n = Math.imul(n ^ c.charCodeAt(0), 16777619) >>> 0;
  n ^= n >>> 15;
  return characters[(n >>> 0) % characters.length];
}

export function isoDate(text: string) {
  const m = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(text);
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const date = new Date(iso + 'T00:00:00Z');
  return !isNaN(+date) && date.toISOString().slice(0, 10) === iso ? iso : null;
}
