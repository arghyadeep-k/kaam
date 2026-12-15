import {
  ENTITY_NAMES,
  INBOX_LIST_ID,
  nextOccurrenceOps,
  nextTagSort,
  successorId,
  validateOp,
  type Subtask,
  type Task,
} from '@kaam/shared';
import { describe, expect, it } from 'vitest';
import { createServer } from './app';
import { MIGRATIONS, migrate, openDb } from './db';
import { PULL_PAGE_SIZE } from './store';
import { seed } from './seed';
import { Device, FIXED_NOW, json, makeServer, pull, push, taskFields, testConfig } from './testkit';

const T0 = Date.UTC(2026, 11, 14, 12);

const liveTasks = async (app: Parameters<typeof pull>[0]) =>
  (await pull(app)).changes.task.filter((t) => !t.deleted);

describe('migrations', () => {
  it('creates the schema, records versions and is re-runnable', () => {
    const db = openDb(':memory:');
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
    ).map((r) => r.name);
    for (const t of [
      'tasks',
      'lists',
      'tags',
      'task_tags',
      'subtasks',
      'smart_lists',
      'applied_ops',
      'meta',
      'revoked_sessions',
      'migrations',
    ]) {
      expect(tables).toContain(t);
    }
    const cols = (db.prepare('PRAGMA table_info(tasks)').all() as { name: string }[]).map(
      (c) => c.name,
    );
    expect(cols).toEqual(['id', 'data', 'clock', 'deleted', 'seq']);
    expect(migrate(db)).toBe(MIGRATIONS.length);
    const rows = db.prepare('SELECT version FROM migrations').all();
    expect(rows).toHaveLength(MIGRATIONS.length);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(0);
  });

  it('seeds meta: seq, session secret, feed token', () => {
    const s = makeServer();
    expect(s.store.seq).toBe(1); // the built-in Inbox
    expect(s.store.instanceId).toMatch(/^[0-9a-f]{32}$/);
    expect(s.store.sessionSecret).toMatch(/^[0-9a-f]{64}$/);
    expect(s.store.feedToken).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });
});

describe('pull and push', () => {
  it('pulls with a cursor and includes tombstones', async () => {
    const { app, store } = makeServer();
    const base = store.seq;
    const a = new Device('devA', T0);
    const r1 = await push(app, [
      a.op('list', 'list1', 'create', {
        name: 'Inbox',
        sort: 0,
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
      a.op('task', 't1', 'create', taskFields({ title: 'one' })),
    ]);
    expect(r1.rejected).toEqual([]);
    expect(r1.cursor).toBe(base + 2);
    const full = await pull(app, 0);
    expect(full.cursor).toBe(base + 2);
    expect(full.changes.list).toHaveLength(2); // plus the Inbox
    expect(full.changes.task).toHaveLength(1);

    expect((await pull(app, base + 2)).changes.task).toEqual([]);

    const r2 = await push(app, [a.op('task', 't1', 'delete')]);
    expect(r2.cursor).toBe(base + 3);
    const inc = await pull(app, base + 2);
    expect(inc.cursor).toBe(base + 3);
    expect(inc.changes.task).toHaveLength(1);
    expect(inc.changes.task[0]).toMatchObject({ id: 't1', deleted: true });
    expect(inc.changes.list).toEqual([]);
  });

  it('is idempotent: replaying a batch does not move the cursor or change rows', async () => {
    const { app } = makeServer();
    const a = new Device('devA', T0);
    const ops = [
      a.op('task', 't1', 'create', taskFields()),
      a.op('task', 't1', 'patch', { title: 'renamed' }),
    ];
    const r1 = await push(app, ops);
    const before = await pull(app);
    const r2 = await push(app, ops);
    expect(r2.applied).toEqual(r1.applied);
    expect(r2.cursor).toBe(r1.cursor);
    expect(await pull(app)).toEqual(before);
  });

  it('does not let a rejected op block the rest of the batch', async () => {
    const { app } = makeServer();
    const a = new Device('devA', T0);
    const good1 = a.op('task', 't1', 'create', taskFields());
    const bad = a.op('task', 't2', 'create', taskFields({ title: '' }));
    const good2 = a.op('task', 't3', 'create', taskFields());
    const r = await push(app, [good1, bad, 'nonsense', good2]);
    expect(r.applied).toEqual([good1.opId, good2.opId]);
    expect(r.rejected).toHaveLength(2);
    expect(r.rejected[0]).toMatchObject({ opId: bad.opId });
    expect(r.rejected[0]?.reason).toContain('title');
    expect(r.rejected[1]).toMatchObject({ opId: '' });
    expect((await liveTasks(app)).map((t) => t.id).sort()).toEqual(['t1', 't3']);
  });

  it('rejects more than 500 ops with 413 and applies nothing', async () => {
    const { app, store } = makeServer();
    const a = new Device('devA', T0);
    const ops = Array.from({ length: 501 }, (_, i) =>
      a.op('task', `t${i}`, 'create', taskFields()),
    );
    const res = await app.request('/api/sync', json({ ops }));
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: expect.any(String) });
    expect(store.seq).toBe(1);
    const ok = await app.request('/api/sync', json({ ops: ops.slice(0, 500) }));
    expect(ok.status).toBe(200);
  });

  it('400s on malformed bodies with the error shape', async () => {
    const { app } = makeServer();
    const r1 = await app.request('/api/sync', json({ nope: 1 }));
    expect(r1.status).toBe(400);
    expect(await r1.json()).toEqual({ error: expect.any(String) });
    const r2 = await app.request('/api/sync', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    });
    expect(r2.status).toBe(400);
    expect((await app.request('/api/sync?cursor=abc')).status).toBe(400);
  });
});

