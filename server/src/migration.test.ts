import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AuthResult } from '@kaam/shared';
import Database from 'better-sqlite3';
import { afterAll, describe, expect, it } from 'vitest';
import { createServer } from './app';
import { isLegacyDb, migrateLegacyDb, openAuthDb, sha256hex } from './authdb';
import { openDb } from './db';
import { createHasher } from './passwords';
import { FIXED_NOW, json, pull, testConfig, TEST_PARAMS } from './testkit';
import { UserStores } from './userstores';

/**
 * The fixture is a real database written by the single-user build (the code before accounts):
 * seed data, tasks created through the API, a repeating task completed (so its successor exists),
 * a deleted task and a pushed offline tag. legacy-kaam.expected.json records what that build held.
 */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(here, '..', 'test-fixtures', 'legacy-kaam.db');
const expected = JSON.parse(
  readFileSync(join(here, '..', 'test-fixtures', 'legacy-kaam.expected.json'), 'utf8'),
) as {
  instanceId: string;
  seq: number;
  feedToken: string;
  tasks: string[];
  taskCount: number;
  tagCount: number;
  listCount: number;
  appliedOps: number;
};

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const ADMIN = { username: 'root', password: 'a long admin password' };
const hasher = createHasher(TEST_PARAMS);

function workdir(): { dir: string; db: string; users: string } {
  const dir = mkdtempSync(join(tmpdir(), 'kaam-mig-'));
  dirs.push(dir);
  copyFileSync(FIXTURE, join(dir, 'kaam.db'));
  return { dir, db: join(dir, 'kaam.db'), users: join(dir, 'users') };
}

const tables = (path: string) => {
  const db = new Database(path, { readonly: true });
  try {
    return (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
    ).map((r) => r.name);
  } finally {
    db.close();
  }
};

