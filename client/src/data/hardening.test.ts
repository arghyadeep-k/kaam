import { makeOp } from '@kaam/shared';
import { describe, expect, it } from 'vitest';
import { PUSH_MAX_BYTES, SyncEngine } from './sync';
import { HttpStatusError } from './api';
import { SaveError, createTask, deleteTask, logout, undo, updateTask } from './actions';
import { setEngine } from './instance';
import { FakeServer, fakeEnv, testStore } from './testkit';

describe('undo never withdraws an op that may have reached the server', () => {
  it('marks ops attempted (durably) before pushing, and undo then writes inverse ops', async () => {
    const store = await testStore();
    const server = new FakeServer();
    const engine = new SyncEngine(store, server.api(), fakeEnv());
    const id = await createTask({ title: 'keep me' });
    await engine.syncNow();
    await deleteTask(id);
    server.dropNextPushResponse = true; // applied by the server, response lost
    await engine.syncNow();
    const rec = store.outbox()[0]!;
    expect(rec.state).toBe('pending');
    expect(rec.attempted).toBe(true);
    // the flag is on disk, not just in memory
    expect((await store.db.get('outbox', rec.op.opId))?.attempted).toBe(true);
    expect(await store.removePending([rec.op.opId])).toBe(false);
    expect(await undo()).toBe(true);
    await engine.syncNow();
    expect(store.getDataset().tasks.map((t) => t.title)).toEqual(['keep me']);
    expect(server.rows.get(`task:${id}`)?.stored.row.deleted).toBe(false);
  });

  it('an op undone between selection and attempt is not pushed', async () => {
    const store = await testStore();
    const server = new FakeServer();
    const engine = new SyncEngine(store, server.api(), fakeEnv());
    await createTask({ title: 'never sent' });
    const [op] = store.pendingOps(1);
    expect(await store.removePending([op!.opId])).toBe(true);
    expect((await store.markAttempted([op!.opId])).size).toBe(0);
    await engine.syncNow();
    expect(server.pushes).toHaveLength(0);
  });
});

describe('push batching', () => {
  it('keeps each request under about 1 MB', async () => {
    const store = await testStore();
    const server = new FakeServer();
    const engine = new SyncEngine(store, server.api(), fakeEnv());
    const id = await createTask({ title: 'big' });
    await engine.syncNow();
    for (let i = 0; i < 30; i++) await updateTask(id, { notes: 'x'.repeat(19_000) + i });
    await engine.syncNow();
    expect(store.pendingCount).toBe(0);
    expect(server.pushes.length).toBeGreaterThan(1);
    for (const p of server.pushes) {
      expect(new TextEncoder().encode(JSON.stringify(p)).length).toBeLessThanOrEqual(
        PUSH_MAX_BYTES + 25_000,
      );
    }
  });

  it('halves the batch on a 413 and turns a single oversized op into an issue', async () => {
    const store = await testStore();
    const server = new FakeServer();
    const api = server.api();
    const real = api.push;
    const sizes: number[] = [];
    api.push = async (ops) => {
      sizes.push(ops.length);
      if (
        ops.length > 2 ||
        ops.some(
          (o) =>
            o.fields &&
            'notes' in o.fields &&
            ((o.fields as { notes: string }).notes ?? '').length > 500_000,
        )
      ) {
        throw new HttpStatusError(413);
      }
      return real(ops);
    };
    const engine = new SyncEngine(store, api, fakeEnv());
    const id = await createTask({ title: 't' });
    for (let i = 0; i < 4; i++) await updateTask(id, { notes: `n${i}` });
    // bypasses action validation (notes are capped at 20k chars) to model an oversized op
    await store.commit([makeOp(store.clock, 'task', id, 'patch', { notes: 'H'.repeat(600_000) })]);
    await updateTask(id, { notes: 'after' });
    await engine.syncNow();
    expect(store.pendingCount).toBe(0);
    expect(sizes.slice(0, 3)).toEqual([7, 3, 1]);
    const issues = store.getStatus().issues;
    expect(issues).toHaveLength(1);
    expect(issues[0]?.reason).toBe('Change too large to sync');
    expect(store.getStatus().state).toBe('synced');
    expect(store.getDataset().tasks[0]?.notes).toBe('after');
  });
});

describe('logout', () => {
  it('drops the cached feed token, keeps the outbox, and stops syncing', async () => {
    const store = await testStore();
    const server = new FakeServer();
    const engine = new SyncEngine(store, server.api(), fakeEnv());
    setEngine(engine);
    await engine.syncNow();
    expect(store.getSettings()?.feedToken).toBe('t');
    await createTask({ title: 'queued' });
    await logout();
    expect(store.getSettings()?.feedToken).toBe('');
    expect((await store.db.get('meta', 'settings')) as { feedToken: string }).toMatchObject({
      feedToken: '',
    });
    expect(store.getStatus()).toMatchObject({ state: 'signedOut', pending: 1 });
    setEngine(null);
  });
});

describe('storage failures', () => {
  it('a failed local write throws SaveError, raises the toast flag and changes nothing', async () => {
    const store = await testStore();
    const orig = store.db.transaction.bind(store.db);
    (store.db as unknown as { transaction: unknown }).transaction = () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
    await expect(createTask({ title: 'x' })).rejects.toBeInstanceOf(SaveError);
    expect(store.getSaveError()).toBe("Couldn't save. Storage may be full.");
    expect(store.getDataset().tasks).toEqual([]);
    expect(store.outbox()).toHaveLength(0);
    (store.db as unknown as { transaction: unknown }).transaction = orig;
    await createTask({ title: 'works again' });
    expect(store.getSaveError()).toBeNull();
  });

  it('a version change from another tab closes the connection and is reported', async () => {
    const store = await testStore();
    expect(store.getFatal()).toBeNull();
    store.handleVersionChange();
    expect(store.getFatal()).toBe('versionchange');
  });
});

describe('hybrid clock causality', () => {
  it('a pull persists meta.hlc, so a reload never issues an older timestamp', async () => {
    const server = new FakeServer();
    const fast = await testStore({ wallNow: () => Date.now() + 3_600_000 });
    await createTask({ title: 'from the future' });
    await new SyncEngine(fast, server.api(), fakeEnv()).syncNow();

    const name = `kaam-hlc-${Math.random()}`;
    const a = await testStore({ dbName: name });
    await new SyncEngine(a, server.api(), fakeEnv()).syncNow();
    const seen = (await a.db.get('meta', 'hlc')) as string;
    const serverTop = [...server.rows.values()]
      .map((r) => r.stored.row.updatedAt)
      .sort()
      .at(-1)!;
    expect(seen >= serverTop).toBe(true);
    a.close();
    const b = await testStore({ dbName: name });
    expect(b.clock.now() > serverTop).toBe(true);
  });
});