describe('per-field conflict resolution (two devices)', () => {
  const setup = async () => {
    const s = makeServer();
    const a = new Device('devA', T0);
    const b = new Device('devB', T0);
    await push(s.app, [a.op('task', 't1', 'create', taskFields({ title: 'base' }))]);
    return { ...s, a, b };
  };
  const get = async (app: Parameters<typeof pull>[0]) =>
    (await pull(app)).changes.task.find((t) => t.id === 't1') as Task;

  it('keeps edits to different fields from both devices', async () => {
    const { app, a, b } = await setup();
    await push(app, [b.at(T0 + 2000).op('task', 't1', 'patch', { notes: 'from B' })]);
    await push(app, [a.at(T0 + 1000).op('task', 't1', 'patch', { title: 'from A' })]);
    expect(await get(app)).toMatchObject({ title: 'from A', notes: 'from B' });
  });

  it('later HLC wins on the same field regardless of arrival order', async () => {
    const { app, a, b } = await setup();
    const early = a.at(T0 + 1000).op('task', 't1', 'patch', { title: 'early' });
    const late = b.at(T0 + 5000).op('task', 't1', 'patch', { title: 'late' });
    await push(app, [late]);
    await push(app, [early]);
    expect((await get(app)).title).toBe('late');
  });

  it('delete beats a later edit', async () => {
    const { app, a, b } = await setup();
    await push(app, [a.at(T0 + 1000).op('task', 't1', 'delete')]);
    await push(app, [b.at(T0 + 9000).op('task', 't1', 'patch', { title: 'zombie' })]);
    const t = await get(app);
    expect(t.deleted).toBe(true);
    expect(t.title).toBe('zombie'); // field merges, but the row stays a tombstone
  });

  it('delete after edit stays deleted', async () => {
    const { app, a, b } = await setup();
    await push(app, [b.at(T0 + 9000).op('task', 't1', 'patch', { title: 'edit' })]);
    await push(app, [a.at(T0 + 1000).op('task', 't1', 'delete')]);
    expect((await get(app)).deleted).toBe(true);
  });

  it('converges under out-of-order delivery (patch before create)', async () => {
    const x = makeServer();
    const y = makeServer();
    const a = new Device('devA', T0);
    const b = new Device('devB', T0);
    const create = a.at(T0).op('task', 'n1', 'create', taskFields({ title: 'created' }));
    const p1 = b.at(T0 + 3000).op('task', 'n1', 'patch', { notes: 'later note' });
    const p2 = a.at(T0 + 2000).op('task', 'n1', 'patch', { title: 'renamed' });
    await push(x.app, [create, p1, p2]);
    await push(y.app, [p2]);
    await push(y.app, [p1]);
    await push(y.app, [create]);
    const norm = async (app: Parameters<typeof pull>[0]) =>
      (await pull(app)).changes.task.find((t) => t.id === 'n1');
    expect(await norm(x.app)).toEqual(await norm(y.app));
    expect(await norm(x.app)).toMatchObject({ title: 'renamed', notes: 'later note' });
  });
});

