import { describe, expect, it } from 'vitest';
import { INBOX_LIST_ID } from './builtins';
import { createClock, encodeHLC, ZERO_HLC } from './hlc';
import { isReservedDeviceId, RESERVED_DEVICE_PREFIXES } from './ops';
import { taskTagId, ulid } from './id';
import {
  applyOp,
  ENTITY_NAMES,
  entityDefaults,
  makeOp,
  rowsEqual,
  validateOp,
  type Stored,
} from './ops';
import type { AnyOp, EntityName, Op, Task } from './types';

const T = (ms: number, c = 0, d = 'a') => encodeHLC(ms, c, d);
function op(over: Partial<Op<'task'>> & { ts: string }): Op<'task'> {
  return {
    opId: ulid(),
    entity: 'task',
    id: 't1',
    kind: 'patch',
    fields: {},
    deviceId: over.ts.split(':')[2]!,
    ...over,
  };
}

describe('entityDefaults', () => {
  it('has a row for every entity', () => {
    for (const e of ENTITY_NAMES) {
      const r = entityDefaults(e, e === 'taskTag' ? 'a:b' : 'x');
      expect(r).toMatchObject({ updatedAt: ZERO_HLC, deleted: false });
    }
    expect(entityDefaults('taskTag', 'T:G')).toMatchObject({ taskId: 'T', tagId: 'G' });
  });
});

