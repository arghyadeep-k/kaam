import type { ISODate } from './types';

const RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

function pad(n: number, w: number): string {
  return String(n).padStart(w, '0');
}

function fmt(y: number, m: number, d: number): ISODate {
  return `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`;
}

export function daysInMonth(y: number, m: number): number {
  if (m === 2) return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
  return m === 4 || m === 6 || m === 9 || m === 11 ? 30 : 31;
}

export function isValidISODate(s: string): boolean {
  const m = RE.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  return mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo);
}

export function parseISODate(s: ISODate): { y: number; m: number; d: number } {
  if (!isValidISODate(s)) throw new Error(`Invalid ISO date: ${s}`);
  const m = RE.exec(s) as RegExpExecArray;
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

/** Days since 1970-01-01 (proleptic Gregorian). */
function toEpochDay(s: ISODate): number {
  const { y, m, d } = parseISODate(s);
  const dt = new Date(0);
  dt.setUTCFullYear(y, m - 1, d);
  return Math.round(dt.getTime() / DAY_MS);
}

function fromEpochDay(n: number): ISODate {
  const dt = new Date(n * DAY_MS);
  return fmt(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/** From the LOCAL calendar parts of d. */
export function toISODate(d: Date): ISODate {
  return fmt(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

export function todayISO(now: Date = new Date()): ISODate {
  return toISODate(now);
}

export function addDays(s: ISODate, n: number): ISODate {
  return fromEpochDay(toEpochDay(s) + n);
}

export function addMonths(s: ISODate, n: number, clampDay?: number): ISODate {
  const { y, m, d } = parseISODate(s);
  const idx = y * 12 + (m - 1) + n;
  const ty = Math.floor(idx / 12);
  const tm = (idx % 12) + 1;
  return fmt(ty, tm, Math.min(clampDay ?? d, daysInMonth(ty, tm)));
}

/** a - b in days. */
export function diffDays(a: ISODate, b: ISODate): number {
  return toEpochDay(a) - toEpochDay(b);
}

/** Mon=0 … Sun=6 */
export function weekdayMon0(s: ISODate): number {
  // 1970-01-01 was a Thursday (Mon=0 -> 3)
  return (((toEpochDay(s) + 3) % 7) + 7) % 7;
}

export function startOfWeekMon(s: ISODate): ISODate {
  return addDays(s, -weekdayMon0(s));
}

export function compareISODate(a: ISODate, b: ISODate): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