describe('recurrence', () => {
  const DONE_AT = '2026-12-14T12:00:00.000Z';
  const bootstrap = async (app: Parameters<typeof pull>[0], a: Device) => {
    await push(app, [
      a.op('tag', 'tag1', 'create', { name: 'home', color: '#C2410C' }),
      a.op(
        'task',
        'rep1',
        'create',
        taskFields({
          title: 'Water plants',
          dueDate: '2026-12-14',
          repeat: { kind: 'days', every: 7 },
        }),
      ),
      a.op('taskTag', 'rep1:tag1', 'create', { taskId: 'rep1', tagId: 'tag1' }),
      a.op('subtask', 'sub1', 'create', { taskId: 'rep1', title: 'Fill can', done: true, sort: 0 }),
    ]);
  };

  // A client completes the task offline and also spawns the successor locally.
  const completion = (d: Device, at: number, task: Task, subs: Subtask[]) => {
    d.at(at);
    const done = d.op('task', 'rep1', 'patch', { done: true, doneAt: DONE_AT });
    const next = nextOccurrenceOps({
      task: { ...task, done: true, doneAt: DONE_AT },
      tagIds: ['tag1'],
      subtasks: subs,
      clock: d.clock,
      successorExists: false,
    });
    return { done, next };
  };

  const snapshot = async (app: Parameters<typeof pull>[0]) => {
    const snap = await pull(app);
    return { task: snap.changes.task[0] as Task, subs: snap.changes.subtask as Subtask[] };
  };

  for (const order of ['A then B', 'B then A'] as const) {
    it(`two devices completing offline yield exactly one next task (${order})`, async () => {
      const { app } = makeServer();
      const a = new Device('devA', T0);
      const b = new Device('devB', T0);
      await bootstrap(app, a);
      const { task, subs } = await snapshot(app);
      const opsA = completion(a, T0 + 1000, task, subs);
      const opsB = completion(b, T0 + 2000, task, subs);
      const flat = (o: typeof opsA) => [o.done, ...o.next];
      if (order === 'A then B') {
        await push(app, flat(opsA));
        await push(app, flat(opsB));
      } else {
        await push(app, flat(opsB));
        await push(app, flat(opsA));
      }
      const after = await pull(app);
      const tasks = after.changes.task.filter((t) => !t.deleted);
      expect(tasks).toHaveLength(2);
      const next = tasks.find((t) => t.id !== 'rep1') as Task;
      expect(next).toMatchObject({
        id: successorId('rep1'),
        dueDate: '2026-12-21',
        done: false,
        repeatOf: 'rep1',
        title: 'Water plants',
      });
      const tts = after.changes.taskTag.filter((t) => !t.deleted && t.taskId === next.id);
      expect(tts.map((t) => t.tagId)).toEqual(['tag1']);
      const subsNext = after.changes.subtask.filter((s) => s.taskId === next.id);
      expect(subsNext).toHaveLength(1);
      expect(subsNext[0]).toMatchObject({ title: 'Fill can', done: false });
    });
  }

  it('the sync path does not spawn: a bare completion yields no successor', async () => {
    const { app } = makeServer();
    const a = new Device('devA', T0);
    await bootstrap(app, a);
    await push(app, [a.at(T0 + 1000).op('task', 'rep1', 'patch', { done: true, doneAt: DONE_AT })]);
    const tasks = await liveTasks(app);
    expect(tasks.map((t) => t.id)).toEqual(['rep1']);
  });

  it('a completion plus the client spawn ops gives exactly one successor, even replayed', async () => {
    const { app } = makeServer();
    const a = new Device('devA', T0);
    await bootstrap(app, a);
    const { task, subs } = await snapshot(app);
    const { done, next } = completion(a, T0 + 1000, task, subs);
    await push(app, [done, ...next]);
    await push(app, [done, ...next]);
    expect(await liveTasks(app)).toHaveLength(2);
  });

  it('an offline edit of the successor survives sync', async () => {
    const { app } = makeServer();
    const a = new Device('devA', T0);
    await bootstrap(app, a);
    const { task, subs } = await snapshot(app);
    const { done, next } = completion(a, T0 + 1000, task, subs);
    const edit = a
      .at(T0 + 5000)
      .op('task', successorId('rep1'), 'patch', { title: 'Only the ferns', dueTime: '18:00' });
    await push(app, [done, ...next, edit]);
    const t = (await liveTasks(app)).find((x) => x.id === successorId('rep1')) as Task;
    expect(t).toMatchObject({ title: 'Only the ferns', dueTime: '18:00' });
  });

  it('an offline delete of the successor survives sync', async () => {
    const { app } = makeServer();
    const a = new Device('devA', T0);
    await bootstrap(app, a);
    const { task, subs } = await snapshot(app);
    const { done, next } = completion(a, T0 + 1000, task, subs);
    const del = a.at(T0 + 5000).op('task', successorId('rep1'), 'delete');
    await push(app, [done, ...next, del]);
    expect((await liveTasks(app)).map((t) => t.id)).toEqual(['rep1']);
  });

  it('does not recur for non-repeating tasks', async () => {
    const { app } = makeServer();
    const a = new Device('devA', T0);
    await push(app, [
      a.op('task', 'p1', 'create', taskFields({ dueDate: '2026-12-14' })),
      a.op('task', 'p1', 'patch', { done: true }),
    ]);
    expect(await liveTasks(app)).toHaveLength(1);
  });

  describe('CRUD path', () => {
    const patch = (b: unknown) => json(b, { method: 'PATCH' });
    const mkTask = async (app: Parameters<typeof pull>[0]) =>
      (await (
        await app.request(
          '/api/tasks',
          json({
            title: 'Rep',
            dueDate: '2026-12-14',
            repeat: { kind: 'weeks', every: 2 },
            tags: ['x'],
          }),
        )
      ).json()) as { id: string };
    const kids = async (app: Parameters<typeof pull>[0], id: string) =>
      (await pull(app)).changes.task.filter((t) => t.repeatOf === id);

    it('completing spawns exactly one successor, with the local completion instant', async () => {
      const { app } = makeServer();
      const t = await mkTask(app);
      const res = await app.request(`/api/tasks/${t.id}`, patch({ done: true }));
      const done = (await res.json()) as { doneAt: string };
      expect(done.doneAt).toMatch(/[+-]\d\d:\d\d$/);
      const k = await kids(app, t.id);
      expect(k).toHaveLength(1);
      expect(k[0]).toMatchObject({ id: successorId(t.id), dueDate: '2026-12-28', done: false });
      // Completing an already completed task does nothing more.
      await app.request(`/api/tasks/${t.id}`, patch({ done: true }));
      expect(await kids(app, t.id)).toHaveLength(1);
    });

    it('complete, uncomplete, complete spawns once and keeps edits to the successor', async () => {
      const { app } = makeServer();
      const t = await mkTask(app);
      await app.request(`/api/tasks/${t.id}`, patch({ done: true }));
      await app.request(`/api/tasks/${successorId(t.id)}`, patch({ title: 'Edited' }));
      const un = (await (
        await app.request(`/api/tasks/${t.id}`, patch({ done: false }))
      ).json()) as { done: boolean; doneAt: string | null };
      expect(un).toMatchObject({ done: false, doneAt: null });
      await app.request(`/api/tasks/${t.id}`, patch({ done: true }));
      const k = await kids(app, t.id);
      expect(k).toHaveLength(1);
      expect(k[0]).toMatchObject({ title: 'Edited', deleted: false });
    });

    it('a deleted successor is revived (once) when the task is completed again', async () => {
      const { app } = makeServer();
      const t = await mkTask(app);
      await app.request(`/api/tasks/${t.id}`, patch({ done: true }));
      await app.request(`/api/tasks/${successorId(t.id)}`, { method: 'DELETE' });
      await app.request(`/api/tasks/${t.id}`, patch({ done: false }));
      await app.request(`/api/tasks/${t.id}`, patch({ done: true }));
      const k = await kids(app, t.id);
      expect(k).toHaveLength(1);
      expect(k[0]?.deleted).toBe(false);
    });

    it('creating an already-done repeating task spawns too', async () => {
      const { app } = makeServer();
      const res = await app.request(
        '/api/tasks',
        json({ title: 'R', dueDate: '2026-12-14', repeat: { kind: 'days', every: 1 }, done: true }),
      );
      const t = (await res.json()) as { id: string };
      expect(await kids(app, t.id)).toHaveLength(1);
    });
  });
});