describe('applyOp', () => {
  it('create: defaults + fields, all clocks = ts', () => {
    const { next, changed } = applyOp(
      undefined,
      op({ kind: 'create', ts: T(10), fields: { title: 'Hi' } }),
    );
    expect(changed).toBe(true);
    expect(next.row.title).toBe('Hi');
    expect(next.row.notes).toBe('');
    expect(next.row.deleted).toBe(false);
    expect(next.row.updatedAt).toBe(T(10));
    expect(next.clock.title).toBe(T(10));
    expect(next.clock.notes).toBe(T(10));
  });
  it('patch on missing row creates it with ZERO clocks for defaults', () => {
    const { next } = applyOp(undefined, op({ ts: T(10), fields: { title: 'P' } }));
    expect(next.clock.title).toBe(T(10));
    expect(next.clock.notes).toBe(ZERO_HLC);
    expect(next.row.updatedAt).toBe(T(10));
    const { next: n2 } = applyOp(
      next,
      op({ ts: T(5), fields: { notes: 'later-applied-older-ts' } }),
    );
    expect(n2.row.notes).toBe('later-applied-older-ts'); // beats ZERO default
  });
  it('per-field LWW: different fields both survive, same field newest wins', () => {
    let s = applyOp(undefined, op({ kind: 'create', ts: T(1), fields: { title: 'x' } })).next;
    s = applyOp(s, op({ ts: T(20, 0, 'b'), fields: { title: 'B' } })).next;
    s = applyOp(s, op({ ts: T(10, 0, 'a'), fields: { title: 'A', notes: 'n' } })).next;
    expect(s.row.title).toBe('B');
    expect(s.row.notes).toBe('n');
  });
  it('ties on ms/counter break by deviceId', () => {
    let s = applyOp(undefined, op({ kind: 'create', ts: T(1), fields: { title: 'x' } })).next;
    s = applyOp(s, op({ ts: T(5, 0, 'b'), fields: { title: 'B' } })).next;
    s = applyOp(s, op({ ts: T(5, 0, 'a'), fields: { title: 'A' } })).next;
    expect(s.row.title).toBe('B');
  });
  it('re-applying an op is a no-op (changed=false, same object)', () => {
    const o = op({ kind: 'create', ts: T(1), fields: { title: 'x' } });
    const first = applyOp(undefined, o).next;
    const again = applyOp(first, o);
    expect(again.changed).toBe(false);
    expect(again.next).toBe(first);
    const stale = applyOp(first, op({ ts: T(0), fields: { title: 'old' } }));
    expect(stale.changed).toBe(false);
  });
  it('does not mutate its input', () => {
    const s = applyOp(undefined, op({ kind: 'create', ts: T(1), fields: { title: 'x' } })).next;
    const snap = JSON.stringify(s);
    applyOp(s, op({ ts: T(2), fields: { title: 'y' } }));
    expect(JSON.stringify(s)).toBe(snap);
  });
  it('delete is a sticky tombstone', () => {
    let s = applyOp(undefined, op({ kind: 'create', ts: T(1), fields: { title: 'x' } })).next;
    s = applyOp(s, op({ kind: 'delete', ts: T(5) })).next;
    expect(s.row.deleted).toBe(true);
    expect(s.clock._deleted).toBe(T(5));
    expect(s.row.updatedAt).toBe(T(5));
    s = applyOp(s, op({ ts: T(50), fields: { title: 'resurrect?' } })).next;
    expect(s.row.deleted).toBe(true);
    expect(s.row.title).toBe('resurrect?'); // fields still merge
    s = applyOp(s, op({ kind: 'create', ts: T(4), fields: { title: 'stale' } })).next;
    expect(s.row.deleted).toBe(true); // stale create (older than delete)
    s = applyOp(s, op({ ts: T(60), fields: { notes: 'later patch' } })).next;
    expect(s.row.deleted).toBe(true);
    s = applyOp(s, op({ kind: 'delete', ts: T(3) })).next;
    expect(s.clock._deleted).toBe(T(5)); // max
    expect(s.row.updatedAt).toBe(T(60));
  });
  it('a strictly later create revives; a later delete deletes again; ties go to delete', () => {
    let s = applyOp(undefined, op({ kind: 'create', ts: T(1), fields: { title: 'x' } })).next;
    s = applyOp(s, op({ kind: 'delete', ts: T(5) })).next;
    s = applyOp(s, op({ kind: 'create', ts: T(5, 0, 'b'), fields: { title: 'tie' } })).next;
    expect(s.row.deleted).toBe(false); // (5,0,b) > (5,0,a)
    let t = applyOp(undefined, op({ kind: 'create', ts: T(1), fields: { title: 'x' } })).next;
    t = applyOp(t, op({ kind: 'delete', ts: T(5) })).next;
    t = applyOp(t, op({ kind: 'create', ts: T(5), fields: { title: 'tie' } })).next;
    expect(t.row.deleted).toBe(true); // exact tie: delete wins
    t = applyOp(t, op({ kind: 'create', ts: T(9), fields: { title: 'revived' } })).next;
    expect(t.row).toMatchObject({ deleted: false, title: 'revived', updatedAt: T(9) });
    t = applyOp(t, op({ kind: 'delete', ts: T(12) })).next;
    expect(t.row.deleted).toBe(true);
  });
  it('removing then re-adding a taskTag revives it, and delete after re-add deletes again', () => {
    const id = taskTagId('T', 'G');
    const mk = (kind: 'create' | 'delete', ms: number): Op<'taskTag'> => ({
      opId: ulid(),
      entity: 'taskTag',
      id,
      kind,
      fields: kind === 'create' ? { taskId: 'T', tagId: 'G' } : {},
      ts: T(ms),
      deviceId: 'a',
    });
    let s = applyOp(undefined, mk('create', 1)).next;
    s = applyOp(s, mk('delete', 2)).next;
    expect(s.row.deleted).toBe(true);
    s = applyOp(s, mk('create', 3)).next;
    expect(s.row.deleted).toBe(false);
    s = applyOp(s, mk('delete', 4)).next;
    expect(s.row.deleted).toBe(true);
  });
  it('a delete beats an edit from another device even with a later ts', () => {
    let s = applyOp(undefined, op({ kind: 'create', ts: T(1), fields: { title: 'x' } })).next;
    s = applyOp(s, op({ kind: 'delete', ts: T(5, 0, 'a') })).next;
    s = applyOp(s, op({ ts: T(50, 0, 'b'), fields: { title: 'edit' } })).next;
    expect(s.row.deleted).toBe(true);
  });
  it('recurrence spawn: stale create after a newer delete stays deleted', () => {
    let s = applyOp(undefined, op({ kind: 'delete', ts: T(30, 0, 'b') })).next;
    s = applyOp(s, op({ kind: 'create', ts: T(10, 0, 'a'), fields: { title: 'next' } })).next;
    expect(s.row.deleted).toBe(true);
  });
  it('delete on a missing row creates a tombstone', () => {
    const { next, changed } = applyOp(undefined, op({ kind: 'delete', ts: T(9) }));
    expect(changed).toBe(true);
    expect(next.row.deleted).toBe(true);
    expect(next.row.title).toBe('');
  });
  it('ignores reserved and unknown keys', () => {
    const o = op({
      ts: T(2),
      fields: { title: 'k', id: 'evil', deleted: true, bogus: 1 } as never,
    });
    const { next } = applyOp(undefined, o);
    expect(next.row.id).toBe('t1');
    expect(next.row.deleted).toBe(false);
    expect('bogus' in next.row).toBe(false);
  });
  it('clones object values so rows do not alias op payloads', () => {
    const o = op({ ts: T(2), fields: { repeat: { kind: 'days', every: 2 } } });
    const { next } = applyOp(undefined, o);
    expect(next.row.repeat).toEqual({ kind: 'days', every: 2 });
    expect(next.row.repeat).not.toBe((o.fields as Partial<Task>).repeat);
  });
});