describe('migration from the single-user database', () => {
  it('the fixture really is the old schema', () => {
    expect(isLegacyDb(FIXTURE)).toBe(true);
    expect(tables(FIXTURE)).toEqual(expect.arrayContaining(['tasks', 'applied_ops', 'meta']));
    expect(tables(FIXTURE)).not.toContain('users');
    expect(expected.tasks).toContain('Migrated: buy stamps');
  });

  it('moves every task under the admin, keeping instance id, cursor, clocks and the feed token', async () => {
    const w = workdir();
    const m = await migrateLegacyDb(w.db, w.users, ADMIN, hasher);
    expect(m.migrated).toBe(true);

    // Backup: a complete, readable copy of the old database.
    expect(m.backupPath).toBe(join(w.dir, 'kaam.db.pre-accounts.bak'));
    const bak = openDb(m.backupPath as string);
    expect((bak.prepare('SELECT COUNT(*) n FROM tasks').get() as { n: number }).n).toBeGreaterThan(
      0,
    );
    expect(
      (bak.prepare("SELECT value FROM meta WHERE key = 'instance_id'").get() as { value: string })
        .value,
    ).toBe(expected.instanceId);
    bak.close();
    expect(isLegacyDb(m.backupPath as string)).toBe(true);

    // Auth database: accounts only, no task data left behind.
    expect(isLegacyDb(w.db)).toBe(false);
    const auth = openAuthDb(w.db);
    const names = tables(w.db);
    for (const gone of ['tasks', 'lists', 'tags', 'task_tags', 'subtasks', 'applied_ops']) {
      expect(names).not.toContain(gone);
    }
    expect(names).toEqual(expect.arrayContaining(['users', 'sessions', 'feed_tokens', 'meta']));
    const users = auth.prepare('SELECT * FROM users').all() as {
      id: string;
      username: string;
      admin: number;
      pw_hash: string;
    }[];
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ username: 'root', admin: 1, id: m.userId });
    expect(await hasher.verify(ADMIN.password, users[0]?.pw_hash as string)).toBe(true);
    expect(readdirSync(w.users)).toEqual([`${m.userId}.db`]);

    // Serve it and sign in as the admin.
    const stores = new UserStores({ dir: w.users, now: FIXED_NOW });
    const server = createServer({
      authDb: auth,
      config: testConfig({ usersDir: w.users }),
      now: FIXED_NOW,
      stores,
      hasher,
    });
    const res = await server.app.request(
      '/api/auth/login',
      json({ username: ADMIN.username, password: ADMIN.password }),
    );
    expect(res.status).toBe(200);
    const { token, user } = (await res.json()) as AuthResult;
    expect(user.id).toBe(m.userId);
    const as = {
      request: (p: string, init: RequestInit = {}) =>
        server.app.request(p, {
          ...init,
          headers: { ...(init.headers as object), authorization: `Bearer ${token}` },
        }),
    };

    const all = await pull(as);
    expect(all.userId).toBe(m.userId);
    expect(all.instanceId).toBe(expected.instanceId); // clients keep their cursor and local copy
    expect(all.cursor).toBe(expected.seq);
    const live = <T extends { deleted: boolean }>(rows: T[]) => rows.filter((r) => !r.deleted);
    expect(
      live(all.changes.task)
        .map((t) => t.title)
        .sort(),
    ).toEqual(expected.tasks);
    expect(live(all.changes.tag)).toHaveLength(expected.tagCount);
    expect(live(all.changes.list)).toHaveLength(expected.listCount);
    // A client that is already caught up sees no reset and no changes.
    const caughtUp = await pull(as, expected.seq);
    expect(caughtUp.reset).toBeUndefined();
    expect(Object.values(caughtUp.changes).flat()).toHaveLength(0);

    // The repeating task's successor, the deleted task's tombstone and the offline tag survived.
    expect(all.changes.task.filter((t) => t.title === 'Migrated: weekly review')).toHaveLength(2);
    expect(all.changes.task.find((t) => t.title === 'Migrated: to delete')?.deleted).toBe(true);
    expect(all.changes.tag.find((t) => t.name === 'offline-tag')).toBeTruthy();

    // applied_ops carried over, so a re-pushed batch from before the upgrade is still idempotent.
    const store = stores.get(m.userId as string);
    expect((store.db.prepare('SELECT COUNT(*) n FROM applied_ops').get() as { n: number }).n).toBe(
      expected.appliedOps,
    );

    // The old calendar URL keeps working, now resolved through the hashed index.
    const feed = await server.app.request(`/feeds/tasks.ics?token=${expected.feedToken}`);
    expect(feed.status).toBe(200);
    expect(await feed.text()).toContain('Migrated: buy stamps');
    expect(
      auth
        .prepare('SELECT 1 FROM feed_tokens WHERE token_sha256 = ?')
        .get(sha256hex(expected.feedToken)),
    ).toBeTruthy();
    expect(JSON.stringify(auth.prepare('SELECT * FROM feed_tokens').all())).not.toContain(
      expected.feedToken,
    );

    // New writes work and continue the sequence.
    expect((await as.request('/api/tasks', json({ title: 'after the upgrade' }))).status).toBe(201);
    expect((await pull(as)).cursor).toBeGreaterThan(expected.seq);
    stores.closeAll();
    auth.close();
  });

  it('is a no-op on a database that already has accounts', async () => {
    const w = workdir();
    await migrateLegacyDb(w.db, w.users, ADMIN, hasher);
    const before = readdirSync(w.users);
    const again = await migrateLegacyDb(w.db, w.users, ADMIN, hasher);
    expect(again).toEqual({ migrated: false, userId: null, backupPath: null });
    expect(readdirSync(w.users)).toEqual(before);
  });

  it('refuses to start without the admin variables, and leaves the file untouched', async () => {
    const w = workdir();
    const sizeBefore = readFileSync(w.db).length;
    await expect(migrateLegacyDb(w.db, w.users, null, hasher)).rejects.toThrow(
      /KAAM_ADMIN_USERNAME and KAAM_ADMIN_PASSWORD/,
    );
    expect(isLegacyDb(w.db)).toBe(true);
    expect(readFileSync(w.db).length).toBe(sizeBefore);
    expect(existsSync(join(w.dir, 'kaam.db.pre-accounts.bak'))).toBe(false);
    expect(existsSync(w.users)).toBe(false);
    // The CLI and anything else that opens the auth database gets the same explanation.
    expect(() => openAuthDb(w.db)).toThrow(/single-user/);
  });

  it('an interrupted migration can simply be run again', async () => {
    const w = workdir();
    // Crash 1: the process dies while hashing the password, after the backup and the user copy.
    let calls = 0;
    const flaky = {
      ...hasher,
      hash: async (pw: string) => {
        if (calls++ === 0) throw new Error('killed');
        return hasher.hash(pw);
      },
    };
    await expect(migrateLegacyDb(w.db, w.users, ADMIN, flaky)).rejects.toThrow('killed');
    expect(isLegacyDb(w.db)).toBe(true); // the old database was never modified
    expect(readdirSync(w.users)).toHaveLength(1); // an orphan copy exists
    // Crash 2 left debris too: a half-written copy and a half-written backup.
    writeFileSync(join(w.users, '01HZZZZZZZZZZZZZZZZZZZZZZZ.db.partial'), 'junk');
    writeFileSync(join(w.dir, 'kaam.db.pre-accounts.bak.tmp'), 'junk');

    const m = await migrateLegacyDb(w.db, w.users, ADMIN, hasher);
    expect(m.migrated).toBe(true);
    expect(readdirSync(w.users)).toEqual([`${m.userId}.db`]); // orphans are gone
    expect(isLegacyDb(m.backupPath as string)).toBe(true);
    expect(existsSync(`${m.backupPath}.tmp`)).toBe(false);
    const auth = openAuthDb(w.db);
    expect((auth.prepare('SELECT COUNT(*) n FROM users').get() as { n: number }).n).toBe(1);
    const store = new UserStores({ dir: w.users, now: FIXED_NOW }).get(m.userId as string);
    expect(store.instanceId).toBe(expected.instanceId);
    expect(store.live('task')).toHaveLength(expected.taskCount);
    auth.close();
  });

  it('an old database with no data needs no admin and just becomes an auth database', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kaam-mig-'));
    dirs.push(dir);
    const path = join(dir, 'kaam.db');
    openDb(path).close(); // the old schema, nothing in it
    expect(isLegacyDb(path)).toBe(true);
    const m = await migrateLegacyDb(path, join(dir, 'users'), null, hasher);
    expect(m.migrated).toBe(false);
    expect(isLegacyDb(path)).toBe(false);
    const auth = openAuthDb(path);
    expect((auth.prepare('SELECT COUNT(*) n FROM users').get() as { n: number }).n).toBe(0);
    auth.close();
  });

  it('does nothing for a fresh location', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kaam-mig-'));
    dirs.push(dir);
    mkdirSync(join(dir, 'sub'));
    const m = await migrateLegacyDb(
      join(dir, 'sub', 'kaam.db'),
      join(dir, 'sub', 'users'),
      null,
      hasher,
    );
    expect(m.migrated).toBe(false);
    expect(existsSync(join(dir, 'sub', 'kaam.db'))).toBe(false);
  });
});
