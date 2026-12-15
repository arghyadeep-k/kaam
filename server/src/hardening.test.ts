import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LIMITER_MAX_KEYS, RateLimiter } from './auth';
import { HttpError } from './http';
import { createHasher, limitHasher, type Hasher } from './passwords';
import { json, makeServer, TEST_PARAMS, TEST_PASSWORD, type Requester } from './testkit';

const login = (app: Requester, username: string, password: string, ip?: string) =>
  app.request(
    '/api/auth/login',
    json({ username, password }, ip ? { headers: { 'x-forwarded-for': ip } } : {}),
  );

/** A hasher that records how many hashes run at once, and takes `ms` per hash. */
function instrumented(ms = 15): { hasher: Hasher; stats: { max: number; total: number } } {
  const real = createHasher(TEST_PARAMS);
  const stats = { max: 0, total: 0 };
  let now = 0;
  const track = async <T>(fn: () => Promise<T>): Promise<T> => {
    now++;
    stats.total++;
    stats.max = Math.max(stats.max, now);
    try {
      await new Promise((r) => setTimeout(r, ms));
      return await fn();
    } finally {
      now--;
    }
  };
  return {
    stats,
    hasher: {
      ...real,
      hash: (pw) => track(() => real.hash(pw)),
      verify: (pw, h) => track(() => real.verify(pw, h)),
    },
  };
}

describe('rate limits hold under parallel requests', () => {
  it('a burst of 50 parallel bad logins lets at most 10 through to be checked', async () => {
    const { raw } = makeServer();
    const res = await Promise.all(
      Array.from({ length: 50 }, () => login(raw, 'tester', 'wrong wrong wrong')),
    );
    const codes = res.map((r) => r.status);
    expect(codes.filter((c) => c !== 429).length).toBeLessThanOrEqual(10);
    expect(codes.filter((c) => c === 401).length).toBe(10);
    expect(codes.filter((c) => c === 429).length).toBe(40);
    // And the account is now locked for the right password too, as designed.
    expect((await login(raw, 'tester', TEST_PASSWORD)).status).toBe(429);
  });

  it('the same holds per username across many addresses', async () => {
    const { raw } = makeServer({ trustProxy: true });
    const res = await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        login(raw, 'tester', 'wrong wrong wrong', `10.4.0.${i}`),
      ),
    );
    expect(res.filter((r) => r.status !== 429).length).toBeLessThanOrEqual(10);
  });

  it('parallel wrong passwords on account deletion and password change are limited too', async () => {
    const s = makeServer();
    const res = await Promise.all(
      Array.from({ length: 30 }, () =>
        s.app.request('/api/auth/me', json({ password: 'nope nope nope' }, { method: 'DELETE' })),
      ),
    );
    expect(res.filter((r) => r.status !== 429).length).toBeLessThanOrEqual(10);
    expect(s.accounts.byUsername('tester')).toBeDefined();
  });

  it('successful logins give their reservation back (the IP is not used up by good logins)', async () => {
    const { raw } = makeServer();
    for (let i = 0; i < 25; i++)
      expect((await login(raw, 'tester', TEST_PASSWORD)).status).toBe(200);
  });

  it('parallel sign-ups are counted when they arrive: 5 per hour per IP', async () => {
    const { raw } = makeServer({ signups: 'open' });
    const res = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        raw.request(
          '/api/auth/signup',
          json({ username: `burst-${i}`, password: 'a fine long password' }),
        ),
      ),
    );
    expect(res.filter((r) => r.status === 201).length).toBeLessThanOrEqual(5);
    expect(res.filter((r) => r.status === 429).length).toBeGreaterThanOrEqual(15);
  });

  it('the deprecated password-only login shares the admin account’s username limit', async () => {
    const { raw } = makeServer({ trustProxy: true });
    for (let i = 0; i < 10; i++) {
      const r = await raw.request(
        '/api/auth/login',
        json({ password: 'wrong wrong wrong' }, { headers: { 'x-forwarded-for': `10.5.0.${i}` } }),
      );
      expect(r.status).toBe(401);
    }
    expect((await login(raw, 'tester', TEST_PASSWORD, '10.5.9.9')).status).toBe(429);
  });
});

