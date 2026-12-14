import { deterministicId, taskTagId } from './id';
import { addDays, addMonths, diffDays, isValidISODate } from './isoDate';
import { makeOp } from './ops';
import type { HLClock } from './hlc';
import type { AnyOp, ID, ISODate, RepeatRule, Subtask, Task } from './types';

export function nextDueDate(rule: RepeatRule, from: ISODate): ISODate {
  switch (rule.kind) {
    case 'days':
      return addDays(from, rule.every);
    case 'weeks':
      return addDays(from, rule.every * 7);
    case 'months':
      return addMonths(from, rule.every, rule.anchorDay);
    case 'monthlyOn': {
      const sameMonth = addMonths(from, 0, rule.day);
      if (sameMonth > from) return sameMonth;
      return addMonths(from, 1, rule.day);
    }
  }
}

function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

export function describeRepeat(rule: RepeatRule | null): string {
  if (!rule) return 'Does not repeat';
  if (rule.kind === 'monthlyOn') return `Monthly on the ${ordinal(rule.day)}`;
  const unit = rule.kind === 'days' ? 'day' : rule.kind === 'weeks' ? 'week' : 'month';
  return rule.every === 1 ? `Every ${unit}` : `Every ${rule.every} ${unit}s`;
}

/** The single successor of a repeating task: independent of dates, so every device agrees on it. */
export function successorId(taskId: ID): ID {
  return deterministicId('repeat', taskId);
}

/**
 * Calendar day on which the completing device completed the task: the first 10 characters of an
 * offset ISO instant ("2026-12-14T23:30:00+05:30" gives "2026-12-14"; a 'Z' instant gives its UTC date).
 */
export function completionDay(doneAt: string): ISODate {
  const day = doneAt.slice(0, 10);
  if (!isValidISODate(day)) throw new Error(`Invalid instant: ${doneAt}`);
  return day;
}

/** ISO instant WITH the local UTC offset, e.g. "2026-12-14T23:30:05.123+05:30". */
export function localInstant(d: Date = new Date()): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  const off = -d.getTimezoneOffset();
  const sign = off < 0 ? '-' : '+';
  const a = Math.abs(off);
  return (
    `${p(d.getFullYear(), 4)}-${p(d.getMonth() + 1)}-${p(d.getDate())}` +
    `T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}` +
    `${sign}${p(Math.floor(a / 60))}:${p(a % 60)}`
  );
}

/**
 * Ops that create the successor of a just-completed repeating task. There is exactly one successor
 * per task (id = successorId(task.id)); the caller reports whether it already exists (live or deleted),
 * so completing again, or after a delete, never re-creates or overwrites it.
 *
 * Known limitation: if two devices both complete the same repeating task offline, and one edits the
 * successor before syncing, the later device's spawn `create` can overwrite that edit (creates are
 * last-writer-wins). There is still exactly one successor. Accepted; no code change.
 */
export function nextOccurrenceOps(args: {
  task: Task;
  tagIds: ID[];
  subtasks: Subtask[];
  clock: HLClock;
  successorExists: boolean;
}): AnyOp[] {
  const { task, tagIds, subtasks, clock, successorExists } = args;
  const rule = task.repeat;
  if (!rule || !task.done || !task.doneAt || successorExists) return [];
  const day = completionDay(task.doneAt);
  const base = task.dueDate ?? day;
  let next = nextDueDate(rule, base);
  for (let i = 0; next <= day && i < 10_000; i++) next = nextDueDate(rule, next);
  const newId = successorId(task.id);
  const delta = diffDays(next, base);
  const reminder =
    task.reminder && /^\d{4}-\d{2}-\d{2}T/.test(task.reminder)
      ? addDays(task.reminder.slice(0, 10), delta) + task.reminder.slice(10)
      : null;

  const ops: AnyOp[] = [
    makeOp(clock, 'task', newId, 'create', {
      title: task.title,
      listId: task.listId,
      dueDate: next,
      dueTime: task.dueTime,
      repeat: task.repeat,
      reminder,
      notes: task.notes,
      done: false,
      doneAt: null,
      createdAt: task.doneAt,
      repeatOf: task.id,
    }),
  ];
  for (const tagId of tagIds) {
    ops.push(makeOp(clock, 'taskTag', taskTagId(newId, tagId), 'create', { taskId: newId, tagId }));
  }
  for (const s of subtasks) {
    if (s.deleted) continue;
    ops.push(
      makeOp(clock, 'subtask', deterministicId('repeat-sub', newId, s.id), 'create', {
        taskId: newId,
        title: s.title,
        done: false,
        sort: s.sort,
      }),
    );
  }
  return ops;
}