describe('clock poisoning', () => {
  it('rejects a far-future timestamp and leaves the server clock alone', async () => {
    const { app, store } = makeServer();
    const clockBefore = store.getMeta('hlc');
    const evil = {
      ...new Device('evil', T0).op('task', 'e1', 'create', taskFields()),
      ts: '999999999999999:99999:evil',
    };
    const r = await push(app, [evil]);
    expect(r.applied).toEqual([]);
    expect(r.rejected[0]?.reason).toBe('Device clock is more than a day ahead of the server');
    expect(await liveTasks(app)).toHaveLength(0);
    expect(store.getMeta('hlc')?.slice(0, 15)).toBe(clockBefore?.slice(0, 15));
  });

  it('rejects a year-2100 clock; normal pushes still work afterwards', async () => {
    const { app, store } = makeServer();
    const a = new Device('devA', T0);
    const future = new Device('devF', Date.UTC(2100, 0, 1));
    const bad = future.op('task', 'f1', 'create', taskFields());
    const good = a.op('task', 't1', 'create', taskFields());
    const r = await push(app, [bad, good]);
    expect(r.applied).toEqual([good.opId]);
    expect(r.rejected).toEqual([{ opId: bad.opId, reason: expect.stringContaining('ahead') }]);
    expect(Number(store.clock.now().slice(0, 15))).toBeLessThan(Date.UTC(2027, 0, 1));
    const later = a.at(T0 + 1000).op('task', 't1', 'patch', { title: 'still works' });
    expect((await push(app, [later])).applied).toEqual([later.opId]);
    expect((await liveTasks(app)).find((t) => t.id === 't1')?.title).toBe('still works');
  });

  it('one op that throws is rejected without failing the batch', async () => {
    const { app, store } = makeServer();
    const a = new Device('devA', T0);
    const ok1 = a.op('task', 't1', 'create', taskFields());
    const boom = a.op('task', 't2', 'create', taskFields());
    const ok2 = a.op('task', 't3', 'create', taskFields());
    const orig = store.get.bind(store);
    store.get = ((entity: never, id: string) => {
      if (id === 't2') throw new Error('disk on fire');
      return orig(entity, id);
    }) as typeof store.get;
    const origErr = console.error;
    console.error = () => {};
    try {
      const r = await push(app, [ok1, boom, ok2]);
      expect(r.applied).toEqual([ok1.opId, ok2.opId]);
      expect(r.rejected).toHaveLength(1);
      expect(r.rejected[0]?.opId).toBe(boom.opId);
    } finally {
      console.error = origErr;
    }
    expect((await liveTasks(app)).map((t) => t.id).sort()).toEqual(['t1', 't3']);
  });
});

