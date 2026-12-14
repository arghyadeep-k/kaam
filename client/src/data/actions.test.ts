import { describe, expect, it } from 'vitest';
import { INBOX_LIST_ID, successorId, todayISO, type AnyOp } from '@kaam/shared';
import {
  addSubtask,
  addTag,
  createList,
  createTag,
  createTask,
  deleteList,
  deleteTask,
  quickAdd,
  removeTag,
  saveSmartList,
  setDone,
  setSubtaskDone,
  setTaskTags,
  undo,
  updateSmartList,
  updateTask,
} from './actions';
import { getStore } from './instance';
import { DEFAULT_FILTER } from '@kaam/shared';
import { SyncEngine } from './sync';
import { FakeServer, fakeEnv, testStore } from './testkit';

const tasks = () => getStore().getDataset().tasks;
const only = <T>(a: T[]): T => {
  expect(a).toHaveLength(1);
  return a[0] as T;
};

describe('createTask / quickAdd', () => {
  it('defaults to the Inbox and creates full-field ops in one transaction', async () => {
    const store = await testStore();
    const id = await createTask({ title: ' Pay rent ' });
    expect(tasks()[0]).toMatchObject({ id, title: 'Pay rent', listId: INBOX_LIST_ID, done: false });
    expect(store.outbox()).toHaveLength(1);
    expect(store.outbox()[0]?.op.fields).toMatchObject({ notes: '', repeatOf: null, done: false });
  });

  it('creates tags on the fly with palette colours and reuses existing ones', async () => {
    const store = await testStore();
    await createTask({ title: 'a', tagNames: ['#Home', 'work'] });
    await createTask({ title: 'b', tagNames: ['home'] });
    const tags = store.getDataset().tags;
    expect(tags.map((t) => t.name).sort()).toEqual(['home', 'work']);
    expect(new Set(tags.map((t) => t.color)).size).toBe(2);
    expect(store.getDataset().taskTags).toHaveLength(3);
  });

  it('quickAdd resolves an existing list case-insensitively and creates unknown ones', async () => {
    const store = await testStore();
    const personal = await createList('Personal');
    await quickAdd('Call plumber tomorrow 9am #home ^personal');
    await quickAdd('Buy milk ^Groceries');
    await quickAdd('Misc ^inbox');
    const byTitle = Object.fromEntries(tasks().map((t) => [t.title, t]));
    expect(byTitle['Call plumber']).toMatchObject({ listId: personal, dueTime: '09:00' });
    expect(byTitle['Call plumber']?.dueDate).not.toBeNull();
    expect(byTitle['Misc']?.listId).toBe(INBOX_LIST_ID);
    const groceries = store.getDataset().lists.find((l) => l.name === 'Groceries');
    expect(byTitle['Buy milk']?.listId).toBe(groceries?.id);
    expect(
      store.getDataset().lists.filter((l) => l.name.toLowerCase() === 'personal'),
    ).toHaveLength(1);
    expect(store.getDataset().tags.map((t) => t.name)).toEqual(['home']);
  });

  it('quickAdd returns null for an empty title', async () => {
    await testStore();
    expect(await quickAdd('   ')).toBeNull();
    expect(await quickAdd('#tag ^List')).toBeNull();
    expect(tasks()).toEqual([]);
  });

  it('throws on an invalid op in dev', async () => {
    await testStore();
    await expect(createTask({ title: '' })).rejects.toThrow(/Invalid operation/);
  });

  it('skips an invalid op and records an issue when not strict', async () => {
    const store = await testStore({ strictValidation: false });
    await createTask({ title: '' });
    expect(store.outbox()).toHaveLength(0);
    expect(store.getStatus().issues).toHaveLength(1);
  });
});

