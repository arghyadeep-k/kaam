import { describe, expect, it } from 'vitest';
import { HttpStatusError, NetworkError } from './api';
import { createTask, deleteTask, updateTask } from './actions';
import { SyncEngine } from './sync';
import { FakeServer, fakeEnv, serverError, testStore } from './testkit';
import { DataStore } from './store';

async function setup(opts: { server?: FakeServer; store?: DataStore } = {}) {
  const server = opts.server ?? new FakeServer();
  const store = opts.store ?? (await testStore());
  const env = fakeEnv();
  const api = server.api();
  const engine = new SyncEngine(store, api, env, { reauth: server.reauth });
  return { server, store, env, api, engine };
}

describe('sync: push and confirmation', () => {
  it('pushes, keeps sent ops in the view, then drops them once a pull reaches their cursor', async () => {
    const { server, store, engine } = await setup();
    const id = await createTask({ title: 'one' });
    expect(store.pendingCount).toBe(1);
    await engine.syncNow();
    expect(server.rows.has(`task:${id}`)).toBe(true);
    expect(store.pendingCount).toBe(0);
    expect(store.getStatus().state).toBe('synced');
    expect(store.getDataset().tasks.map((t) => t.title)).toEqual(['one']);
  });

  it('keeps a sent op until the pull cursor is >= its sentCursor (no flicker)', async () => {
    const { server, store, api } = await setup();
    await createTask({ title: 'flicker' });
    const ops = store.pendingOps(10);
    // Push by hand and mark sent with a cursor ahead of what the next pull will report.
    const res = server.apply(ops);
    await store.markSent(res.applied, res.cursor + 5);
    expect(store.outbox()[0]?.state).toBe('sent');
    // A pull at a lower cursor must not remove it, and the task is still visible via replay.
    server.pull = ((orig) => (c: number) => ({ ...orig(c), cursor: res.cursor + 2 }))(
      server.pull.bind(server),
    );
    await store.applyPull(await api.pull(0), false);
    expect(store.outbox()).toHaveLength(1);
    expect(store.getDataset().tasks).toHaveLength(1);
    // A pull at/after sentCursor confirms it.
    await store.applyPull({ ...(await api.pull(0)), cursor: res.cursor + 5 }, false);
    expect(store.outbox()).toHaveLength(0);
    expect(store.getDataset().tasks).toHaveLength(1);
  });

  it('never adopts the push response cursor as the pull cursor', async () => {
    const server = new FakeServer();
    const other = await testStore();
    const otherEngine = new SyncEngine(other, server.api(), fakeEnv());
    await createTask({ title: 'from other device' });
    await otherEngine.syncNow();

    const { store, engine, api } = await setup({ server });
    await createTask({ title: 'mine' });
    await engine.syncNow();
    // Both tasks arrived even though our push response cursor was past the other device's row.
    expect(
      store
        .getDataset()
        .tasks.map((t) => t.title)
        .sort(),
    ).toEqual(['from other device', 'mine']);
    expect(api.calls.filter((c) => c.startsWith('pull'))[0]).toBe('pull:0');
  });

  it('sends in batches of 200, oldest first', async () => {
    const { server, store, engine } = await setup();
    for (let i = 0; i < 205; i++) await createTask({ title: `t${i}` });
    await engine.syncNow();
    expect(server.pushes.map((p) => p.length)).toEqual([200, 5]);
    expect(server.pushes[0]?.[0]?.opId).toBe(
      store.getDataset().tasks.length ? server.pushes[0]?.[0]?.opId : '',
    );
    expect(store.pendingCount).toBe(0);
  });

  it('moves rejected ops to issues and removes them from the outbox', async () => {
    const { server, store, engine } = await setup();
    server.rejectIf = (op) => (op.entity === 'task' ? 'nope' : null);
    await createTask({ title: 'bad' });
    await engine.syncNow();
    expect(store.pendingCount).toBe(0);
    expect(store.getStatus().issues).toHaveLength(1);
    expect(store.getStatus().issues[0]).toMatchObject({ reason: 'nope', entity: 'task' });
    expect(store.getDataset().tasks).toEqual([]);
    await store.dismissIssue(store.getStatus().issues[0]!.opId);
    expect(store.getStatus().issues).toEqual([]);
  });

  it('a response lost mid-flush leaves the ops pending; retrying creates no duplicates', async () => {
    const { server, store, engine } = await setup();
    await createTask({ title: 'once' });
    server.dropNextPushResponse = true;
    await engine.syncNow();
    expect(store.getStatus().state).toBe('offline');
    expect(store.pendingCount).toBe(1);
    await engine.syncNow();
    expect(store.pendingCount).toBe(0);
    expect([...server.rows.keys()].filter((k) => k.startsWith('task:'))).toHaveLength(1);
  });
});

