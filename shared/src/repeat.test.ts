import { describe, expect, it } from 'vitest';
import { createClock } from './hlc';
import { deterministicId, taskTagId } from './id';
import { applyOp, entityDefaults, validateOp, type Stored } from './ops';
import { describeRepeat, nextDueDate, nextOccurrenceOps } from './repeat';
import type { AnyOp, RepeatRule, Subtask, Task } from './types';

describe('describeRepeat', () => {
  it.each<[RepeatRule | null, string]>([
    [null, 'Does not repeat'],
    [{ kind: 'days', every: 60 }, 'Every 60 days'],
    [{ kind: 'days', every: 1 }, 'Every day'],
    [{ kind: 'weeks', every: 1 }, 'Every week'],
    [{ kind: 'weeks', every: 2 }, 'Every 2 weeks'],
    [{ kind: 'months', every: 1 }, 'Every month'],
    [{ kind: 'months', every: 3 }, 'Every 3 months'],
    [{ kind: 'monthlyOn', day: 14 }, 'Monthly on the 14th'],
    [{ kind: 'monthlyOn', day: 31 }, 'Monthly on the 31st'],
    [{ kind: 'monthlyOn', day: 1 }, 'Monthly on the 1st'],
    [{ kind: 'monthlyOn', day: 2 }, 'Monthly on the 2nd'],
    [{ kind: 'monthlyOn', day: 3 }, 'Monthly on the 3rd'],
    [{ kind: 'monthlyOn', day: 4 }, 'Monthly on the 4th'],
    [{ kind: 'monthlyOn', day: 11 }, 'Monthly on the 11th'],
    [{ kind: 'monthlyOn', day: 12 }, 'Monthly on the 12th'],
    [{ kind: 'monthlyOn', day: 13 }, 'Monthly on the 13th'],
    [{ kind: 'monthlyOn', day: 21 }, 'Monthly on the 21st'],
    [{ kind: 'monthlyOn', day: 22 }, 'Monthly on the 22nd'],
    [{ kind: 'monthlyOn', day: 23 }, 'Monthly on the 23rd'],
    [{ kind: 'monthlyOn', day: 30 }, 'Monthly on the 30th'],
  ])('%j -> %s', (r, s) => expect(describeRepeat(r)).toBe(s));
});

describe('nextDueDate', () => {
  it.each<[RepeatRule, string, string]>([
    [{ kind: 'days', every: 1 }, '2026-12-31', '2027-01-01'],
    [{ kind: 'days', every: 60 }, '2026-01-01', '2026-03-02'],
    [{ kind: 'days', every: 1 }, '2024-02-28', '2024-02-29'],
    [{ kind: 'weeks', every: 1 }, '2026-12-28', '2027-01-04'],
    [{ kind: 'weeks', every: 2 }, '2026-02-20', '2026-03-06'],
    [{ kind: 'months', every: 1 }, '2026-01-31', '2026-02-28'],
    [{ kind: 'months', every: 1 }, '2024-01-31', '2024-02-29'],
    [{ kind: 'months', every: 3 }, '2026-11-30', '2027-02-28'],
    [{ kind: 'months', every: 12 }, '2024-02-29', '2025-02-28'],
    [{ kind: 'monthlyOn', day: 14 }, '2026-12-14', '2027-01-14'],
    [{ kind: 'monthlyOn', day: 14 }, '2026-12-10', '2026-12-14'],
    [{ kind: 'monthlyOn', day: 14 }, '2026-12-20', '2027-01-14'],
    [{ kind: 'monthlyOn', day: 31 }, '2027-01-31', '2027-02-28'],
    [{ kind: 'monthlyOn', day: 31 }, '2027-02-28', '2027-03-31'],
    [{ kind: 'monthlyOn', day: 31 }, '2027-03-31', '2027-04-30'],
    [{ kind: 'monthlyOn', day: 30 }, '2024-01-31', '2024-02-29'],
    [{ kind: 'monthlyOn', day: 1 }, '2026-12-31', '2027-01-01'],
    [{ kind: 'monthlyOn', day: 1 }, '2026-12-01', '2027-01-01'],
  ])('%j from %s = %s', (r, from, e) => expect(nextDueDate(r, from)).toBe(e));
});

