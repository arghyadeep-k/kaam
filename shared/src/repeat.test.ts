import { describe, expect, it } from 'vitest';
import { createClock } from './hlc';
import { deterministicId, taskTagId } from './id';
import type { HLClock } from './hlc';
import { applyOp, entityDefaults, makeOp, validateOp, type Stored } from './ops';
import {
  completionDay,
  describeRepeat,
  localInstant,
  nextDueDate,
  nextOccurrenceOps,
  successorId,
} from './repeat';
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
    [{ kind: 'months', every: 1, anchorDay: 31 }, '2026-01-31', '2026-02-28'],
    [{ kind: 'months', every: 1, anchorDay: 31 }, '2026-02-28', '2026-03-31'],
    [{ kind: 'months', every: 1, anchorDay: 31 }, '2026-03-31', '2026-04-30'],
    [{ kind: 'months', every: 1 }, '2026-02-28', '2026-03-28'],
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
    doneAt: '2026-12-14T08:00:00.000+00:00',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...over,
  };
}
const subs: Subtask[] = [
  { ...entityDefaults('subtask', 'S1'), taskId: 'T1', title: 'one', done: true, sort: 1 },
  { ...entityDefaults('subtask', 'S2'), taskId: 'T1', title: 'two', done: false, sort: 2 },
  { ...entityDefaults('subtask', 'S3'), taskId: 'T1', title: 'gone', sort: 3, deleted: true },
];

describe('completionDay / localInstant / successorId', () => {
  it('completionDay takes the completing device calendar date', () => {
    expect(completionDay('2026-12-14T23:30:00+05:30')).toBe('2026-12-14');
    expect(completionDay('2026-12-14T00:10:00-08:00')).toBe('2026-12-14');
    expect(completionDay('2026-12-14T23:30:00Z')).toBe('2026-12-14');
    expect(() => completionDay('nope')).toThrow();
  });
  it('localInstant has the local offset and round-trips the local date', () => {
    const d = new Date(2026, 11, 14, 23, 30, 5, 123);
    const s = localInstant(d);
    expect(s).toMatch(/^2026-12-14T23:30:05\.123[+-]\d{2}:\d{2}$/);
    expect(new Date(s).getTime()).toBe(d.getTime());
    expect(completionDay(s)).toBe('2026-12-14');
    expect(validateOp({ ...opShell(), fields: { doneAt: s } })).toMatchObject({ ok: true });
  });
  it('successorId depends only on the task id', () => {
    expect(successorId('T1')).toBe(deterministicId('repeat', 'T1'));
    expect(successorId('T1')).not.toBe(successorId('T2'));
  });
});

function opShell() {
  return {
    opId: '01ARYZ6S41TSV4RRFFQ69G5FAV',
    entity: 'task',
    id: 't',
    kind: 'patch',
    ts: '000000000000001:00000:d',
    deviceId: 'd',
  };
}