describe('RateLimiter', () => {
  it('forgets the least recently touched keys beyond its cap, and counts undo', () => {
    let t = 0;
    const l = new RateLimiter(2, 1000, () => t, 3);
    for (const k of ['a', 'b', 'c', 'd']) l.recordFailure(k);
    expect(l.size).toBe(3);
    l.recordFailure('b'); // touched again: now the most recent
    l.recordFailure('e');
    expect(l.size).toBe(3);
    expect(l.blocked('b')).toBe(true); // two counted attempts: it kept its history
    l.undo('b');
    expect(l.blocked('b')).toBe(false);
    l.undo('b');
    l.undo('b');
    l.undo('nobody');
    t += 5000;
    expect(l.blocked('e')).toBe(false);
    expect(LIMITER_MAX_KEYS).toBe(10_000);
  });

  it('stays bounded under a flood of distinct keys', () => {
    const l = new RateLimiter(10, 1000, () => 0);
    for (let i = 0; i < LIMITER_MAX_KEYS + 500; i++) l.recordFailure(`k${i}`);
    expect(l.size).toBe(LIMITER_MAX_KEYS);
    expect(l.blocked('k0')).toBe(false); // the oldest were forgotten
  });
});

describe('hash concurrency cap', () => {
  it('never runs more than 4 password hashes at once, and still answers everyone', async () => {
    const { hasher, stats } = instrumented();
    const s = makeServer({ trustProxy: true }, undefined, { hasher });
    const res = await Promise.all(
      Array.from({ length: 24 }, (_, i) =>
        login(s.raw, `ghost-${i}`, 'wrong wrong wrong', `10.6.0.${i}`),
      ),
    );
    expect(res.every((r) => r.status === 401)).toBe(true);
    expect(stats.total).toBe(24);
    expect(stats.max).toBeGreaterThan(1);
    expect(stats.max).toBeLessThanOrEqual(4);
  });

  it('answers 503 with Retry-After when the queue is full', async () => {
    const { hasher } = instrumented(40);
    const s = makeServer({ trustProxy: true }, undefined, {
      hasher,
      hashLimits: { concurrency: 1, queue: 2 },
    });
    const res = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        login(s.raw, `ghost-${i}`, 'wrong wrong wrong', `10.7.0.${i}`),
      ),
    );
    const codes = res.map((r) => r.status).sort();
    expect(codes.filter((c) => c === 401).length).toBe(3); // 1 running + 2 queued
    expect(codes.filter((c) => c === 503).length).toBe(5);
    const busy = res.find((r) => r.status === 503) as Response;
    expect(busy.headers.get('retry-after')).toBe('2');
    // A refused hash was not the caller's failed guess: nobody is locked out by overload.
    expect((await login(s.raw, 'tester', TEST_PASSWORD, '10.7.9.9')).status).toBe(200);
  });

  it('limitHasher passes results and errors through and frees its slots', async () => {
    const inner = createHasher(TEST_PARAMS);
    let boom = true;
    const flaky: Hasher = {
      ...inner,
      verify: async (pw, h) => {
        if (boom) throw new Error('boom');
        return inner.verify(pw, h);
      },
    };
    const lim = limitHasher(flaky, { concurrency: 1, queue: 1 });
    const h = await lim.hash('some long password');
    await expect(lim.verify('x', h)).rejects.toThrow('boom');
    boom = false;
    expect(await lim.verify('some long password', h)).toBe(true);
    expect(lim.dummy).toBe(inner.dummy);
  });
});