describe('rowsEqual', () => {
  it('deep, key-order insensitive', () => {
    expect(rowsEqual({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 })).toBe(true);
    expect(rowsEqual({ a: 1 }, { a: 2 })).toBe(false);
    expect(rowsEqual({ a: 1 }, { a: 1, b: 1 })).toBe(false);
    expect(rowsEqual([1], { 0: 1 })).toBe(false);
    expect(rowsEqual(null, {})).toBe(false);
    expect(rowsEqual(null, null)).toBe(true);
  });
});

// ---- convergence property ----
function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('convergence', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    it(`any order, with duplicates, gives identical results (seed ${seed})`, () => {
      const rnd = prng(seed);
      const pick = <X>(xs: readonly X[]): X => xs[Math.floor(rnd() * xs.length)]!;
      const devices = ['dA', 'dB', 'dC'];
      const clocks = devices.map((d) =>
        createClock(d, { wallNow: () => 1000 + Math.floor(rnd() * 20) }),
      );
      const gens: (() => Partial<Task>)[] = [
        () => ({ title: pick(['a', 'b', 'c', 'd']) }),
        () => ({ notes: pick(['', 'n1', 'n2']) }),
        () => ({ done: rnd() < 0.5 }),
        () => ({ dueDate: pick([null, '2026-01-01', '2026-02-02']) }),
        () => ({
          repeat: pick([
            null,
            { kind: 'days' as const, every: 2 },
            { kind: 'monthlyOn' as const, day: 5 },
          ]),
        }),
        () => ({ title: pick(['x', 'y']), done: rnd() < 0.5, listId: pick(['L1', 'L2']) }),
      ];
      const ops: Op<'task'>[] = [];
      for (let i = 0; i < 30; i++) {
        const c = pick(clocks);
        const r = rnd();
        const kind = r < 0.25 ? 'create' : r < 0.45 ? 'delete' : 'patch';
        const fields = kind === 'delete' ? {} : { ...pick(gens)() };
        ops.push(makeOp(c, 'task', 't1', kind, fields));
        if (rnd() < 0.3) c.receive(pick(ops).ts);
      }
      const fold = (list: Op<'task'>[]) => {
        let s: Stored<'task'> | undefined;
        for (const o of list) s = applyOp(s, o).next;
        return s;
      };
      const reference = fold(ops);
      for (let p = 0; p < 50; p++) {
        const shuffled = [...ops, ...ops.filter(() => rnd() < 0.4)];
        for (let i = shuffled.length - 1; i > 0; i--) {
          const j = Math.floor(rnd() * (i + 1));
          [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
        }
        expect(fold(shuffled)).toEqual(reference);
      }
    });
  }
  it('works for taskTag create/delete races', () => {
    const a = createClock('a', { wallNow: () => 10 });
    const b = createClock('b', { wallNow: () => 11 });
    const id = taskTagId('T', 'G');
    const list = [
      makeOp(a, 'taskTag', id, 'create', { taskId: 'T', tagId: 'G' }),
      makeOp(b, 'taskTag', id, 'delete'),
      makeOp(a, 'taskTag', id, 'create', { taskId: 'T', tagId: 'G' }),
    ];
    const run = (xs: Op<'taskTag'>[]) =>
      xs.reduce<Stored<'taskTag'> | undefined>((s, o) => applyOp(s, o).next, undefined);
    expect(run(list)).toEqual(run([...list].reverse()));
    // delete (b, 11) beats creates at 10 regardless of order
    expect(run(list)!.row.deleted).toBe(true);
  });
});