describe('setDone and recurrence', () => {
  it('sets done and doneAt, and clears them again', async () => {
    await testStore();
    const id = await createTask({ title: 'x' });
    await setDone(id, true);
    expect(only(tasks())).toMatchObject({ done: true });
    expect(tasks()[0]?.doneAt).toMatch(/[+-]\d\d:\d\d$/);
    await setDone(id, false);
    expect(tasks()[0]).toMatchObject({ done: false, doneAt: null });
  });

  it('spawns the successor exactly once, with tags and subtasks', async () => {
    const store = await testStore();
    const id = await createTask({
      title: 'water plants',
      dueDate: todayISO(),
      repeat: { kind: 'days', every: 2 },
      tagNames: ['home'],
    });
    await addSubtask(id, 'front');
    await setDone(id, true);
    const next = tasks().find((t) => t.id === successorId(id));
    expect(next).toMatchObject({ title: 'water plants', done: false, repeatOf: id });
    expect((next?.dueDate ?? '') > todayISO()).toBe(true);
    expect(store.getDataset().taskTags.filter((t) => t.taskId === next?.id)).toHaveLength(1);
    expect(store.getDataset().subtasks.filter((s) => s.taskId === next?.id)).toHaveLength(1);
    // un-complete and complete again: no second successor, no overwrite
    await setDone(id, false);
    const before = store.outbox().length;
    await setDone(id, true);
    expect(tasks().filter((t) => t.repeatOf === id)).toHaveLength(1);
    expect(store.outbox().length - before).toBe(1); // only the done patch
  });

  it('a live successor (in base or outbox) blocks a spawn; a deleted one is revived exactly once', async () => {
    const store = await testStore();
    const server = new FakeServer();
    const engine = new SyncEngine(store, server.api(), fakeEnv());
    const id = await createTask({
      title: 'r',
      dueDate: todayISO(),
      repeat: { kind: 'weeks', every: 1 },
    });
    await setDone(id, true);
    await engine.syncNow();
    expect(store.pendingCount).toBe(0);
    // live successor in base: completing again does nothing new
    await setDone(id, false);
    await setDone(id, true);
    expect(store.outbox().filter((o) => o.op.kind === 'create')).toHaveLength(0);
    await engine.syncNow();
    // deleted successor: completing again revives it, once
    await deleteTask(successorId(id));
    await engine.syncNow();
    expect(tasks().some((t) => t.id === successorId(id))).toBe(false);
    await setDone(id, false);
    await setDone(id, true);
    expect(tasks().filter((t) => t.id === successorId(id))).toHaveLength(1);
    await setDone(id, false);
    await setDone(id, true);
    expect(
      store.outbox().filter((o) => o.op.kind === 'create' && o.op.id === successorId(id)),
    ).toHaveLength(1);
    await engine.syncNow();
    expect(tasks().filter((t) => t.repeatOf === id)).toHaveLength(1);
  });

  it('does not spawn for a non-repeating task', async () => {
    await testStore();
    const id = await createTask({ title: 'once', dueDate: todayISO() });
    await setDone(id, true);
    expect(tasks()).toHaveLength(1);
  });
});