describe('Vary: Origin', () => {
  it('is sent on every /api response that is not CORS-open, with or without an Origin', async () => {
    const s = makeServer({ corsOrigins: ['https://app.example'] });
    const paths: [string, RequestInit][] = [
      ['/api/tasks', { headers: { authorization: `Bearer ${s.token}` } }],
      ['/api/tasks', {}],
      ['/api/auth/login', json({ username: 'x', password: 'y' })],
      ['/api/sync', { headers: { origin: 'https://evil.example' } }],
    ];
    for (const [path, init] of paths) {
      const r = await s.raw.request(path, init);
      expect(r.headers.get('vary'), path).toMatch(/Origin/);
    }
    // The open endpoints answer everyone identically, so they need no Vary.
    expect((await s.raw.request('/api/health')).headers.get('vary')).toBeNull();
  });
});

describe('feed token rotation survives a crash', () => {
  it('a failure after the new hash is added leaves the old link and the shown token working', async () => {
    const s = makeServer();
    const old = s.store.feedToken;
    const realSet = s.store.setMeta.bind(s.store);
    s.store.setMeta = ((k: string, v: string) => {
      if (k === 'feed_token') throw new Error('crash');
      realSet(k, v);
    }) as typeof s.store.setMeta;
    expect(() => s.accounts.rotateFeedToken(s.user.id, s.store)).toThrow('crash');
    s.store.setMeta = realSet;
    expect(s.store.feedToken).toBe(old);
    expect((await s.raw.request(`/feeds/tasks.ics?token=${old}`)).status).toBe(200);
    const rows = s.authDb
      .prepare('SELECT COUNT(*) n FROM feed_tokens WHERE user_id = ?')
      .get(s.user.id) as {
      n: number;
    };
    expect(rows.n).toBe(2); // old and the orphaned new one: both harmless, neither is secret-leaking
    // The next rotation cleans up and leaves exactly one.
    const res = await s.app.request('/api/settings/feed-token/rotate', { method: 'POST' });
    const { feedToken } = (await res.json()) as { feedToken: string };
    expect((await s.raw.request(`/feeds/tasks.ics?token=${feedToken}`)).status).toBe(200);
    expect((await s.raw.request(`/feeds/tasks.ics?token=${old}`)).status).toBe(404);
    expect(
      (
        s.authDb.prepare('SELECT COUNT(*) n FROM feed_tokens WHERE user_id = ?').get(s.user.id) as {
          n: number;
        }
      ).n,
    ).toBe(1);
  });
});

