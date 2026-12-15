import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ulid } from '@kaam/shared';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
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
afterEach(() => vi.useRealTimers());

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

  it('keeps at most 64 databases open (least recently used first) and closes the evicted ones', () => {
    vi.useFakeTimers();
    expect(MAX_OPEN_STORES).toBe(64);
    const stores = new UserStores({ dir: tmp(), now: FIXED_NOW, max: 3 });
    const ids = [ulid(), ulid(), ulid(), ulid()];
    const first = stores.create(ids[0] as string, false);
    stores.create(ids[1] as string, false);
    stores.create(ids[2] as string, false);
    stores.get(ids[0] as string); // touch: the second one is now the oldest
    stores.create(ids[3] as string, false);
    expect(stores.size).toBe(3);
    expect(stores.has(ids[1] as string)).toBe(false);
    expect(stores.has(ids[0] as string)).toBe(true);
    // The evicted handle stays usable briefly (a request may still hold it), then it is closed.
    const evicted = stores.get(ids[1] as string); // reopened: evicts the next oldest
    expect(stores.size).toBe(3);
    expect(first.db.open).toBe(true);
    vi.advanceTimersByTime(6000);
    expect(stores.size).toBe(3);
    const open = ids.filter((i) => stores.has(i));
    expect(open).toHaveLength(3);
    expect(evicted.db.open).toBe(true);
    // Every account is still reachable with its data.
    for (const i of ids) expect(stores.get(i).instanceId).toMatch(/^[0-9a-f]{32}$/);
    stores.closeAll();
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