describe('editing', () => {
  it('updateTask patches only the given fields', async () => {
    const store = await testStore();
    const id = await createTask({ title: 'a', notes: 'n' });
    await updateTask(id, { title: 'b', dueDate: '2026-12-20' });
    expect(tasks()[0]).toMatchObject({ title: 'b', notes: 'n', dueDate: '2026-12-20' });
    const patch = store.outbox().at(-1)?.op as AnyOp;
    expect(Object.keys(patch.fields).sort()).toEqual(['dueDate', 'title']);
  });

  it('setTaskTags / addTag / removeTag keep memberships right, including re-adding', async () => {
    const store = await testStore();
    const id = await createTask({ title: 'a' });
    await setTaskTags(id, ['x', 'y']);
    expect(store.getDataset().taskTags).toHaveLength(2);
    await setTaskTags(id, ['y', 'z']);
    const names = () => {
      const ds = store.getDataset();
      return ds.taskTags.map((tt) => ds.tags.find((t) => t.id === tt.tagId)?.name).sort();
    };
    expect(names()).toEqual(['y', 'z']);
    const x = await createTag('x');
    await addTag(id, 'x');
    expect(names()).toEqual(['x', 'y', 'z']);
    await removeTag(id, x);
    expect(names()).toEqual(['y', 'z']);
    await addTag(id, 'x');
    expect(names()).toEqual(['x', 'y', 'z']);
  });

  it('subtasks add and toggle', async () => {
    const store = await testStore();
    const id = await createTask({ title: 'a' });
    const s = await addSubtask(id, 'one');
    await setSubtaskDone(s, true);
    expect(store.getDataset().subtasks[0]).toMatchObject({ title: 'one', done: true });
  });

  it('deleteList moves tasks to the Inbox, fixes smart lists and refuses the Inbox', async () => {
    const store = await testStore();
    const list = await createList('Work');
    const id = await createTask({ title: 'a', listId: list });
    const sl = await saveSmartList('Work stuff', {
      ...DEFAULT_FILTER,
      view: { list },
      listIds: [list],
    });
    await deleteList(list);
    expect(tasks().find((t) => t.id === id)?.listId).toBe(INBOX_LIST_ID);
    expect(store.getDataset().lists).toHaveLength(0);
    const smart = store.getDataset().smartLists.find((s) => s.id === sl);
    expect(smart?.filter).toMatchObject({ view: { list: INBOX_LIST_ID }, listIds: [] });
    await expect(deleteList(INBOX_LIST_ID)).rejects.toThrow(/Inbox/);
    await updateSmartList(sl, { name: 'Renamed' });
    expect(store.getDataset().smartLists[0]?.name).toBe('Renamed');
  });
});

describe('undo', () => {
  it('withdraws still-pending ops from the outbox', async () => {
    const store = await testStore();
    const id = await createTask({ title: 'a' });
    await updateTask(id, { title: 'b' });
    expect(await undo()).toBe(true);
    expect(tasks()[0]?.title).toBe('a');
    expect(store.outbox()).toHaveLength(1);
    expect(await undo()).toBe(true);
    expect(tasks()).toEqual([]);
    expect(store.outbox()).toHaveLength(0);
    expect(await undo()).toBe(false);
  });

  it('writes inverse ops once the originals were sent', async () => {
    const store = await testStore();
    const server = new FakeServer();
    const engine = new SyncEngine(store, server.api(), fakeEnv());
    const id = await createTask({ title: 'keep', notes: 'n' });
    await engine.syncNow();
    await updateTask(id, { title: 'changed' });
    await engine.syncNow();
    expect(await undo()).toBe(true);
    expect(tasks()[0]?.title).toBe('keep');
    await engine.syncNow();
    expect([...server.rows.values()].find((r) => r.entity === 'task')?.stored.row).toMatchObject({
      title: 'keep',
    });
  });

  it('undoes a delete by re-creating the row with its old fields', async () => {
    const store = await testStore();
    const server = new FakeServer();
    const engine = new SyncEngine(store, server.api(), fakeEnv());
    const id = await createTask({ title: 'precious', notes: 'details', dueDate: '2026-12-25' });
    await engine.syncNow();
    await deleteTask(id);
    await engine.syncNow();
    expect(tasks()).toEqual([]);
    await undo();
    expect(only(tasks())).toMatchObject({
      title: 'precious',
      notes: 'details',
      dueDate: '2026-12-25',
    });
    await engine.syncNow();
    expect(store.pendingCount).toBe(0);
    expect(only(tasks()).title).toBe('precious');
  });

  it('keeps a 20-entry stack', async () => {
    const store = await testStore();
    for (let i = 0; i < 25; i++) await createTask({ title: `t${i}` });
    expect(store.undoStack).toHaveLength(20);
  });

  it('undoes a completion together with its spawned successor', async () => {
    await testStore();
    const id = await createTask({
      title: 'r',
      dueDate: todayISO(),
      repeat: { kind: 'days', every: 1 },
    });
    await setDone(id, true);
    expect(tasks()).toHaveLength(2);
    await undo();
    expect(only(tasks())).toMatchObject({ id, done: false });
  });
});
