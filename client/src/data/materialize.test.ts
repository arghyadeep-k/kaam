import { describe, expect, it } from 'vitest';
import { createClock, makeOp, entityDefaults, type AnyOp, type Task } from '@kaam/shared';
import { materialize, materializeRow, type BaseRow } from './materialize';

const clock = createClock('dev-A', { wallNow: () => 1_700_000_000_000 });
const task = (id: string, over: Partial<Task> = {}): Task => ({
  ...entityDefaults('task', id),
  title: 'base',
  listId: 'L',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '000001700000000000:00000:server',
  ...over,
});
const base = (t: Task): BaseRow => ({ entity: 'task', id: t.id, row: t });
const fullTask = (title: string) => ({
  title,
  listId: 'L',
  dueDate: null,
  dueTime: null,
  repeat: null,
  reminder: null,
  notes: '',
  done: false,
  doneAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  repeatOf: null,
});

describe('materialize', () => {
  it('returns base rows when the outbox is empty, leaving tombstones out', () => {
    const ds = materialize([base(task('a')), base(task('b', { deleted: true }))], []);
    expect(ds.tasks.map((t) => t.id)).toEqual(['a']);
  });

  it('a patch overlays only its fields onto the base row', () => {
    const op = makeOp(clock, 'task', 'a', 'patch', { title: 'edited' }) as AnyOp;
    const ds = materialize([base(task('a', { notes: 'keep' }))], [op]);
    expect(ds.tasks[0]).toMatchObject({ title: 'edited', notes: 'keep' });
  });

  it('replays ops in order: the last one wins, with no clock comparison against the base', () => {
    const o1 = makeOp(clock, 'task', 'a', 'patch', { title: 'one' }) as AnyOp;
    const o2 = makeOp(clock, 'task', 'a', 'patch', { title: 'two' }) as AnyOp;
    // base carries a "newer" updatedAt than the ops; the outbox still wins until the server resolves it
    const ds = materialize(
      [base(task('a', { updatedAt: '999999999999999:00000:server' }))],
      [o1, o2],
    );
    expect(ds.tasks[0]?.title).toBe('two');
  });

  it('a create with no base row starts from the defaults', () => {
    const op = makeOp(clock, 'task', 'n', 'create', fullTask('new')) as AnyOp;
    const ds = materialize([], [op]);
    expect(ds.tasks[0]).toMatchObject({ id: 'n', title: 'new', done: false, deleted: false });
  });

  it('a patch with no row does nothing', () => {
    const op = makeOp(clock, 'task', 'ghost', 'patch', { title: 'x' }) as AnyOp;
    expect(materialize([], [op]).tasks).toEqual([]);
  });

  it('a delete hides the row; a patch afterwards never revives it', () => {
    const del = makeOp(clock, 'task', 'a', 'delete') as AnyOp;
    const patch = makeOp(clock, 'task', 'a', 'patch', { title: 'zombie' }) as AnyOp;
    expect(materialize([base(task('a'))], [del, patch]).tasks).toEqual([]);
    const row = materializeRow('task', 'a', task('a'), [del, patch]);
    expect(row?.deleted).toBe(true);
    expect(row?.title).toBe('zombie');
  });

  it('a later create revives a deleted row', () => {
    const del = makeOp(clock, 'task', 'a', 'delete') as AnyOp;
    const cre = makeOp(clock, 'task', 'a', 'create', fullTask('back')) as AnyOp;
    const ds = materialize([base(task('a'))], [del, cre]);
    expect(ds.tasks[0]).toMatchObject({ title: 'back', deleted: false });
  });

  it('a create over a deleted base row revives it', () => {
    const cre = makeOp(clock, 'task', 'a', 'create', fullTask('again')) as AnyOp;
    const ds = materialize([base(task('a', { deleted: true }))], [cre]);
    expect(ds.tasks.map((t) => t.title)).toEqual(['again']);
  });

  it('updatedAt follows the newest op', () => {
    const op = makeOp(clock, 'task', 'a', 'patch', { title: 'x' }) as AnyOp;
    expect(materializeRow('task', 'a', task('a'), [op])?.updatedAt).toBe(op.ts);
  });

  it('splits rows across the Dataset by entity', () => {
    const t = makeOp(clock, 'tag', 'g', 'create', { name: 'home', color: '#2F4FD8' }) as AnyOp;
    const l = makeOp(clock, 'list', 'l1', 'create', {
      name: 'Home',
      sort: 1,
      createdAt: '2026-01-01T00:00:00.000Z',
    }) as AnyOp;
    const ds = materialize([], [t, l]);
    expect(ds.tags).toHaveLength(1);
    expect(ds.lists).toHaveLength(1);
  });

  it('hides tasks that only ever got a patch on the server (empty title)', () => {
    expect(materialize([base(task('a', { title: '' }))], []).tasks).toEqual([]);
  });
});
