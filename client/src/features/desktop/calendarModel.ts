import { formatTime, type HHMM, type TaskView } from '@kaam/shared';

export const MAX_MONTH_PILLS = 3;

/** "9:00" for 09:00 and "2:30" for 14:30: the compact time the design puts before a pill title. */
export function shortTime(t: HHMM): string {
  return formatTime(t).replace(/ [AP]M$/, '');
}

export function pillTitle(v: TaskView): string {
  return v.task.dueTime ? `${shortTime(v.task.dueTime)} ${v.task.title}` : v.task.title;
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
