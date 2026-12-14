import {
  addDays,
  monthGrid,
  monthTitle,
  parseISODate,
  phoneDayTitle,
  startOfWeekMon,
  type ISODate,
  type TaskView,
} from '@kaam/shared';

export type CalendarRange = 'month' | 'week' | 'agenda';

export interface DayCell {
  date: ISODate;
  /** Day of month. */
  n: number;
  inMonth: boolean;
  isToday: boolean;
  isSelected: boolean;
  count: number;
  /** Up to 3 dot colours: the task's first tag, or the done grey for completed tasks. */
  dots: string[];
  /** "December 14, 4 tasks" */
  aria: string;
}

export const DONE_DOT = 'var(--done-dot)';
export const NO_TAG_DOT = 'var(--check)';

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

export function dotColor(v: TaskView): string {
  if (v.task.done) return DONE_DOT;
  return v.tags[0]?.color ?? NO_TAG_DOT;
}

function monthName(date: ISODate): string {
  const { y, m } = parseISODate(date);
  return monthTitle(y, m).split(' ')[0] as string;
}

function cell(
  date: ISODate,
  inMonth: boolean,
  byDate: Map<ISODate, TaskView[]>,
  today: ISODate,
  selected: ISODate,
): DayCell {
  const day = byDate.get(date) ?? [];
  const n = parseISODate(date).d;
  return {
    date,
    n,
    inMonth,
    isToday: date === today,
    isSelected: date === selected,
    count: day.length,
    dots: day.slice(0, 3).map(dotColor),
    aria: `${monthName(date)} ${n}${day.length ? `, ${day.length} ${day.length === 1 ? 'task' : 'tasks'}` : ''}`,
  };
}

/** The Monday-first month grid: 35 or 42 cells with the neighbouring months' days dimmed. */
export function monthCells(
  y: number,
  m: number,
  byDate: Map<ISODate, TaskView[]>,
  today: ISODate,
  selected: ISODate,
): DayCell[] {
  return monthGrid(y, m).map((g) => cell(g.date, g.inMonth, byDate, today, selected));
}

/** The 7 days (Monday first) of the week containing `selected`. */
export function weekCells(
  byDate: Map<ISODate, TaskView[]>,
  today: ISODate,
  selected: ISODate,
): DayCell[] {
  const start = startOfWeekMon(selected);
  return Array.from({ length: 7 }, (_, i) =>
    cell(addDays(start, i), true, byDate, today, selected),
  );
}

export interface AgendaDay {
  date: ISODate;
  title: string;
  views: TaskView[];
}

/** The next `days` days from `today`, grouped by day, skipping days with no tasks. */
export function agendaDays(views: TaskView[], today: ISODate, days = 30): AgendaDay[] {
  const byDate = groupByDate(views);
  const out: AgendaDay[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(today, i);
    const day = byDate.get(date);
    if (day?.length) out.push({ date, title: phoneDayTitle(date, today), views: day });
  }
  return out;
}

/** The month a selected day belongs to, as the URL's "YYYY-MM". */
export function monthKey(date: ISODate): string {
  return date.slice(0, 7);
}