// ---- validation ----
const D = 'dev1';
const base = (over: Record<string, unknown>) => ({
  opId: ulid(),
  entity: 'task',
  id: 't1',
  kind: 'patch',
  fields: {},
  ts: encodeHLC(5, 0, D),
  deviceId: D,
  ...over,
});

describe('tag sort', () => {
  const create = (fields: Record<string, unknown>) =>
    validateOp(base({ entity: 'tag', id: 'g1', kind: 'create', fields }));
  it('a tag create without sort is still valid (old clients); a bad sort is not', () => {
    expect(create({ name: 'home', color: '#C2410C', sort: 3 }).ok).toBe(true);
    expect(create({ name: 'home', color: '#C2410C' }).ok).toBe(true);
    expect(create({ name: 'home', color: '#C2410C', sort: '3' }).ok).toBe(false);
    expect(create({ name: 'home', color: '#C2410C', sort: Infinity }).ok).toBe(false);
  });
  it('a patch may change just the sort', () => {
    expect(validateOp(base({ entity: 'tag', id: 'g1', fields: { sort: 2 } })).ok).toBe(true);
  });
  it('entityDefaults gives a tag sort 0', () => {
    expect(entityDefaults('tag', 'g1')).toMatchObject({ sort: 0 });
  });
});

describe('validateOp accepts', () => {
  const ok: [string, Record<string, unknown>][] = [
    [
      'task create full',
      base({
        kind: 'create',
        fields: {
          title: 'T',
          listId: 'L1',
          dueDate: '2026-02-28',
          dueTime: '09:30',
          repeat: { kind: 'weeks', every: 2 },
          reminder: '2026-02-28T09:00',
          notes: 'n',
          done: false,
          doneAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          repeatOf: null,
        },
      }),
    ],
    [
      'task patch nulls',
      base({ fields: { dueDate: null, dueTime: null, repeat: null, reminder: null } }),
    ],
    ['monthlyOn', base({ fields: { repeat: { kind: 'monthlyOn', day: 31 } } })],
    ['doneAt instant', base({ fields: { doneAt: '2026-01-01T10:00:00Z' } })],
    ['task delete', base({ kind: 'delete' })],
    [
      'list',
      base({
        entity: 'list',
        id: 'l1',
        fields: { name: 'Home', sort: 1.5, createdAt: '2026-01-01T00:00:00Z' },
      }),
    ],
    [
      'tag',
      base({ entity: 'tag', id: 'g1', fields: { name: 'home-2_x', color: '#aBc123', sort: 0 } }),
    ],
    [
      'taskTag',
      base({ entity: 'taskTag', id: 'T:G', kind: 'create', fields: { taskId: 'T', tagId: 'G' } }),
    ],
    [
      'subtask',
      base({
        entity: 'subtask',
        id: 's1',
        fields: { taskId: 'T', title: 'x', done: true, sort: 0 },
      }),
    ],
    [
      'smartList',
      base({
        entity: 'smartList',
        id: 'sl1',
        fields: {
          name: 'S',
          sort: 0,
          filter: {
            view: { list: 'L' },
            tagIds: ['a'],
            mode: 'all',
            listIds: [],
            due: 'week',
            showDone: true,
            search: 'q',
          },
        },
      }),
    ],
  ];
  it.each(ok)('%s', (_n, o) => {
    const r = validateOp(o);
    expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
  });
});