describe('a request racing an account deletion cannot bring its files back', () => {
  const dirs: string[] = [];
  afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

  /** A JSON body that is sent in two halves, with the second held back until `finish()`. */
  function slowBody(text: string): { init: RequestInit; finish: () => void } {
    const enc = new TextEncoder();
    let ctl!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        ctl = c;
        c.enqueue(enc.encode(text.slice(0, 3)));
      },
    });
    return {
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: stream,
        ...({ duplex: 'half' } as object),
      },
      finish: () => {
        ctl.enqueue(enc.encode(text.slice(3)));
        ctl.close();
      },
    };
  }

  for (const [name, path, payload] of [
    ['sync', '/api/sync', JSON.stringify({ ops: [] })],
    ['CRUD', '/api/tasks', JSON.stringify({ title: 'too late' })],
  ] as const) {
    it(`${name}: a slow upload that finishes after the account was deleted is refused`, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'kaam-race-'));
      dirs.push(dir);
      const s = makeServer({}, undefined, { dir });
      const victim = s.addUser('victim');
      const files = () => readdirSync(dir).filter((f) => f.startsWith(victim.user.id));
      expect(files().length).toBeGreaterThan(0);

      const slow = slowBody(payload);
      const pending = Promise.resolve(victim.app.request(path, slow.init));
      await new Promise((r) => setTimeout(r, 20)); // the request is in, authenticated, mid-body
      s.accounts.deleteUser(victim.user.id); // e.g. the CLI
      expect(files()).toEqual([]);
      slow.finish();
      const res = await pending;
      expect(res.status).toBe(401);
      await new Promise((r) => setTimeout(r, 20));
      expect(files()).toEqual([]); // nothing was recreated
      expect(s.stores.has(victim.user.id)).toBe(false);
    });
  }

  it('an account removed from the auth database (database file still there) is refused too', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kaam-race-'));
    dirs.push(dir);
    const s = makeServer({}, undefined, { dir });
    const victim = s.addUser('victim');
    const slow = slowBody(JSON.stringify({ ops: [] }));
    const pending = Promise.resolve(victim.app.request('/api/sync', slow.init));
    await new Promise((r) => setTimeout(r, 20));
    s.authDb.prepare('DELETE FROM users WHERE id = ?').run(victim.user.id);
    slow.finish();
    expect((await pending).status).toBe(401);
  });

  for (const how of ['row deleted', 'account disabled'] as const) {
    it(`CRUD: a slow create is refused when the account is gone meanwhile (${how}), nothing written`, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'kaam-race-'));
      dirs.push(dir);
      const s = makeServer({}, undefined, { dir });
      const victim = s.addUser('victim');
      const slow = slowBody(JSON.stringify({ title: 'too late' }));
      const pending = Promise.resolve(victim.app.request('/api/tasks', slow.init));
      await new Promise((r) => setTimeout(r, 20));
      if (how === 'row deleted') {
        s.authDb.prepare('DELETE FROM users WHERE id = ?').run(victim.user.id);
      } else {
        s.authDb.prepare('UPDATE users SET disabled = 1 WHERE id = ?').run(victim.user.id);
      }
      slow.finish();
      expect((await pending).status).toBe(401);
      const tasks = victim.store.db.prepare('SELECT COUNT(*) n FROM tasks').get() as { n: number };
      expect(tasks.n).toBe(0);
    });
  }

  it('a cached store of an account deleted behind the server’s back is closed at the next check', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kaam-race-'));
    dirs.push(dir);
    const s = makeServer({}, undefined, { dir });
    const victim = s.addUser('victim');
    expect(s.stores.has(victim.user.id)).toBe(true);
    s.authDb.prepare('DELETE FROM users WHERE id = ?').run(victim.user.id);
    expect(() => s.accounts.withStore(victim.user.id, () => 1)).toThrow(/unauthorized/);
    expect(s.stores.has(victim.user.id)).toBe(false);
    expect(victim.store.db.open).toBe(false);
  });

  it('an account deleted by ANOTHER process (the CLI) is refused at the next request', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kaam-race-'));
    dirs.push(dir);
    const s = makeServer({}, undefined, { dir });
    const victim = s.addUser('victim');
    // The CLI deletes the user row and the file behind the server's back.
    s.authDb.prepare('DELETE FROM users WHERE id = ?').run(victim.user.id);
    for (const f of readdirSync(dir).filter((x) => x.startsWith(victim.user.id))) {
      rmSync(join(dir, f), { force: true });
    }
    expect((await victim.app.request('/api/sync', json({ ops: [] }))).status).toBe(401);
    expect(readdirSync(dir).filter((f) => f.startsWith(victim.user.id))).toEqual([]);
  });
});

describe('rehash on login', () => {
  it('still signs in when the hasher is overloaded for the rehash (the hash is upgraded later)', async () => {
    const weak = createHasher(TEST_PARAMS);
    const strong = createHasher({ ln: 11, r: 8, p: 1 });
    let busy = true;
    const hasher: Hasher = {
      ...strong,
      verify: (pw, h) => weak.verify(pw, h),
      hash: async (pw) => {
        if (busy) throw new HttpError(503, 'busy', { 'Retry-After': '2' });
        return strong.hash(pw);
      },
    };
    const s = makeServer({}, undefined, { hasher });
    const before = s.user.pw_hash;
    expect((await login(s.raw, 'tester', TEST_PASSWORD)).status).toBe(200);
    expect(s.accounts.byId(s.user.id)?.pw_hash).toBe(before);
    busy = false;
    expect((await login(s.raw, 'tester', TEST_PASSWORD)).status).toBe(200);
    expect(s.accounts.byId(s.user.id)?.pw_hash).not.toBe(before);
  });
});
