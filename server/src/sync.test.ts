import { nextOccurrenceOps, type Subtask, type Task } from '@kaam/shared';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS, migrate, openDb } from './db';
import { Device, json, makeServer, pull, push, taskFields } from './testkit';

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
    expect(s.store.seq).toBe(0);
    expect(s.store.sessionSecret).toMatch(/^[0-9a-f]{64}$/);
    expect(s.store.feedToken).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });
});

describe('pull and push', () => {
  it('pulls with a cursor and includes tombstones', async () => {
    const { app } = makeServer();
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
    expect(r1.cursor).toBe(2);
    const full = await pull(app, 0);
    expect(full.cursor).toBe(2);
    expect(full.changes.list).toHaveLength(1);
    expect(full.changes.task).toHaveLength(1);

    expect((await pull(app, 2)).changes.task).toEqual([]);

    const r2 = await push(app, [a.op('task', 't1', 'delete')]);
    expect(r2.cursor).toBe(3);
    const inc = await pull(app, 2);
    expect(inc.cursor).toBe(3);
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
    expect(store.seq).toBe(0);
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

  // Each device completes the task offline and also computes its own next-occurrence ops.
  const completion = (d: Device, at: number, task: Task, subs: Subtask[]) => {
    d.at(at);
    const done = d.op('task', 'rep1', 'patch', { done: true, doneAt: new Date(at).toISOString() });
    const next = nextOccurrenceOps({
      task: { ...task, done: true },
      tagIds: ['tag1'],
      subtasks: subs,
      today: '2026-12-14',
      clock: d.clock,
    });
    return [done, ...next];
  };

  for (const order of ['A then B', 'B then A'] as const) {
    it(`two devices completing offline yield exactly one next task (${order})`, async () => {
      const { app } = makeServer();
      const a = new Device('devA', T0);
      const b = new Device('devB', T0);
      await bootstrap(app, a);
      const snap = await pull(app);
      const task = snap.changes.task[0] as Task;
      const subs = snap.changes.subtask as Subtask[];
      const opsA = completion(a, T0 + 1000, task, subs);
      const opsB = completion(b, T0 + 2000, task, subs);
      if (order === 'A then B') {
        await push(app, opsA);
        await push(app, opsB);
      } else {
        await push(app, opsB);
        await push(app, opsA);
      }
      const after = await pull(app);
      const tasks = after.changes.task.filter((t) => !t.deleted);
      expect(tasks).toHaveLength(2);
      const next = tasks.find((t) => t.id !== 'rep1') as Task;
      expect(next).toMatchObject({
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
      expect(after.changes.task.find((t) => t.id === 'rep1')?.done).toBe(true);
    });
  }

  it('server generates the next task itself when the client sends only the completion', async () => {
    const { app } = makeServer();
    const a = new Device('devA', T0);
    await bootstrap(app, a);
    await push(app, [a.at(T0 + 1000).op('task', 'rep1', 'patch', { done: true })]);
    const tasks = await liveTasks(app);
    expect(tasks).toHaveLength(2);
    // Completing again (already done) or replaying must not spawn more.
    await push(app, [a.at(T0 + 3000).op('task', 'rep1', 'patch', { done: true })]);
    expect(await liveTasks(app)).toHaveLength(2);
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
});