describe('validateOp rejects', () => {
  const long = (n: number) => 'x'.repeat(n);
  const bad: [string, unknown, RegExp][] = [
    ['non-object', 5, /object/],
    ['unknown top-level key', base({ extra: 1 }), /unknown key 'extra'/],
    ['bad opId', base({ opId: 'abc' }), /opId/],
    ['bad entity', base({ entity: 'nope' }), /Unknown entity/],
    ['bad kind', base({ kind: 'upsert' }), /kind/],
    ['bad ts', base({ ts: 'nope' }), /ts/],
    ['deviceId with colon', base({ deviceId: 'a:b', ts: encodeHLC(5, 0, 'ab') }), /deviceId/],
    ['ts/deviceId mismatch', base({ deviceId: 'other' }), /does not match/],
    ['delete with fields', base({ kind: 'delete', fields: { title: 'x' } }), /delete/],
    ['reserved id', base({ fields: { id: 'x' } }), /'id'/],
    ['reserved updatedAt', base({ fields: { updatedAt: 'x' } }), /updatedAt/],
    ['reserved deleted', base({ fields: { deleted: true } }), /deleted/],
    ['unknown field', base({ fields: { bogus: 1 } }), /unknown field 'bogus'/],
    ['empty title', base({ fields: { title: '' } }), /title/],
    ['501-char title', base({ fields: { title: long(501) } }), /title/],
    ['notes too long', base({ fields: { notes: long(20001) } }), /notes/],
    ['bad dueDate', base({ fields: { dueDate: '2026-02-30' } }), /dueDate/],
    ['bad dueTime', base({ fields: { dueTime: '24:00' } }), /dueTime/],
    ['bad dueTime 2', base({ fields: { dueTime: '9:00' } }), /dueTime/],
    ['bad reminder', base({ fields: { reminder: '2026-02-28 09:00' } }), /reminder/],
    ['bad reminder date', base({ fields: { reminder: '2026-02-30T09:00' } }), /reminder/],
    ['repeat every 0', base({ fields: { repeat: { kind: 'days', every: 0 } } }), /repeat/],
    ['repeat every 1000', base({ fields: { repeat: { kind: 'days', every: 1000 } } }), /repeat/],
    ['repeat day 32', base({ fields: { repeat: { kind: 'monthlyOn', day: 32 } } }), /repeat/],
    ['repeat extra key', base({ fields: { repeat: { kind: 'days', every: 1, x: 1 } } }), /repeat/],
    ['done not boolean', base({ fields: { done: 'yes' } }), /done/],
    ['doneAt not instant', base({ fields: { doneAt: 'yesterday' } }), /doneAt/],
    ['bad listId', base({ fields: { listId: 'has space' } }), /listId/],
    ['list name empty', base({ entity: 'list', id: 'l', fields: { name: '' } }), /name/],
    ['list name 101', base({ entity: 'list', id: 'l', fields: { name: long(101) } }), /name/],
    ['list sort NaN-ish', base({ entity: 'list', id: 'l', fields: { sort: '1' } }), /sort/],
    ['tag uppercase', base({ entity: 'tag', id: 'g', fields: { name: 'Home' } }), /name/],
    ['tag with #', base({ entity: 'tag', id: 'g', fields: { name: '#home' } }), /name/],
    ['tag 41 chars', base({ entity: 'tag', id: 'g', fields: { name: long(41) } }), /name/],
    ['tag color', base({ entity: 'tag', id: 'g', fields: { color: '#fff' } }), /color/],
    [
      'taskTag id mismatch',
      base({ entity: 'taskTag', id: 'T:X', kind: 'create', fields: { taskId: 'T', tagId: 'G' } }),
      /taskTag/,
    ],
    [
      'taskTag id shape',
      base({ entity: 'taskTag', id: 'TG', kind: 'create', fields: {} }),
      /taskTag/,
    ],
    ['subtask empty title', base({ entity: 'subtask', id: 's', fields: { title: '' } }), /title/],
    [
      'smartList bad filter',
      base({ entity: 'smartList', id: 's', fields: { filter: { view: 'all' } } }),
      /filter/,
    ],
    [
      'smartList bad view',
      base({
        entity: 'smartList',
        id: 's',
        fields: {
          filter: {
            view: 'zzz',
            tagIds: [],
            mode: 'any',
            listIds: [],
            due: 'any',
            showDone: false,
            search: '',
          },
        },
      }),
      /filter/,
    ],
  ];
  it.each(bad)('%s', (_n, o, re) => {
    const r = validateOp(o);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(re);
  });
});