function mkTask(over: Partial<Task> = {}): Task {
  return {
    ...entityDefaults('task', 'T1'),
    title: 'Pay rent',
    listId: 'L1',
    dueDate: '2026-12-14',
    dueTime: '09:00',
    repeat: { kind: 'weeks', every: 1 },
    reminder: '2026-12-13T18:30',
    notes: 'n',
    done: true,
    doneAt: '2026-12-14T08:00:00.000Z',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...over,
  };
}
const subs: Subtask[] = [
  { ...entityDefaults('subtask', 'S1'), taskId: 'T1', title: 'one', done: true, sort: 1 },
  { ...entityDefaults('subtask', 'S2'), taskId: 'T1', title: 'two', done: false, sort: 2 },
  { ...entityDefaults('subtask', 'S3'), taskId: 'T1', title: 'gone', sort: 3, deleted: true },
];

describe('nextOccurrenceOps', () => {
  const args = (clockId: string) => ({
    task: mkTask(),
    tagIds: ['G1', 'G2'],
    subtasks: subs,
    today: '2026-12-15',
    clock: createClock(clockId, { wallNow: () => 1_800_000_000_000 }),
  });
  it('returns [] for non-repeating tasks', () => {
    expect(nextOccurrenceOps({ ...args('a'), task: mkTask({ repeat: null }) })).toEqual([]);
  });
  it('emits task, tag and subtask creates, all valid', () => {
    const ops = nextOccurrenceOps(args('a'));
    const newId = deterministicId('repeat', 'T1', '2026-12-21');
    expect(ops).toHaveLength(1 + 2 + 2);
    expect(ops[0]).toMatchObject({
      entity: 'task',
      id: newId,
      kind: 'create',
      fields: {
        title: 'Pay rent',
        listId: 'L1',
        dueDate: '2026-12-21',
        dueTime: '09:00',
        reminder: '2026-12-20T18:30',
        notes: 'n',
        done: false,
        doneAt: null,
        repeatOf: 'T1',
        repeat: { kind: 'weeks', every: 1 },
      },
    });
    expect(ops.filter((o) => o.entity === 'taskTag').map((o) => o.id)).toEqual([
      taskTagId(newId, 'G1'),
      taskTagId(newId, 'G2'),
    ]);
    const st = ops.filter((o) => o.entity === 'subtask');
    expect(st.map((o) => o.id)).toEqual([
      deterministicId('repeat-sub', newId, 'S1'),
      deterministicId('repeat-sub', newId, 'S2'),
    ]);
    expect(st.every((o) => (o.fields as { done: boolean }).done === false)).toBe(true);
    for (const o of ops) expect(validateOp(o)).toMatchObject({ ok: true });
  });
  it('uses today when there is no due date, and null reminder stays null', () => {
    const ops = nextOccurrenceOps({
      ...args('a'),
      task: mkTask({ dueDate: null, reminder: null }),
    });
    expect(ops[0]!.fields).toMatchObject({ dueDate: '2026-12-22', reminder: null });
  });

  it('two devices completing offline converge to a single next task', () => {
    const a = nextOccurrenceOps(args('devA'));
    const b = nextOccurrenceOps(args('devB'));
    expect(a.map((o) => o.id)).toEqual(b.map((o) => o.id));
    const fold = (list: AnyOp[]) => {
      const m = new Map<string, Stored>();
      for (const o of list) {
        const k = `${o.entity}/${o.id}`;
        m.set(k, applyOp(m.get(k) as never, o as never).next as Stored);
      }
      return m;
    };
    const ab = fold([...a, ...b]);
    const ba = fold([...b, ...a]);
    const interleaved = fold(a.flatMap((o, i) => [b[i]!, o]));
    expect(ab.size).toBe(5);
    expect([...ab.keys()].filter((k) => k.startsWith('task/'))).toHaveLength(1);
    expect(ba).toEqual(ab);
    expect(interleaved).toEqual(ab);
    for (const s of ab.values()) expect(s.row.deleted).toBe(false);
  });
});
