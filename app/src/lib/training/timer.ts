/** A countdown on the wall clock, so locking the phone or leaving the screen never stops it. */
export type Timer = {day: string; task: string; total: number; left: number; endsAt: number | null};

export const remaining = (t: Timer, now = Date.now()) => t.endsAt === null ? t.left : Math.max(0, Math.min(t.total, t.endsAt - now));
export const begin = (day: string, task: string, minutes: number): Timer => ({day, task, total: minutes * 60_000, left: minutes * 60_000, endsAt: null});
export const resume = (t: Timer, now = Date.now()): Timer => t.endsAt === null && t.left > 0 ? {...t, endsAt: now + t.left} : t;
export const pause = (t: Timer, now = Date.now()): Timer => ({...t, left: remaining(t, now), endsAt: null});
export function countdown(ms: number) {
  const s = Math.ceil(ms / 1000);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
export function readTimer(data: any): Timer | null {
  const ok = data && typeof data.day === 'string' && typeof data.task === 'string' && data.total > 0 &&
    data.left >= 0 && data.left <= data.total && (data.endsAt === null || Number.isFinite(data.endsAt));
  return ok ? data : null;
}