describe('nextOccurrenceOps', () => {
  const clockOf = (id: string, wall = 1_800_000_000_000) =>
    createClock(id, { wallNow: () => wall });
  const args = (clock: HLClock, over: Partial<Parameters<typeof nextOccurrenceOps>[0]> = {}) => ({
    task: mkTask(),
    tagIds: ['G1', 'G2'],
    subtasks: subs,
    clock,
    successorExists: false,
    ...over,
  });
  const fold = (list: AnyOp[], m = new Map<string, Stored>()) => {
    for (const o of list) {
      const k = `${o.entity}/${o.id}`;
      m.set(k, applyOp(m.get(k) as never, o as never).next as Stored);
    }
    return m;
  };
  const live = (m: Map<string, Stored>, entity: string) =>
    [...m.entries()].filter(([k, v]) => k.startsWith(entity + '/') && !v.row.deleted);

  it('returns [] when nothing should spawn', () => {
    const c = clockOf('a');
    expect(nextOccurrenceOps(args(c, { task: mkTask({ repeat: null }) }))).toEqual([]);
    expect(nextOccurrenceOps(args(c, { task: mkTask({ done: false }) }))).toEqual([]);
    expect(nextOccurrenceOps(args(c, { task: mkTask({ doneAt: null }) }))).toEqual([]);
    expect(nextOccurrenceOps(args(c, { successorExists: true }))).toEqual([]);
  });
  it('emits task, tag and subtask creates, all valid', () => {
    const ops = nextOccurrenceOps(args(clockOf('a')));
    const newId = successorId('T1');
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
        createdAt: '2026-12-14T08:00:00.000+00:00',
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
  it('rolls forward past the completion day for overdue tasks', () => {
    const t = mkTask({ repeat: { kind: 'days', every: 1 }, dueDate: '2026-12-01', reminder: null });
    const [o] = nextOccurrenceOps(args(clockOf('a'), { task: t }));
    expect(o!.fields).toMatchObject({ dueDate: '2026-12-15' });
    const w = mkTask({
      repeat: { kind: 'weeks', every: 1 },
      dueDate: '2026-11-02',
      reminder: null,
    });
    expect(nextOccurrenceOps(args(clockOf('a'), { task: w }))[0]!.fields).toMatchObject({
      dueDate: '2026-12-21',
    });
    // due today: just the next period
    const d = mkTask({ repeat: { kind: 'days', every: 1 }, dueDate: '2026-12-14', reminder: null });
    expect(nextOccurrenceOps(args(clockOf('a'), { task: d }))[0]!.fields).toMatchObject({
      dueDate: '2026-12-15',
    });
  });
  it('dateless repeat bases on the completion day', () => {
    const t = mkTask({ dueDate: null, reminder: null });
    expect(nextOccurrenceOps(args(clockOf('a'), { task: t }))[0]!.fields).toMatchObject({
      dueDate: '2026-12-21',
    });
  });

  it('1. two devices completing offline converge to one live successor', () => {
    const a = nextOccurrenceOps(args(clockOf('devA')));
    const b = nextOccurrenceOps(args(clockOf('devB', 1_800_000_000_500)));
    expect(a.map((o) => o.id)).toEqual(b.map((o) => o.id));
    const ab = fold([...a, ...b]);
    const ba = fold([...b, ...a]);
    expect(ba).toEqual(ab);
    expect(live(ab, 'task')).toHaveLength(1);
    expect(live(ab, 'taskTag')).toHaveLength(2);
    expect(live(ab, 'subtask')).toHaveLength(2);
  });
  it('2. complete, edit successor, uncomplete, complete again: edit survives', () => {
    const c = clockOf('a');
    const m = fold(nextOccurrenceOps(args(c)));
    const sid = successorId('T1');
    fold([makeOp(c, 'task', sid, 'patch', { title: 'Edited' })], m);
    // caller now reports successorExists for the second completion
    expect(nextOccurrenceOps(args(c, { successorExists: m.has(`task/${sid}`) }))).toEqual([]);
    expect((m.get(`task/${sid}`)!.row as Task).title).toBe('Edited');
  });
  it('3. a deleted successor stays deleted when a late spawn from another device arrives', () => {
    const early = nextOccurrenceOps(args(clockOf('devA', 1_800_000_000_000)));
    const c = clockOf('devB', 1_800_000_009_000);
    const m = fold(nextOccurrenceOps(args(c)));
    fold([makeOp(c, 'task', successorId('T1'), 'delete')], m);
    fold(early, m);
    expect(m.get(`task/${successorId('T1')}`)!.row.deleted).toBe(true);
    expect(live(m, 'task')).toHaveLength(0);
  });
  it('4. dateless repeat completed on different days on two devices: one successor', () => {
    const t = mkTask({ dueDate: null, reminder: null });
    const a = nextOccurrenceOps(
      args(clockOf('devA'), { task: { ...t, doneAt: '2026-12-14T08:00:00.000+00:00' } }),
    );
    const b = nextOccurrenceOps(
      args(clockOf('devB', 1_800_000_100_000), {
        task: { ...t, doneAt: '2026-12-16T08:00:00.000+00:00' },
      }),
    );
    expect(a[0]!.id).toBe(b[0]!.id);
    const ab = fold([...a, ...b]);
    expect(fold([...b, ...a])).toEqual(ab);
    expect(live(ab, 'task')).toHaveLength(1);
  });
});
