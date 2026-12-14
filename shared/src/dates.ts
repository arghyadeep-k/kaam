import {
  addDays,
  addMonths,
  daysInMonth,
  diffDays,
  parseISODate,
  toISODate,
  weekdayMon0,
} from './isoDate';
import type { HHMM, ISODate } from './types';

const MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;
const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;
const WEEKDAYS_LONG = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;
const WEEKDAYS_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** "Dec 14" */
export function monthDay(d: ISODate): string {
  const { m, d: day } = parseISODate(d);
  return `${MONTHS_SHORT[m - 1]} ${day}`;
}

/** "Wed" */
export function weekdayShort(d: ISODate): string {
  return WEEKDAYS_SHORT[weekdayMon0(d)] as string;
}

export function formatTime(t: HHMM): string {
  const [hs, ms] = t.split(':');
  const h = Number(hs);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${ms} ${suffix}`;
}

export function shortDate(d: ISODate, today: ISODate): string {
  const { y } = parseISODate(d);
  const base = `${weekdayShort(d)}, ${monthDay(d)}`;
  return y === parseISODate(today).y ? base : `${base}, ${y}`;
}

export function dueLabel(dueDate: ISODate | null, dueTime: HHMM | null, today: ISODate): string {
  if (dueDate === null) return 'No date';
  if (dueDate === today) return dueTime ? formatTime(dueTime) : 'Today';
  if (dueDate === addDays(today, 1)) return 'Tomorrow';
  return shortDate(dueDate, today);
}

export function dueLong(dueDate: ISODate | null, dueTime: HHMM | null, today: ISODate): string {
  if (dueDate === null) return 'No date';
  const s = shortDate(dueDate, today);
  return dueTime ? `${s} at ${formatTime(dueTime)}` : s;
}

export function phoneMeta(
  listName: string,
  dueDate: ISODate | null,
  dueTime: HHMM | null,
  today: ISODate,
): string {
  if (dueTime) return `${listName} · ${formatTime(dueTime)}`;
  if (dueDate) {
    const delta = diffDays(dueDate, today);
    if (delta >= 2 && delta <= 6) return `${listName} · ${weekdayShort(dueDate)}`;
    if (delta > 6) return `${listName} · ${monthDay(dueDate)}`;
  }
  return listName;
}

export function headerDate(today: ISODate): string {
  const { m, d } = parseISODate(today);
  return `${WEEKDAYS_LONG[weekdayMon0(today)]}, ${MONTHS_LONG[m - 1]} ${d}`;
}

export function monthTitle(y: number, m: number): string {
  return `${MONTHS_LONG[m - 1]} ${y}`;
}

export function createdLabel(createdAtISO: string, today: ISODate): string {
  const dt = new Date(createdAtISO);
  if (Number.isNaN(dt.getTime())) return '';
  const d = toISODate(dt);
  const { y } = parseISODate(d);
  const base = `Created ${monthDay(d)}`;
  return y === parseISODate(today).y ? base : `${base}, ${y}`;
}

export function reminderLabel(reminder: string | null, today: ISODate): string {
  if (!reminder) return 'None';
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(reminder);
  if (!m) return 'None';
  const date = m[1] as ISODate;
  const time = formatTime(m[2] as HHMM);
  if (date === today) return `Today, ${time}`;
  if (date === addDays(today, 1)) return `Tomorrow, ${time}`;
  return `${shortDate(date, today)}, ${time}`;
}

export function phoneDayTitle(d: ISODate, today: ISODate): string {
  return d === today ? `Today · ${weekdayShort(d)}, ${monthDay(d)}` : shortDate(d, today);
}

export function dayCountLabel(open: number, total: number): string {
  return total === 0 ? '' : `${open} open of ${total}`;
}

/** Monday-first grid; 35 cells if the month fits, else 42. */
export function monthGrid(y: number, m: number): { date: ISODate; inMonth: boolean }[] {
  const first: ISODate = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-01`;
  const offset = weekdayMon0(first);
  const count = offset + daysInMonth(y, m) > 35 ? 42 : 35;
  const start = addDays(first, -offset);
  const out: { date: ISODate; inMonth: boolean }[] = [];
  for (let i = 0; i < count; i++) {
    const date = addDays(start, i);
    const p = parseISODate(date);
    out.push({ date, inMonth: p.y === y && p.m === m });
  }
  return out;
}

export function addMonthKey(y: number, m: number, delta: number): { y: number; m: number } {
  const first: ISODate = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-01`;
  const r = parseISODate(addMonths(first, delta));
  return { y: r.y, m: r.m };
}