describe('reserved device ids', () => {
  it('rejects sync ops from server, server-api, seed and prefixed ids', async () => {
    const { app } = makeServer();
    const ops = ['server', 'server-api', 'seed', 'Seed_1', 'server-x'].map((id, i) =>
      new Device(id, T0).op('task', `r${i}`, 'create', taskFields()),
    );
    const r = await push(app, ops);
    expect(r.applied).toEqual([]);
    expect(r.rejected.map((x) => x.reason)).toEqual(ops.map(() => 'Reserved device id'));
    expect(await liveTasks(app)).toHaveLength(0);
  });
});

describe('internally generated ops', () => {
  it('every op the server generates passes the strict validateOp', async () => {
    const s = makeServer();
    const captured: unknown[] = [];
    const orig = s.store.applyOps.bind(s.store);
    s.store.applyOps = ((ops: unknown[], o?: never) => {
      captured.push(...ops);
      return orig(ops, o);
    }) as typeof s.store.applyOps;
    seed(s.store);
    const p = (b: unknown, method = 'POST') => json(b, { method });
    const t = (await (
      await s.app.request(
        '/api/tasks',
        p({
          title: 'x',
          list: 'New',
          tags: ['a'],
          repeat: { kind: 'days', every: 1 },
          dueDate: '2026-12-14',
        }),
      )
    ).json()) as { id: string };
    await s.app.request(`/api/tasks/${t.id}`, p({ done: true, tags: ['b'] }, 'PATCH'));
    const l = (await (await s.app.request('/api/lists', p({ name: 'L2' }))).json()) as {
      id: string;
    };
    await s.app.request('/api/tags', p({ name: 'zz' }));
    await s.app.request('/api/smart-lists', p({ name: 'S', filter: { listIds: [l.id] } }));
    await s.app.request(`/api/lists/${l.id}`, { method: 'DELETE' });
    expect(captured.length).toBeGreaterThan(40);
    for (const o of captured) {
      const v = validateOp(o);
      expect(v.ok, JSON.stringify(v)).toBe(true);
    }
    // The Inbox create too.
    const db2 = openDb(':memory:');
    const s2 = createServer({ db: db2, config: testConfig(), now: FIXED_NOW });
    expect((await pull(s2.app)).changes.list.map((l) => l.id)).toEqual([INBOX_LIST_ID]);
  });
});