describe('validateOp hardening', () => {
  const fullTask = {
    title: 'T',
    listId: 'L1',
    dueDate: null,
    dueTime: null,
    repeat: null,
    reminder: null,
    notes: '',
    done: false,
    doneAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    repeatOf: null,
  };
  it('creates need the full schema; patches stay partial', () => {
    expect(validateOp(base({ kind: 'create', fields: fullTask })).ok).toBe(true);
    const missing: Record<string, unknown> = { ...fullTask };
    delete missing.notes;
    const r = validateOp(base({ kind: 'create', fields: missing }));
    expect(r.ok).toBe(false);
    expect(validateOp(base({ kind: 'create', fields: { title: 'x' } })).ok).toBe(false);
    expect(validateOp(base({ kind: 'patch', fields: { title: 'x' } })).ok).toBe(true);
    const lc = validateOp(base({ entity: 'list', id: 'l', kind: 'create', fields: { name: 'n' } }));
    expect(lc.ok).toBe(false);
  });
  it('months anchorDay is optional on create and bounded 1..31', () => {
    const mk = (repeat: unknown) =>
      validateOp(base({ kind: 'create', fields: { ...fullTask, repeat } }));
    expect(mk({ kind: 'months', every: 1 }).ok).toBe(true);
    expect(mk({ kind: 'months', every: 1, anchorDay: 31 }).ok).toBe(true);
    expect(mk({ kind: 'months', every: 1, anchorDay: 0 }).ok).toBe(false);
    expect(mk({ kind: 'months', every: 1, anchorDay: 32 }).ok).toBe(false);
    expect(mk({ kind: 'days', every: 1, anchorDay: 3 }).ok).toBe(false);
  });
  it('deviceId charset', () => {
    for (const d of ['a', 'Dev_1-x', 'x'.repeat(40)]) {
      expect(validateOp(base({ deviceId: d, ts: encodeHLC(5, 0, d) })).ok).toBe(true);
    }
    for (const d of ['a b', 'a\n', 'x'.repeat(41), '', 'é']) {
      const ts = d.includes(':') ? 'x' : `000000000000005:00000:${d}`;
      expect(validateOp(base({ deviceId: d, ts })).ok, JSON.stringify(d)).toBe(false);
    }
    expect(validateOp(base({ deviceId: 'a:b', ts: '000000000000005:00000:a:b' })).ok).toBe(false);
  });
  it('reserved device ids', () => {
    expect(RESERVED_DEVICE_PREFIXES).toEqual(['server', 'seed']);
    for (const d of ['server', 'SERVER', 'seed', 'server-1', 'seed_x'])
      expect(isReservedDeviceId(d)).toBe(true);
    for (const d of ['seeder', 'servers', 'ABCDE12345', 'web'])
      expect(isReservedDeviceId(d)).toBe(false);
  });
  it('taskTag: patch cannot change taskId/tagId; create needs both and a matching id', () => {
    const tt = (kind: string, fields: unknown, id = 'T:G') =>
      validateOp(base({ entity: 'taskTag', id, kind, fields }));
    expect(tt('patch', { taskId: 'T' }).ok).toBe(false);
    expect(tt('patch', { tagId: 'G' }).ok).toBe(false);
    expect(tt('create', { taskId: 'T' }).ok).toBe(false);
    expect(tt('create', { taskId: 'T', tagId: 'G' }).ok).toBe(true);
    expect(tt('create', { taskId: 'T', tagId: 'X' }).ok).toBe(false);
  });
  it('rejects prototype-pollution keys at any depth', () => {
    const parse = (s: string) => JSON.parse(s) as unknown;
    const cases = [
      '{"__proto__":{"x":1}}',
      '{"repeat":{"kind":"days","every":1,"__proto__":{}}}',
      '{"repeat":{"constructor":1}}',
      '{"notes":"ok","prototype":1}',
    ];
    for (const c of cases) {
      expect(validateOp(base({ fields: parse(c) })).ok, c).toBe(false);
    }
    const sl = validateOp(
      base({
        entity: 'smartList',
        id: 's',
        fields: { filter: parse('{"view":"all","constructor":1}') },
      }),
    );
    expect(sl.ok).toBe(false);
  });
  it('tag names must start with a letter', () => {
    const t = (name: string) => validateOp(base({ entity: 'tag', id: 'g', fields: { name } })).ok;
    expect(t('home')).toBe(true);
    expect(t('123')).toBe(false);
    expect(t('9lives')).toBe(false);
  });
  it('equal (ms, counter) from different devices still orders deterministically in applyOp', () => {
    const o1 = op({ ts: T(5, 1, 'devA'), fields: { title: 'A' } });
    const o2 = op({ ts: T(5, 1, 'devB'), fields: { title: 'B' } });
    const x = applyOp(applyOp(undefined, o1).next, o2).next;
    const y = applyOp(applyOp(undefined, o2).next, o1).next;
    expect(x).toEqual(y);
    expect(x.row.title).toBe('B');
  });
});

