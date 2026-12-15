import { INBOX_LIST_ID, successorId, type AnyOp, type PullResponse } from '@kaam/shared';
import { describe, expect, it } from 'vitest';
import {
  Device,
  json,
  makeServer,
  pull,
  push,
  taskFields,
  type Requester,
  type TestServer,
} from './testkit';

/**
 * Isolation by construction, checked by comparison: whatever a user does while other users are
 * hammering the same server, their data must be EXACTLY what a server with only that user would
 * hold. Ids are drawn from one small shared pool (so users collide on ids, forge each other's ids
 * and hit the deterministic ones: the Inbox, repeat successors, taskTag "task:tag" ids).
 */

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TASKS = ['T1', 'T2', 'T3', 'T4', 'T5', successorId('T1'), successorId('T2')];
const LISTS = ['L1', 'L2', INBOX_LIST_ID];
const TAGS = ['G1', 'G2', 'G3'];
const T0 = Date.UTC(2026, 11, 14, 12);

function genOps(seed: number, user: string, n: number): AnyOp[] {
  const rnd = mulberry32(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
  const dev = new Device(`dev-${user}`.padEnd(8, '_'), T0);
  const ops: AnyOp[] = [];
  for (let i = 0; i < n; i++) {
    dev.at(T0 + i * 1000);
    const t = pick(TASKS);
    const l = pick(LISTS);
    const g = pick(TAGS);
    const mark = `${user}-${i}`; // makes every user's content distinguishable
    switch (Math.floor(rnd() * 14)) {
      case 0:
      case 1:
        ops.push(
          dev.op(
            'task',
            t,
            'create',
            taskFields({
              title: `task ${mark}`,
              listId: l,
              dueDate: rnd() < 0.7 ? '2026-12-15' : null,
              repeat: rnd() < 0.5 ? { kind: 'days', every: 1 } : null,
            }) as never,
          ),
        );
        break;
      case 2:
        ops.push(dev.op('task', t, 'patch', { title: `edited ${mark}` }));
        break;
      case 3:
      case 4:
        ops.push(
          dev.op('task', t, 'patch', { done: true, doneAt: '2026-12-14T12:00:00.000+00:00' }),
        );
        break;
      case 5:
        ops.push(dev.op('task', t, 'delete'));
        break;
      case 6:
        ops.push(
          dev.op('list', l, 'create', {
            name: `list ${mark}`,
            sort: 1,
            createdAt: '2026-12-14T00:00:00.000Z',
          }),
        );
        break;
      case 7:
        ops.push(dev.op('list', l, rnd() < 0.5 ? 'patch' : 'delete', { name: `renamed ${mark}` }));
        break;
      case 8:
        ops.push(dev.op('tag', g, 'create', { name: `tag-${mark}`, color: '#2F4FD8', sort: i }));
        break;
      case 9:
        ops.push(dev.op('tag', g, 'patch', { name: `tag-renamed-${mark}` }));
        break;
      case 10:
        ops.push(dev.op('taskTag', `${t}:${g}`, 'create', { taskId: t, tagId: g }));
        break;
      case 11:
        ops.push(dev.op('taskTag', `${t}:${g}`, 'delete'));
        break;
      case 12:
        ops.push(
          dev.op('subtask', `S-${t}`, 'create', {
            taskId: t,
            title: `sub ${mark}`,
            done: false,
            sort: 0,
          }),
        );
        break;
      default:
        ops.push(dev.op('subtask', `S-${t}`, 'patch', { done: true }));
    }
  }
  return ops;
}

/** Everything a user can see, without the per-database random bits. */
async function dump(app: Requester): Promise<Omit<PullResponse, 'instanceId' | 'userId'>> {
  const p = await pull(app);
  const { instanceId: _i, userId: _u, ...rest } = p;
  void _i;
  void _u;
  const sorted = Object.fromEntries(
    Object.entries(rest.changes).map(([k, rows]) => [
      k,
      [...(rows as { id: string }[])].sort((a, b) => a.id.localeCompare(b.id)),
    ]),
  );
  return { ...rest, changes: sorted as PullResponse['changes'] };
}

describe('data isolation between accounts', () => {
  const USERS = ['alice', 'bob', 'carol'];

  for (const seed of [1, 2, 3, 4, 5, 6]) {
    it(`each user's data equals a single-user server's, under random colliding ops (seed ${seed})`, async () => {
      const shared = makeServer({}, undefined);
      const apps = new Map<string, Requester>([['alice', shared.app]]);
      for (const u of USERS.slice(1)) apps.set(u, shared.addUser(u).app);
      const plan = new Map(USERS.map((u, k) => [u, genOps(seed * 100 + k, u, 120)]));

      // Interleave the users' batches in a random order; each user's own order is preserved.
      const rnd = mulberry32(seed + 999);
      const cursor = new Map(USERS.map((u) => [u, 0]));
      for (;;) {
        const left = USERS.filter((u) => (cursor.get(u) as number) < 120);
        if (left.length === 0) break;
        const u = left[Math.floor(rnd() * left.length)] as string;
        const at = cursor.get(u) as number;
        const size = 1 + Math.floor(rnd() * 6);
        await push(apps.get(u) as Requester, (plan.get(u) as AnyOp[]).slice(at, at + size));
        cursor.set(u, at + size);
      }

      for (const u of USERS) {
        const alone: TestServer = makeServer();
        for (let i = 0; i < 120;) {
          const size = 1 + Math.floor(rnd() * 6);
          await push(alone.app, (plan.get(u) as AnyOp[]).slice(i, i + size));
          i += size;
        }
        const mine = await dump(apps.get(u) as Requester);
        expect(mine, `${u} diverged from a single-user server`).toEqual(await dump(alone.app));
        // And no trace of anyone else's content.
        const text = JSON.stringify(mine);
        for (const other of USERS.filter((o) => o !== u)) {
          expect(text).not.toMatch(
            new RegExp(`(task|edited|list|renamed|tag-|tag-renamed-|sub) ${other}-`),
          );
        }
      }
    });
  }

  it('different users get different database files, instance ids and feed tokens', async () => {
    const s = makeServer();
    const b = s.addUser('bob');
    const a = await pull(s.app);
    const bb = await pull(b.app);
    expect(a.userId).toBe(s.user.id);
    expect(bb.userId).toBe(b.user.id);
    expect(a.userId).not.toBe(bb.userId);
    expect(a.instanceId).not.toBe(bb.instanceId);
    expect(s.store.feedToken).not.toBe(b.store.feedToken);
    expect(s.store.db).not.toBe(b.store.db);
  });

  it('forged and colliding ids never reach another account (sync and REST)', async () => {
    const s = makeServer();
    const bob = s.addUser('bob');
    const dev = new Device('forge001', T0);

    // Alice owns T1, a list, a tag and an Inbox task.
    await push(s.app, [
      dev.op('list', 'L1', 'create', {
        name: 'Alice list',
        sort: 1,
        createdAt: '2026-12-14T00:00:00.000Z',
      }),
      dev.op('tag', 'G1', 'create', { name: 'alice-tag', color: '#2F4FD8', sort: 0 }),
      dev.op('task', 'T1', 'create', taskFields({ title: 'Alice secret', listId: 'L1' }) as never),
      dev.op('taskTag', 'T1:G1', 'create', { taskId: 'T1', tagId: 'G1' }),
    ]);
    await push(s.app, [
      dev.op('task', 'T9', 'create', taskFields({ title: 'Alice T9', listId: 'L1' }) as never),
    ]);
    const aliceRest = { id: 'T9' };

    // Bob forges patches and deletes of Alice's ids, creates colliding ids and pokes the Inbox.
    const dev2 = new Device('forge002', T0 + 60_000);
    await push(bob.app, [
      dev2.op('task', 'T1', 'patch', { title: 'BOB WAS HERE', done: true }),
      dev2.op('list', 'L1', 'delete'),
      dev2.op('tag', 'G1', 'patch', { name: 'hijacked' }),
      dev2.op('taskTag', 'T1:G1', 'delete'),
      dev2.op('list', INBOX_LIST_ID, 'patch', { name: 'Bob inbox' }),
      dev2.op(
        'task',
        'T1',
        'create',
        taskFields({ title: 'Bob T1', listId: INBOX_LIST_ID }) as never,
      ),
    ]);
    expect((await bob.app.request(`/api/tasks/${aliceRest.id}`)).status).toBe(404);
    expect(
      (
        await bob.app.request(
          `/api/tasks/${aliceRest.id}`,
          json({ title: 'x' }, { method: 'PATCH' }),
        )
      ).status,
    ).toBe(404);
    expect((await bob.app.request(`/api/tasks/${aliceRest.id}`, { method: 'DELETE' })).status).toBe(
      404,
    );

    const alice = await pull(s.app);
    const t1 = alice.changes.task.find((t) => t.id === 'T1');
    expect(t1).toMatchObject({ title: 'Alice secret', done: false, deleted: false });
    expect(alice.changes.list.find((l) => l.id === 'L1')?.deleted).toBe(false);
    expect(alice.changes.tag.find((t) => t.id === 'G1')?.name).toBe('alice-tag');
    expect(alice.changes.taskTag.find((t) => t.id === 'T1:G1')?.deleted).toBe(false);
    expect(alice.changes.list.find((l) => l.id === INBOX_LIST_ID)?.name).not.toBe('Bob inbox');

    const bobs = await pull(bob.app);
    expect(bobs.changes.task.map((t) => t.title)).toEqual(['Bob T1']);
    // Bob's own forged delete only made a tombstone in Bob's database; nothing of Alice's is there.
    expect(bobs.changes.list.find((l) => l.id === 'L1')).toMatchObject({ deleted: true });
    expect(bobs.changes.list.find((l) => l.id === 'L1')).not.toHaveProperty('name', 'Alice list');
    expect(JSON.stringify(bobs)).not.toContain('Alice');

    // The same holds for a repeat successor: the server spawns the deterministic id in the
    // completing user's database only, and another user squatting on that id changes nothing.
    const rep = (await (
      await s.app.request(
        '/api/tasks',
        json({ title: 'Alice repeats', dueDate: '2026-12-14', repeat: { kind: 'days', every: 1 } }),
      )
    ).json()) as { id: string };
    await push(bob.app, [
      dev2.op(
        'task',
        successorId(rep.id),
        'create',
        taskFields({ title: 'Bob squats', listId: INBOX_LIST_ID }) as never,
      ),
    ]);
    await s.app.request(`/api/tasks/${rep.id}`, json({ done: true }, { method: 'PATCH' }));
    const next = (await pull(s.app)).changes.task.find((t) => t.id === successorId(rep.id));
    expect(next).toMatchObject({ title: 'Alice repeats', done: false, repeatOf: rep.id });
    const squat = (await pull(bob.app)).changes.task.find((t) => t.id === successorId(rep.id));
    expect(squat?.title).toBe('Bob squats');
  });

  it('the ICS feed and the settings of one user never include another user', async () => {
    const s = makeServer();
    const bob = s.addUser('bob');
    await s.app.request('/api/tasks', json({ title: 'Alice only', dueDate: '2026-12-20' }));
    await bob.app.request('/api/tasks', json({ title: 'Bob only', dueDate: '2026-12-21' }));
    const feed = async (token: string) =>
      (await (await s.raw.request(`/feeds/tasks.ics?token=${token}`)).text()).replace(/\r\n /g, '');
    const a = await feed(s.store.feedToken);
    const b = await feed(bob.store.feedToken);
    expect(a).toContain('Alice only');
    expect(a).not.toContain('Bob only');
    expect(b).toContain('Bob only');
    expect(b).not.toContain('Alice only');
    const sa = (await (await s.app.request('/api/settings')).json()) as { feedToken: string };
    const sb = (await (await bob.app.request('/api/settings')).json()) as { feedToken: string };
    expect(sa.feedToken).toBe(s.store.feedToken);
    expect(sb.feedToken).toBe(bob.store.feedToken);
    expect(sa.feedToken).not.toBe(sb.feedToken);
  });
});
