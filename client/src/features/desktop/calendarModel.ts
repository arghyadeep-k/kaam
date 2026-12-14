import {
  addDays,
  formatTime,
  parseISODate,
  startOfWeekMon,
  type HHMM,
  type ISODate,
  type TaskView,
} from '@kaam/shared';

export const MAX_MONTH_PILLS = 3;

/** "9:00" for 09:00 and "2:30" for 14:30: the compact time the design puts before a pill title. */
export function shortTime(t: HHMM): string {
  return formatTime(t).replace(/ [AP]M$/, '');
}

export function pillTitle(v: TaskView): string {
  return v.task.dueTime ? `${shortTime(v.task.dueTime)} ${v.task.title}` : v.task.title;
}

/** Groups tasks (already sorted by date and time) by due date. Tasks without a date are skipped. */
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
export function parseMonthParam(s: string | null): MonthKey | null {
  const m = /^(\d{4})-(\d{2})$/.exec(s ?? '');
  if (!m) return null;
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return { y: Number(m[1]), m: month };
}

export function monthParam(k: MonthKey): string {
  return `${String(k.y).padStart(4, '0')}-${String(k.m).padStart(2, '0')}`;
}

/** `week=YYYY-MM-DD` (any day inside the week), or null when missing or not a real date. */
export function parseWeekParam(s: string | null): ISODate | null {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const p = parseISODate(s);
  if (p.m < 1 || p.m > 12 || p.d < 1 || p.d > 31) return null;
  return addDays(s, 0);
}

/** The seven dates, Monday first, of the week containing `d`. */
export function weekDays(d: ISODate): ISODate[] {
  const start = startOfWeekMon(d);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/** Splits a day's tasks into untimed ("all day") and timed ones, timed sorted by time. */
export function splitDay(items: TaskView[]): { allDay: TaskView[]; timed: TaskView[] } {
  const allDay: TaskView[] = [];
  const timed: TaskView[] = [];
  for (const v of items) (v.task.dueTime ? timed : allDay).push(v);
  timed.sort((a, b) =>
    a.task.dueTime! < b.task.dueTime! ? -1 : a.task.dueTime! > b.task.dueTime! ? 1 : 0,
  );
  return { allDay, timed };
}

export interface FeedSettings {
  feedPath: string;
  feedToken: string;
}

export interface FeedUrl {
  url: string;
  /** False when there is no token yet: the URL is not valid and Copy is disabled. */
  ready: boolean;
}

/** `origin + feedPath + ?token=…`, plus `&tags=…&mode=…` while a tag filter is active. */
export function buildFeedUrl(
  origin: string,
  settings: FeedSettings | null,
  tagNames: string[],
  mode: 'any' | 'all',
): FeedUrl {
  const path = settings?.feedPath || '/feeds/tasks.ics';
  const token = settings?.feedToken ?? '';
  if (!token) return { url: origin + path, ready: false };
  let url = `${origin}${path}?token=${encodeURIComponent(token)}`;
  if (tagNames.length > 0) {
    url += `&tags=${tagNames.map(encodeURIComponent).join(',')}&mode=${mode}`;
  }
  return { url, ready: true };
}