describe('pull protocol', () => {
  it('keeps a stable instance id across restarts and between pulls', async () => {
    const s = makeServer();
    const id = (await pull(s.app)).instanceId;
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    const again = createServer({ db: s.db, config: testConfig(), now: FIXED_NOW });
    expect((await pull(again.app)).instanceId).toBe(id);
    expect((await pull(makeServer().app)).instanceId).not.toBe(id);
  });

  it('tells a client whose cursor is ahead to reset', async () => {
    const { app, store } = makeServer();
    const r = await pull(app, store.seq + 50);
    expect(r.reset).toBe(true);
    expect(r.cursor).toBe(store.seq);
    expect((await pull(app, store.seq)).reset).toBeUndefined();
  });

  it('paginates 12k rows by seq and reassembles them exactly', async () => {
    const { app, store } = makeServer();
    const a = new Device('devA', T0);
    for (let i = 0; i < 24; i++) {
      const ops = Array.from({ length: 500 }, (_, j) =>
        a.op('task', `t${i * 500 + j}`, 'create', taskFields({ title: `n${i * 500 + j}` })),
      );
      expect((await push(app, ops)).rejected).toEqual([]);
    }
    const seen: string[] = [];
    let cursor = 0;
    let pages = 0;
    for (;;) {
      const r = await pull(app, cursor);
      pages++;
      const n = ENTITY_NAMES.reduce((acc, e) => acc + r.changes[e].length, 0);
      expect(n).toBeLessThanOrEqual(PULL_PAGE_SIZE);
      seen.push(...r.changes.task.map((t) => t.id));
      expect(r.cursor).toBeGreaterThan(cursor);
      cursor = r.cursor;
      if (!r.more) break;
    }
    expect(pages).toBe(3); // 12,001 rows
    expect(cursor).toBe(store.seq);
    expect(new Set(seen).size).toBe(12000);
    expect(seen).toHaveLength(12000);
  }, 60_000);

  it('prunes applied_ops older than 30 days', async () => {
    let t = Date.UTC(2026, 11, 14);
    const { app, store } = makeServer({}, () => new Date(t));
    await push(app, [new Device('d', t).op('task', 'p1', 'create', taskFields())]);
    const n = () =>
      (store.db.prepare('SELECT COUNT(*) AS n FROM applied_ops').get() as { n: number }).n;
    const before = n();
    store.prune();
    expect(n()).toBe(before);
    t += 31 * 86_400_000;
    store.prune();
    expect(n()).toBe(0);
  });
});