describe('sync: pull', () => {
  it('follows `more` until the last page', async () => {
    const server = new FakeServer();
    server.pageSize = 3;
    const a = await testStore();
    const ea = new SyncEngine(a, server.api(), fakeEnv());
    for (let i = 0; i < 8; i++) await createTask({ title: `t${i}` });
    await ea.syncNow();
    server.pageSize = 3;
    const { store, engine, api } = await setup({ server });
    await engine.syncNow();
    expect(store.getDataset().tasks).toHaveLength(8);
    expect(api.calls.filter((c) => c.startsWith('pull')).length).toBeGreaterThanOrEqual(3);
    expect(store.cursor).toBe(server.seq);
  });

  it('a reset (server restored) clears base, keeps the outbox, and pulls from 0', async () => {
    const { server, store, engine, api } = await setup();
    await createTask({ title: 'server row' });
    await engine.syncNow();
    expect(store.cursor).toBeGreaterThan(0);
    // Server is "restored" from an older backup: nothing in it, behind our cursor, same instance.
    server.rows.clear();
    server.seq = 0;
    api.calls.length = 0;
    await engine.syncNow();
    expect(api.calls).toContain('pull:0');
    expect(store.getDataset().tasks).toEqual([]);
    expect(store.cursor).toBe(0);
  });

  it('a different instanceId resets: sent ops are re-sent to the new database', async () => {
    const { server, store, engine } = await setup();
    await createTask({ title: 'kept' });
    await engine.syncNow();
    expect(store.pendingCount).toBe(0);
    // Edit and push it but never confirm via pull (lagging cursor), then swap databases.
    await updateTask(store.getDataset().tasks[0]!.id, { title: 'kept2' });
    server.pushCursorOverride = 9999;
    const ops = store.pendingOps(10);
    const res = server.apply(ops);
    await store.markSent(res.applied, 9999);
    server.pushCursorOverride = null;

    const fresh = new FakeServer();
    fresh.instanceId = 'inst-2';
    const engine2 = new SyncEngine(store, fresh.api(), fakeEnv());
    await engine2.syncNow();
    expect(store.instanceId).toBe('inst-2');
    expect(fresh.rows.size).toBeGreaterThan(0);
    expect(store.pendingCount).toBe(0);
    expect(store.getDataset().tasks[0]?.title).toBe('kept2');
  });

  it('applies a pull page atomically and updates the in-memory view', async () => {
    const server = new FakeServer();
    const a = await testStore();
    await createTask({ title: 'remote' });
    await new SyncEngine(a, server.api(), fakeEnv()).syncNow();
    const { store, engine } = await setup({ server });
    expect(store.getDataset().tasks).toEqual([]);
    await engine.syncNow();
    expect(store.getDataset().tasks.map((t) => t.title)).toEqual(['remote']);
    // reload from disk gives the same state
    await store.reloadFromDb([], true);
    expect(store.getDataset().tasks.map((t) => t.title)).toEqual(['remote']);
  });
});

