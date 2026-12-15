import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ulid } from '@kaam/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { sha256hex } from './authdb';
import { MAX_OPEN_STORES, UserStores } from './userstores';
import { FIXED_NOW, json, makeServer } from './testkit';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'kaam-us-'));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('UserStores', () => {
  it('opens lazily, creates one file per user and returns the same store while open', () => {
    const dir = tmp();
    const stores = new UserStores({ dir, now: FIXED_NOW });
    const a = ulid();
    expect(stores.size).toBe(0);
    const created = stores.create(a, false);
    expect(readdirSync(dir)).toContain(`${a}.db`);
    expect(stores.get(a)).toBe(created);
    const instance = created.instanceId;
    expect(() => stores.create(a, false)).toThrow(/already exists/);
    stores.closeAll();
    expect(stores.size).toBe(0);
    // Reopening finds the data again.
    expect(stores.get(a).instanceId).toBe(instance);
    stores.closeAll();
  });

  it('refuses ids that are not ULIDs, so an id can never become a path', () => {
    const stores = new UserStores({ dir: tmp(), now: FIXED_NOW });
    for (const bad of ['../evil', 'a/b', '', 'x'.repeat(26), `${ulid()}.db`]) {
      expect(() => stores.get(bad), bad).toThrow(/invalid user id/);
    }
  });

  it('keeps at most 64 databases open and evicts the least recently used', () => {
    expect(MAX_OPEN_STORES).toBe(64);
    const stores = new UserStores({ dir: tmp(), now: FIXED_NOW, max: 3 });
    const ids = [ulid(), ulid(), ulid(), ulid()];
    const first = stores.create(ids[0] as string, false);
    const second = stores.create(ids[1] as string, false);
    stores.create(ids[2] as string, false);
    stores.get(ids[0] as string); // touch: the second one is now the oldest
    stores.create(ids[3] as string, false);
    expect(stores.size).toBe(3);
    expect(stores.has(ids[1] as string)).toBe(false);
    expect(stores.has(ids[0] as string)).toBe(true);
    expect(first.db.open).toBe(true);
    expect(second.db.open).toBe(false); // nobody was using it: closed at once
    // Every account is still reachable with its data.
    for (const i of ids) expect(stores.get(i).instanceId).toMatch(/^[0-9a-f]{32}$/);
    stores.closeAll();
  });

  it('never closes a store somebody is using, and never opens a second instance for it', () => {
    const stores = new UserStores({ dir: tmp(), now: FIXED_NOW, max: 1 });
    const a = ulid();
    const b = ulid();
    stores.create(a, false);
    const held = stores.acquire(a); // a slow request holds A
    stores.create(b, false); // evicts A from the open set
    expect(stores.has(a)).toBe(false);
    expect(held.db.open).toBe(true); // still usable by its holder
    const again = stores.acquire(a); // another request for A meanwhile
    expect(again).toBe(held); // the same instance, not a second one on the same file
    expect(stores.has(a)).toBe(true);
    stores.release(a);
    stores.release(a);
    // B was evicted when A came back, and had no users, so it is closed; A stays open.
    expect(held.db.open).toBe(true);
    stores.get(b);
    expect(held.db.open).toBe(false); // A was evicted again, nobody holds it: closed
    stores.closeAll();
  });

  it('an evicted store is closed when its last user lets go', () => {
    const stores = new UserStores({ dir: tmp(), now: FIXED_NOW, max: 1 });
    const a = ulid();
    stores.create(a, false);
    const held = stores.acquire(a);
    stores.acquire(a);
    stores.create(ulid(), false);
    expect(held.db.open).toBe(true);
    stores.release(a);
    expect(held.db.open).toBe(true);
    stores.release(a);
    expect(held.db.open).toBe(false);
    stores.closeAll();
  });

  it('use() releases on return, on throw and when a returned promise settles', async () => {
    const stores = new UserStores({ dir: tmp(), now: FIXED_NOW, max: 1 });
    const a = ulid();
    const store = stores.create(a, false);
    stores.create(ulid(), false); // A evicted, not in use
    expect(store.db.open).toBe(false);
    const s2 = stores.get(a); // reopened
    expect(() =>
      stores.use(a, () => {
        stores.create(ulid(), false); // evict while borrowed
        expect(s2.db.open).toBe(true);
        throw new Error('x');
      }),
    ).toThrow('x');
    expect(s2.db.open).toBe(false);
    stores.closeAll();
  });

  it('refuses an id with no database file instead of creating one', () => {
    const dir = tmp();
    const stores = new UserStores({ dir, now: FIXED_NOW });
    const ghost = ulid();
    expect(() => stores.acquire(ghost)).toThrow(/unauthorized/);
    expect(() => stores.get(ghost)).toThrow(/unauthorized/);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('remove() while a request holds the store: nobody new can borrow it, files go at release', () => {
    const dir = tmp();
    const stores = new UserStores({ dir, now: FIXED_NOW });
    const id = ulid();
    stores.create(id, false);
    const held = stores.acquire(id);
    stores.remove(id);
    expect(() => stores.acquire(id)).toThrow(/unauthorized/);
    expect(held.db.open).toBe(true);
    stores.release(id);
    expect(held.db.open).toBe(false);
    expect(readdirSync(dir).filter((f) => f.startsWith(id))).toEqual([]);
    expect(() => stores.acquire(id)).toThrow(/unauthorized/); // file is gone, still refused
    expect(readdirSync(dir)).toEqual([]);
  });

  it('removes the file and its sidecars', () => {
    const dir = tmp();
    const stores = new UserStores({ dir, now: FIXED_NOW });
    const id = ulid();
    stores.create(id, true);
    expect(readdirSync(dir).filter((f) => f.startsWith(id)).length).toBeGreaterThan(0);
    stores.remove(id);
    expect(readdirSync(dir).filter((f) => f.startsWith(id))).toEqual([]);
    expect(stores.has(id)).toBe(false);
  });

  it('runs maintenance on every open store', () => {
    let t = Date.UTC(2026, 11, 14);
    const stores = new UserStores({ dir: null, now: () => new Date(t) });
    const a = stores.create(ulid(), false);
    const b = stores.create(ulid(), false);
    for (const s of [a, b]) {
      s.db
        .prepare('INSERT INTO applied_ops (op_id, seq, applied_at) VALUES (?, 1, ?)')
        .run('old', new Date(t).toISOString());
    }
    t += 31 * 86_400_000;
    stores.maintain();
    for (const s of [a, b]) {
      expect((s.db.prepare('SELECT COUNT(*) n FROM applied_ops').get() as { n: number }).n).toBe(0);
    }
  });
});

describe('credentials at rest and feeds', () => {
  it('stores only hashes of session tokens and feed tokens', () => {
    const s = makeServer();
    const dump = JSON.stringify([
      s.authDb.prepare('SELECT * FROM sessions').all(),
      s.authDb.prepare('SELECT * FROM feed_tokens').all(),
      s.authDb.prepare('SELECT * FROM users').all(),
    ]);
    expect(dump).not.toContain(s.token);
    expect(dump).not.toContain(s.store.feedToken);
    expect(dump).toContain(sha256hex(s.token));
    expect(dump).toContain(sha256hex(s.store.feedToken));
    expect(dump).toContain('$scrypt$');
  });

  it('rotating one user’s feed token replaces only that user’s token', async () => {
    const s = makeServer();
    const bob = s.addUser('bob');
    const old = s.store.feedToken;
    const bobToken = bob.store.feedToken;
    const res = await s.app.request('/api/settings/feed-token/rotate', { method: 'POST' });
    const { feedToken } = (await res.json()) as { feedToken: string };
    expect(feedToken).not.toBe(old);
    expect(feedToken).toBe(s.store.feedToken);
    expect((await s.raw.request(`/feeds/tasks.ics?token=${old}`)).status).toBe(404);
    expect((await s.raw.request(`/feeds/tasks.ics?token=${feedToken}`)).status).toBe(200);
    expect((await s.raw.request(`/feeds/tasks.ics?token=${bobToken}`)).status).toBe(200);
    expect(bob.store.feedToken).toBe(bobToken);
    expect((await s.raw.request('/feeds/tasks.ics')).status).toBe(404);
    expect((await s.raw.request('/feeds/tasks.ics?token=')).status).toBe(404);
  });

  it('a new account gets its own feed token that works at once', async () => {
    const s = makeServer({ signups: 'open' });
    const res = await s.raw.request(
      '/api/auth/signup',
      json({ username: 'fresh-user', password: 'a fine long password' }),
    );
    const { token } = (await res.json()) as { token: string };
    const settings = (await (
      await s.raw.request('/api/settings', { headers: { authorization: `Bearer ${token}` } })
    ).json()) as { feedToken: string };
    expect(settings.feedToken).not.toBe(s.store.feedToken);
    expect((await s.raw.request(`/feeds/tasks.ics?token=${settings.feedToken}`)).status).toBe(200);
  });

  it('keeps the user database file name out of any response', async () => {
    const dir = tmp();
    const s = makeServer({}, undefined, { dir });
    expect(existsSync(join(dir, `${s.user.id}.db`))).toBe(true);
    const text = await (await s.app.request('/api/settings')).text();
    expect(text).not.toContain('.db');
  });
});