describe('the Inbox over sync', () => {
  it('rejects a sync delete of the Inbox and keeps it live', async () => {
    const s = makeServer();
    const dev = new Device('phone');
    const res = await push(s.app, [dev.op('list', INBOX_LIST_ID, 'delete')]);
    expect(res.rejected.map((r) => r.reason)).toEqual(["The Inbox can't be deleted"]);
    expect(s.store.get('list', INBOX_LIST_ID)?.row.deleted).toBe(false);
    const t = await s.app.request('/api/tasks', json({ title: 'x' }));
    expect(((await t.json()) as { listId: string }).listId).toBe(INBOX_LIST_ID);
  });
});

describe('tag order for old data and old clients', () => {
  const insertLegacyTag = (
    db: ReturnType<typeof openDb>,
    id: string,
    name: string,
    sort?: number,
  ) =>
    db.prepare('INSERT INTO tags (id, data, clock, deleted, seq) VALUES (?, ?, ?, 0, 1)').run(
      id,
      JSON.stringify({
        id,
        name,
        color: '#2F4FD8',
        updatedAt: '0',
        deleted: false,
        ...(sort === undefined ? {} : { sort }),
      }),
      '{}',
    );

  it('accepts a tag create without sort and puts it after the sorted tags', async () => {
    const s = makeServer({ seed: true });
    const dev = new Device('olddev01').at(T0);
    const res = await push(s.app, [
      dev.op('tag', 'legacy1', 'create', { name: 'legacy', color: '#2F4FD8' }),
    ]);
    expect(res.rejected).toEqual([]);
    const tag = (await pull(s.app)).changes.tag.find((t) => t.id === 'legacy1');
    expect(tag?.sort).toBe(6); // the design's six tags are 0..5
  });

  it('nextTagSort counts tags without a sort as occupying the places after the sorted ones', () => {
    expect(nextTagSort([{ sort: 3 }, {}, {}])).toBe(3 + 1 + 2);
    expect(nextTagSort([{}, {}])).toBe(2);
    expect(nextTagSort([])).toBe(0);
  });

  it('startup gives legacy tags a sort after the sorted ones, in name order, and syncs it', async () => {
    const db = openDb(':memory:');
    insertLegacyTag(db, 'L1', 'zeta');
    insertLegacyTag(db, 'L2', 'alpha');
    insertLegacyTag(db, 'S1', 'sorted', 3);
    const server = createServer({ db, config: testConfig(), now: FIXED_NOW });
    const seqBefore = server.store.seq;
    const tags = (await pull(server.app)).changes.tag;
    const order = [...tags].sort((a, b) => a.sort - b.sort).map((t) => `${t.sort}:${t.name}`);
    expect(order).toEqual(['3:sorted', '4:alpha', '5:zeta']);
    // clients get it through the normal pull (rows changed after seq 1)
    expect((await pull(server.app, 1)).changes.tag.map((t) => t.name).sort()).toEqual([
      'alpha',
      'zeta',
    ]);
    // a second start changes nothing
    expect(server.store.migrateTagSort()).toBe(0);
    expect(server.store.seq).toBe(seqBefore);
    // and the next new tag comes after all of them
    const dev = new Device('olddev02').at(T0);
    await push(server.app, [dev.op('tag', 'N1', 'create', { name: 'newer', color: '#2F4FD8' })]);
    expect((await pull(server.app)).changes.tag.find((t) => t.id === 'N1')?.sort).toBe(6);
  });
});
