import { addDays, isValidISODate, startOfWeekMon } from './isoDate';
import type { ISODate } from './types';
import type { TaskView } from './filter';

/** Groups views by due date. Input order (already sorted by date and time) is kept within a day. */
export function groupByDate(views: TaskView[]): Map<ISODate, TaskView[]> {
  const out = new Map<ISODate, TaskView[]>();
  for (const v of views) {
    const d = v.task.dueDate;
    if (!d) continue;
    const arr = out.get(d);
    if (arr) arr.push(v);
    else out.set(d, [v]);
  }
  return out;
}

export interface MonthKey {
  y: number;
  m: number;
}

/** `month=YYYY-MM`, or null when missing or invalid. */
export function parseMonthParam(s: string | null | undefined): MonthKey | null {
  const m = /^(\d{4})-(\d{2})$/.exec(s ?? '');
  if (!m) return null;
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return { y: Number(m[1]), m: month };
}

export function monthParam(k: MonthKey): string {
  return `${String(k.y).padStart(4, '0')}-${String(k.m).padStart(2, '0')}`;
}

/** The month a date belongs to, as "YYYY-MM". */
export function monthKey(date: ISODate): string {
  return date.slice(0, 7);
}

/** `week=YYYY-MM-DD` (any day inside the week), or null when missing or not a real date. */
export function parseWeekParam(s: string | null | undefined): ISODate | null {
  return s && isValidISODate(s) ? s : null;
}

/** The seven dates, Monday first, of the week containing `d`. */
export function weekDays(d: ISODate): ISODate[] {
  const start = startOfWeekMon(d);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}