describe('makeOp', () => {
  it('builds valid ops stamped by the clock', () => {
    const c = createClock('devX', { wallNow: () => 1_700_000_000_000 });
    const entities: EntityName[] = ['task'];
    expect(entities).toHaveLength(1);
    const o = makeOp(c, 'task', 't9', 'patch', { title: 'x' });
    expect(o).toMatchObject({
      entity: 'task',
      id: 't9',
      kind: 'patch',
      deviceId: 'devX',
      fields: { title: 'x' },
    });
    expect(validateOp(o)).toMatchObject({ ok: true });
    const d = makeOp(c, 'task', 't9', 'delete', { title: 'ignored' });
    expect(d.fields).toEqual({});
    expect(d.ts > o.ts).toBe(true);
    expect(makeOp(c, 'list', 'l', 'patch').fields).toEqual({});
    const r = validateOp(d as AnyOp);
    expect(r.ok).toBe(true);
  });
});

describe('validateOp: the Inbox', () => {
  it('rejects deleting the Inbox but allows renaming it', () => {
    const clock = createClock('dev');
    const del = validateOp(makeOp(clock, 'list', INBOX_LIST_ID, 'delete'));
    expect(del).toEqual({ ok: false, reason: "The Inbox can't be deleted" });
    expect(validateOp(makeOp(clock, 'list', INBOX_LIST_ID, 'patch', { name: 'Home' })).ok).toBe(
      true,
    );
    expect(validateOp(makeOp(clock, 'list', 'other', 'delete')).ok).toBe(true);
  });
});
