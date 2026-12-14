import { deterministicId, taskTagId } from './id';
import { addDays, addMonths, diffDays } from './isoDate';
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
      return addMonths(from, rule.every);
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

/** Ops that create the next occurrence of a completed repeating task. Ids are deterministic so devices converge. */
export function nextOccurrenceOps(args: {
  task: Task;
  tagIds: ID[];
  subtasks: Subtask[];
  today: ISODate;
  clock: HLClock;
}): AnyOp[] {
  const { task, tagIds, subtasks, today, clock } = args;
  if (!task.repeat) return [];
  const base = task.dueDate ?? today;
  const next = nextDueDate(task.repeat, base);
  const newId = deterministicId('repeat', task.id, next);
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
      createdAt: new Date().toISOString(),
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