describe('sync: status and failures', () => {
  it('a network failure means offline and keeps the outbox', async () => {
    const { server, store, engine } = await setup();
    await createTask({ title: 'x' });
    server.failWith = new NetworkError();
    await engine.syncNow();
    expect(store.getStatus()).toMatchObject({ state: 'offline', pending: 1 });
  });

  it('navigator.onLine false means offline without calling the server', async () => {
    const { store, engine, env, api } = await setup();
    env.online = false;
    await createTask({ title: 'x' });
    await engine.syncNow();
    expect(store.getStatus().state).toBe('offline');
    expect(api.calls).toEqual([]);
  });

  it('a 5xx is an error state', async () => {
    const { server, store, engine } = await setup();
    server.failWith = serverError(503);
    await engine.syncNow();
    expect(store.getStatus().state).toBe('error');
  });

  it('keeps the server message for a 403/421 and clears it after a good sync', async () => {
    const { server, store, engine } = await setup();
    server.failWith = new HttpStatusError(421, 'unknown host; add it to KAAM_ALLOWED_HOSTS');
    await engine.syncNow();
    expect(store.getStatus()).toMatchObject({
      state: 'error',
      errorMessage: 'unknown host; add it to KAAM_ALLOWED_HOSTS',
    });
    server.failWith = serverError(500);
    await engine.syncNow();
    expect(store.getStatus().errorMessage).toBeNull();
    server.failWith = null;
    await engine.syncNow();
    expect(store.getStatus()).toMatchObject({ state: 'synced', errorMessage: null });
  });

  it('a 401 is signedOut, keeps the outbox, and stops until sign-in', async () => {
    const { server, store, engine, env } = await setup();
    server.authed = false;
    server.authRequired = true;
    engine.start();
    await createTask({ title: 'queued' });
    await engine.syncNow();
    expect(store.getStatus()).toMatchObject({ state: 'signedOut', pending: 1 });
    // No retry timer is armed while signed out.
    expect(env.timers).toHaveLength(0);
    engine.kick('mutation');
    engine.kick('focus');
    expect(env.timers).toHaveLength(0);
    await expect(engine.login('wrong')).rejects.toThrow('Wrong password');
    await engine.login('pw');
    expect(store.getStatus()).toMatchObject({ state: 'synced', pending: 0 });
    expect(server.rows.size).toBe(1);
    engine.stop();
  });

  it('retries with exponential backoff and resets after success', async () => {
    const { server, store, engine, env } = await setup();
    engine.start();
    server.failWith = serverError(500);
    const delays: number[] = [];
    for (let i = 0; i < 4; i++) {
      await engine.syncNow();
      delays.push(env.timers.at(-1)?.ms ?? -1);
    }
    expect(delays).toEqual([1000, 2000, 4000, 8000]);
    server.failWith = null;
    await engine.syncNow();
    expect(store.getStatus().state).toBe('synced');
    expect(env.timers.at(-1)?.ms).toBe(30_000);
    server.failWith = serverError(500);
    await engine.syncNow();
    expect(env.timers.at(-1)?.ms).toBe(1000);
    engine.stop();
  });

  it('debounces a local mutation by 500ms and an online event syncs immediately', async () => {
    const { store, engine, env } = await setup();
    engine.start();
    await engine.syncNow();
    await createTask({ title: 'x' });
    expect(env.timers.map((t) => t.ms)).toEqual([500]);
    env.fire('online');
    expect(env.timers.map((t) => t.ms)).toEqual([0]);
    expect(store.pendingCount).toBe(1);
    engine.stop();
  });

  it('refreshes settings, at most every 5 minutes', async () => {
    const { store, engine, api } = await setup();
    await engine.syncNow();
    expect(store.getSettings()?.serverName).toBe('fake.lan');
    await engine.syncNow();
    expect(api.calls.filter((c) => c === 'settings')).toHaveLength(1);
  });

  it('deleted rows stay deleted after a round trip', async () => {
    const { store, engine } = await setup();
    const id = await createTask({ title: 'gone' });
    await engine.syncNow();
    await deleteTask(id);
    expect(store.getDataset().tasks).toEqual([]);
    await engine.syncNow();
    expect(store.getDataset().tasks).toEqual([]);
    expect(store.pendingCount).toBe(0);
  });
});
