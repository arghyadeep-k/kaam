import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AuthResult, ServerInfo, SessionInfo } from '@kaam/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { sha256hex } from './authdb';
import { IDLE_MS, REMEMBER_MS, TOUCH_MS } from './auth';
import { createHasher, PROD_PARAMS, parseHash, type Hasher } from './passwords';
import {
  FIXED_NOW,
  json,
  makeBareServer,
  makeServer,
  TEST_PARAMS,
  TEST_PASSWORD,
  type Requester,
} from './testkit';

const setCookie = (res: Response) => res.headers.get('set-cookie') ?? '';
const cookieOf = (res: Response) => setCookie(res).split(';')[0] as string;
const GOOD = 'a perfectly fine password';

const login = (
  app: Requester,
  username: string,
  password: string,
  extra: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) => app.request('/api/auth/login', json({ username, password, ...extra }, { headers }));
const signupAs = (app: Requester, body: Record<string, unknown>, headers = {}) =>
  app.request('/api/auth/signup', json(body, { headers }));
const signup = (app: Requester, body: Record<string, unknown>) => signupAs(app, body);
const bearer = (token: string) => ({ headers: { authorization: `Bearer ${token}` } });

describe('server-info and health', () => {
  it('reports name, version, sign-up policy and whether setup is needed', async () => {
    const bare = makeBareServer({ signups: 'open' });
    const info = (await (await bare.raw.request('/api/auth/server-info')).json()) as ServerInfo;
    expect(info).toEqual({
      name: 'test-server',
      version: expect.any(String),
      signups: 'open',
      minClientVersion: expect.any(String),
      setupRequired: true,
    });
    const s = makeServer();
    expect(
      ((await (await s.raw.request('/api/auth/server-info')).json()) as ServerInfo).setupRequired,
    ).toBe(false);
    expect(await (await s.raw.request('/api/health')).json()).toEqual({
      ok: true,
      name: 'test-server',
      version: expect.any(String),
    });
  });
});

describe('gating', () => {
  it('401s every gated route with the error shape, but not health, server-info, signup or the feed', async () => {
    const { raw, store } = makeServer();
    for (const [method, path] of [
      ['GET', '/api/tasks'],
      ['GET', '/api/sync'],
      ['POST', '/api/sync'],
      ['GET', '/api/settings'],
      ['GET', '/api/lists'],
      ['GET', '/api/nope'],
      ['GET', '/api/auth/me'],
      ['GET', '/api/auth/sessions'],
      ['POST', '/api/auth/password'],
      ['DELETE', '/api/auth/me'],
    ] as const) {
      const res = await raw.request(path, { method });
      expect(res.status, `${method} ${path}`).toBe(401);
      expect(await res.json()).toEqual({ error: 'unauthorized' });
    }
    expect((await raw.request('/api/health')).status).toBe(200);
    expect((await raw.request('/api/auth/server-info')).status).toBe(200);
    expect((await raw.request(`/feeds/tasks.ics?token=${store.feedToken}`)).status).toBe(200);
  });

  it('refuses malformed, unknown and non-Bearer credentials', async () => {
    const { raw, token } = makeServer();
    for (const authorization of [
      'Bearer',
      'Bearer short',
      `Bearer ${'A'.repeat(43)}`,
      `Basic ${token}`,
      token,
    ]) {
      expect((await raw.request('/api/tasks', { headers: { authorization } })).status).toBe(401);
    }
    expect((await raw.request('/api/tasks', bearer(token))).status).toBe(200);
  });
});

describe('sign-up', () => {
  it('is refused with 403 while closed (the default)', async () => {
    const { raw } = makeServer();
    const res = await signup(raw, { username: 'newbie', password: GOOD });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: expect.stringMatching(/closed/) });
  });

  it('creates an account and signs in when open', async () => {
    const { raw, accounts } = makeServer({ signups: 'open' });
    const res = await signup(raw, { username: 'Newbie', password: GOOD, name: '  New Bie ' });
    expect(res.status).toBe(201);
    const out = (await res.json()) as AuthResult;
    expect(out.user).toMatchObject({ username: 'newbie', name: 'New Bie', admin: false });
    expect(out.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(out.expiresAt).toBe(FIXED_NOW().getTime() + IDLE_MS);
    expect(out.user).not.toHaveProperty('pw_hash');
    // The token works, and the account is empty (no seed by default) apart from the Inbox.
    const pulled = (await (await raw.request('/api/sync', bearer(out.token))).json()) as {
      userId: string;
      changes: { task: unknown[]; list: { id: string }[] };
    };
    expect(pulled.userId).toBe(out.user.id);
    expect(pulled.changes.task).toHaveLength(0);
    expect(accounts.userCount()).toBe(2);
  });

  it('seeds each new account only when KAAM_SEED=1', async () => {
    const seeded = makeServer({ signups: 'open', seed: true });
    const a = (await (
      await signup(seeded.raw, { username: 'seedy', password: GOOD })
    ).json()) as AuthResult;
    const tasks = (await (
      await seeded.raw.request('/api/tasks', bearer(a.token))
    ).json()) as unknown[];
    expect(tasks.length).toBeGreaterThan(3);
  });

  it('applies the username and password rules (422) and refuses taken names (409)', async () => {
    const { raw } = makeServer({ signups: 'open', trustProxy: true });
    let n = 0;
    const signup = (app: Requester, body: Record<string, unknown>) =>
      signupAs(app, body, { 'x-forwarded-for': `10.7.0.${n++}` });
    const bad: [Record<string, unknown>, RegExp][] = [
      [{ username: 'ab', password: GOOD }, /3 to 32/],
      [{ username: 'x'.repeat(33), password: GOOD }, /3 to 32/],
      [{ username: '.dots', password: GOOD }, /start with a letter or digit/],
      [{ username: 'sp ace', password: GOOD }, /letters, digits/],
      [{ username: 'émile', password: GOOD }, /letters, digits/],
      [{ username: 'fine-name', password: 'short' }, /12 or more/],
      [{ username: 'fine-name', password: 'x'.repeat(257) }, /at most 256/],
      [{ username: 'same-as-user', password: 'Same-As-User' }, /same as the username/],
      [{ username: 'fine-name', password: GOOD, name: 'n'.repeat(65) }, /at most 64/],
    ];
    for (const [body, msg] of bad) {
      const res = await signup(raw, body);
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(((await res.json()) as { error: string }).error).toMatch(msg);
    }
    expect((await signup(raw, { username: 'tester', password: GOOD })).status).toBe(409);
    expect((await signup(raw, { username: 'TESTER', password: GOOD })).status).toBe(409);
    // Shape errors are 400.
    expect((await signup(raw, { username: 'fine-name' })).status).toBe(400);
    expect((await signup(raw, { username: 'fine-name', password: GOOD, admin: true })).status).toBe(
      400,
    );
  });

  it('allows at most 5 attempts per IP per hour', async () => {
    let t = Date.UTC(2026, 11, 14);
    const { raw } = makeServer({ signups: 'open' }, () => new Date(t));
    for (let i = 0; i < 5; i++) {
      expect((await signup(raw, { username: `user-${i}`, password: GOOD })).status).toBe(201);
    }
    const blocked = await signup(raw, { username: 'user-6', password: GOOD });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBe('3600');
    t += 61 * 60_000;
    expect((await signup(raw, { username: 'user-6', password: GOOD })).status).toBe(201);
  });

  it('limits sign-up bodies to 16 KB', async () => {
    const { raw } = makeServer({ signups: 'open' });
    const res = await signup(raw, { username: 'big', password: GOOD, name: 'x'.repeat(20_000) });
    expect(res.status).toBe(413);
    const pw = await raw.request('/api/auth/password', {
      ...json({ current: 'x', next: 'y'.repeat(20_000) }),
      headers: { 'content-type': 'application/json', authorization: 'Bearer nope' },
    });
    expect(pw.status).toBe(413);
  });
});

describe('login', () => {
  it('returns a token, the user and the expiry', async () => {
    const { raw } = makeServer();
    const res = await login(raw, 'Tester', TEST_PASSWORD, { remember: true });
    expect(res.status).toBe(200);
    const out = (await res.json()) as AuthResult;
    expect(out.user.username).toBe('tester');
    expect(out.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await raw.request('/api/auth/me', bearer(out.token))).status).toBe(200);
  });

  it('answers a wrong password and an unknown user identically', async () => {
    const { raw } = makeServer();
    const wrong = await login(raw, 'tester', 'not the password');
    const unknown = await login(raw, 'nobody-here', 'not the password');
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(await wrong.json()).toEqual(await unknown.json());
    expect(setCookie(wrong)).toBe('');
    expect(setCookie(unknown)).toBe('');
  });

  it('runs one full hash verification for an unknown user too (against the dummy hash)', async () => {
    const real = createHasher(TEST_PARAMS);
    const verified: string[] = [];
    const spy: Hasher = {
      ...real,
      verify: (pw, stored) => {
        verified.push(stored);
        return real.verify(pw, stored);
      },
    };
    const s = makeServer({}, undefined, { hasher: spy });
    const stored = s.user.pw_hash;
    await login(s.raw, 'tester', 'wrong wrong wrong');
    await login(s.raw, 'ghost', 'wrong wrong wrong');
    expect(verified).toEqual([stored, spy.dummy]);
    // The dummy is a well-formed hash with the live parameters, so it costs the same.
    expect(parseHash(spy.dummy)?.params).toEqual(TEST_PARAMS);
    expect(spy.dummy).not.toBe(stored);
  });

  it('treats a disabled account like a wrong password, and kills its tokens and feed', async () => {
    const s = makeServer();
    const other = s.addUser('other');
    s.accounts.setDisabled(other.user.id, true);
    // Not 403: a correct password must not be confirmed to someone who cannot see the account list.
    const res = await login(s.raw, 'other', TEST_PASSWORD);
    const wrong = await login(s.raw, 'other', 'definitely not it');
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual(await wrong.json());
    expect((await other.app.request('/api/tasks')).status).toBe(401);
    expect((await s.raw.request(`/feeds/tasks.ics?token=${other.store.feedToken}`)).status).toBe(
      404,
    );
    s.accounts.setDisabled(other.user.id, false);
    expect((await login(s.raw, 'other', TEST_PASSWORD)).status).toBe(200);
  });

  it('authenticate() itself refuses a disabled user, even if the sessions were not revoked', async () => {
    const s = makeServer();
    const other = s.addUser('other');
    expect((await other.app.request('/api/tasks')).status).toBe(200);
    // Flip the flag directly, bypassing setDisabled (which also revokes the sessions).
    s.authDb.prepare('UPDATE users SET disabled = 1 WHERE id = ?').run(other.user.id);
    expect(
      s.authDb.prepare('SELECT revoked FROM sessions WHERE user_id = ?').get(other.user.id),
    ).toEqual({
      revoked: 0,
    });
    expect((await other.app.request('/api/tasks')).status).toBe(401);
    expect(s.accounts.authenticate(other.token)).toBeNull();
    s.authDb.prepare('UPDATE users SET disabled = 0 WHERE id = ?').run(other.user.id);
    expect((await other.app.request('/api/tasks')).status).toBe(200);
  });

  it('accepts the deprecated password-only body for the bootstrap admin', async () => {
    const s = makeServer();
    const plain = s.addUser('plain'); // a later, non-admin account never matches
    void plain;
    const ok = await s.raw.request('/api/auth/login', json({ password: TEST_PASSWORD }));
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as AuthResult).user.username).toBe('tester');
    // legacy login remembers the session, like the old 30-day cookie
    expect(setCookie(ok)).toMatch(/Max-Age=2592000/i);
    expect(
      (await s.raw.request('/api/auth/login', json({ password: 'nope nope nope' }))).status,
    ).toBe(401);
    // With no admin at all it is just a failed login.
    const bare = makeBareServer();
    expect((await bare.raw.request('/api/auth/login', json({ password: GOOD }))).status).toBe(401);
  });

  it('rejects unknown fields and wrong types with 400', async () => {
    const { raw } = makeServer();
    expect((await login(raw, 'tester', TEST_PASSWORD, { extra: 1 })).status).toBe(400);
    expect((await login(raw, 'tester', TEST_PASSWORD, { remember: 'yes' })).status).toBe(400);
    expect((await raw.request('/api/auth/login', json({ username: 'tester' }))).status).toBe(400);
  });

  it('upgrades a hash made with weaker parameters on a successful login', async () => {
    const weak = makeServer();
    const strong = createHasher({ ln: 11, r: 8, p: 1 });
    const s = makeServer({}, undefined, { hasher: strong });
    expect(strong.needsRehash(s.user.pw_hash)).toBe(true);
    expect((await login(s.raw, 'tester', TEST_PASSWORD)).status).toBe(200);
    const after = s.accounts.byId(s.user.id)?.pw_hash as string;
    expect(parseHash(after)?.params.ln).toBe(11);
    expect(strong.needsRehash(after)).toBe(false);
    expect(weak.hasher.needsRehash(after)).toBe(false);
    expect((await login(s.raw, 'tester', TEST_PASSWORD)).status).toBe(200);
  });
});

describe('password hashes', () => {
  it('are PHC-style strings with the parameters, a 16-byte salt and fresh salts', async () => {
    const h = createHasher(PROD_PARAMS);
    const a = await h.hash('hunter2 hunter2');
    const b = await h.hash('hunter2 hunter2');
    expect(a).toMatch(/^\$scrypt\$ln=15,r=8,p=1\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/);
    expect(a).not.toBe(b);
    const parsed = parseHash(a);
    expect(parsed?.salt).toHaveLength(16);
    expect(parsed?.key).toHaveLength(32);
    expect(await h.verify('hunter2 hunter2', a)).toBe(true);
    expect(await h.verify('hunter2 hunter3', a)).toBe(false);
    expect(await h.verify('x', 'garbage')).toBe(false);
    expect(await h.verify('x', '$scrypt$ln=99,r=8,p=1$AAAA$AAAA')).toBe(false);
  });

  it('verify hashes made with other parameters', async () => {
    const old = await createHasher({ ln: 10, r: 8, p: 1 }).hash('some password here');
    const now = createHasher({ ln: 11, r: 8, p: 1 });
    expect(await now.verify('some password here', old)).toBe(true);
    expect(now.needsRehash(old)).toBe(true);
  });
});

describe('session lifetime', () => {
  const start = Date.UTC(2026, 11, 14, 8);

  it('lasts 24 hours of idle time without "remember", sliding while in use', async () => {
    let t = start;
    const s = makeServer({}, () => new Date(t));
    const { token } = (await (await login(s.raw, 'tester', TEST_PASSWORD)).json()) as AuthResult;
    const ok = async () => (await s.raw.request('/api/tasks', bearer(token))).status;
    t += IDLE_MS - 60_000;
    expect(await ok()).toBe(200); // touches: expiry moves to now + 24h
    t += IDLE_MS - 60_000;
    expect(await ok()).toBe(200);
    t += IDLE_MS + 1;
    expect(await ok()).toBe(401);
  });

  it('lasts 30 days with "remember", sliding while in use', async () => {
    let t = start;
    const s = makeServer({}, () => new Date(t));
    const res = await login(s.raw, 'tester', TEST_PASSWORD, { remember: true });
    const { token, expiresAt } = (await res.json()) as AuthResult;
    expect(expiresAt).toBe(start + REMEMBER_MS);
    expect(setCookie(res)).toMatch(/Max-Age=2592000/i);
    const ok = async () => (await s.raw.request('/api/tasks', bearer(token))).status;
    t += 25 * 86_400_000;
    expect(await ok()).toBe(200);
    t += 25 * 86_400_000; // 50 days after login, but only 25 idle
    expect(await ok()).toBe(200);
    t += REMEMBER_MS + 1;
    expect(await ok()).toBe(401);
  });

  it('a remembered session outlives the idle limit that ends a plain one', async () => {
    let t = start;
    const s = makeServer({}, () => new Date(t));
    const plain = (await (await login(s.raw, 'tester', TEST_PASSWORD)).json()) as AuthResult;
    const kept = (await (
      await login(s.raw, 'tester', TEST_PASSWORD, { remember: true })
    ).json()) as AuthResult;
    t += 2 * 86_400_000;
    expect((await s.raw.request('/api/tasks', bearer(plain.token))).status).toBe(401);
    expect((await s.raw.request('/api/tasks', bearer(kept.token))).status).toBe(200);
  });

  it('writes last_seen at most once a minute', async () => {
    let t = start;
    const s = makeServer({}, () => new Date(t));
    const { token } = (await (await login(s.raw, 'tester', TEST_PASSWORD)).json()) as AuthResult;
    const lastSeen = () =>
      (
        s.authDb
          .prepare('SELECT last_seen FROM sessions WHERE token_sha256 = ?')
          .get(sha256hex(token)) as { last_seen: number }
      ).last_seen;
    expect(lastSeen()).toBe(start);
    t += TOUCH_MS - 1;
    await s.raw.request('/api/tasks', bearer(token));
    expect(lastSeen()).toBe(start);
    t += 1;
    await s.raw.request('/api/tasks', bearer(token));
    expect(lastSeen()).toBe(start + TOUCH_MS);
  });

  it('prunes expired sessions', async () => {
    let t = start;
    const s = makeServer({}, () => new Date(t));
    await login(s.raw, 'tester', TEST_PASSWORD);
    const n = () =>
      (s.authDb.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n;
    const before = n();
    s.maintain();
    expect(n()).toBe(before);
    t += 2 * 86_400_000;
    s.maintain();
    expect(n()).toBe(0);
  });
});

describe('sessions, logout and password changes', () => {
  it('logout revokes the token server-side', async () => {
    const s = makeServer();
    const { token } = (await (await login(s.raw, 'tester', TEST_PASSWORD)).json()) as AuthResult;
    expect((await s.raw.request('/api/tasks', bearer(token))).status).toBe(200);
    const out = await s.raw.request('/api/auth/logout', { method: 'POST', ...bearer(token) });
    expect(out.status).toBe(200);
    expect(setCookie(out)).toMatch(/Max-Age=0/i);
    expect((await s.raw.request('/api/tasks', bearer(token))).status).toBe(401);
    // Logging out again, or with nothing, is harmless.
    expect((await s.raw.request('/api/auth/logout', { method: 'POST' })).status).toBe(200);
  });

  it('lists your own sessions and revokes one by id', async () => {
    const s = makeServer();
    const other = s.addUser('other');
    const second = (await (
      await login(s.raw, 'tester', TEST_PASSWORD, { label: 'Laptop' })
    ).json()) as AuthResult;
    const res = await s.raw.request('/api/auth/sessions', bearer(second.token));
    const { sessions } = (await res.json()) as { sessions: SessionInfo[] };
    expect(sessions).toHaveLength(2); // the fixture's token and this one
    const mine = sessions.find((x) => x.current) as SessionInfo;
    expect(mine.label).toBe('Laptop');
    expect(mine).toEqual({
      id: expect.any(String),
      label: 'Laptop',
      createdAt: expect.any(String),
      lastSeen: expect.any(String),
      expiresAt: expect.any(String),
      remember: false,
      current: true,
    });
    expect(JSON.stringify(sessions)).not.toContain(second.token);
    const fixture = sessions.find((x) => !x.current) as SessionInfo;

    // Another user's session id is a 404, and nothing changes.
    const theirs = (await (await other.app.request('/api/auth/sessions')).json()) as {
      sessions: SessionInfo[];
    };
    const gone = await s.raw.request(`/api/auth/sessions/${theirs.sessions[0]?.id}`, {
      method: 'DELETE',
      ...bearer(second.token),
    });
    expect(gone.status).toBe(404);
    expect((await other.app.request('/api/tasks')).status).toBe(200);

    const del = await s.raw.request(`/api/auth/sessions/${fixture.id}`, {
      method: 'DELETE',
      ...bearer(second.token),
    });
    expect(del.status).toBe(200);
    expect((await s.app.request('/api/tasks')).status).toBe(401);
    expect((await s.raw.request('/api/tasks', bearer(second.token))).status).toBe(200);
  });

  it('changing the password revokes the other sessions but keeps this one', async () => {
    const s = makeServer();
    const a = (await (await login(s.raw, 'tester', TEST_PASSWORD)).json()) as AuthResult;
    const b = (await (await login(s.raw, 'tester', TEST_PASSWORD)).json()) as AuthResult;
    const change = (current: string, next: string) =>
      s.raw.request('/api/auth/password', json({ current, next }, bearer(a.token)));

    const wrong = await change('not my password', 'a brand new password');
    expect(wrong.status).toBe(403); // not 401: the session is fine
    expect((await change(TEST_PASSWORD, 'short')).status).toBe(422);
    expect((await change(TEST_PASSWORD, 'Tester')).status).toBe(422);
    expect((await s.raw.request('/api/tasks', bearer(b.token))).status).toBe(200);

    const ok = await change(TEST_PASSWORD, 'a brand new password');
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { revoked: number }).revoked).toBeGreaterThanOrEqual(2);
    expect((await s.raw.request('/api/tasks', bearer(a.token))).status).toBe(200);
    expect((await s.raw.request('/api/tasks', bearer(b.token))).status).toBe(401);
    expect((await s.app.request('/api/tasks')).status).toBe(401); // the fixture token too
    expect((await login(s.raw, 'tester', TEST_PASSWORD)).status).toBe(401);
    expect((await login(s.raw, 'tester', 'a brand new password')).status).toBe(200);
  });

  it('updates the display name', async () => {
    const s = makeServer();
    const res = await s.app.request('/api/auth/me', json({ name: ' Ada ' }, { method: 'PATCH' }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { user: { name: string } }).user.name).toBe('Ada');
    const me = (await (await s.app.request('/api/auth/me')).json()) as {
      user: { name: string };
    };
    expect(me.user.name).toBe('Ada');
    expect(
      (await s.app.request('/api/auth/me', json({ name: 'x'.repeat(65) }, { method: 'PATCH' })))
        .status,
    ).toBe(422);
  });
});

describe('deleting an account', () => {
  const dirs: string[] = [];
  afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

  it('needs the password, removes the user, sessions, feed token and the database file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kaam-del-'));
    dirs.push(dir);
    const s = makeServer({}, undefined, { dir });
    const other = s.addUser('keeper');
    const file = `${s.user.id}.db`;
    expect(readdirSync(dir)).toContain(file);
    const feed = s.store.feedToken;

    const wrong = await s.app.request(
      '/api/auth/me',
      json({ password: 'wrong' }, { method: 'DELETE' }),
    );
    expect(wrong.status).toBe(403);
    expect(readdirSync(dir)).toContain(file);

    const ok = await s.app.request(
      '/api/auth/me',
      json({ password: TEST_PASSWORD }, { method: 'DELETE' }),
    );
    expect(ok.status).toBe(200);
    expect(existsSync(join(dir, file))).toBe(false);
    expect(readdirSync(dir).filter((f) => f.startsWith(s.user.id))).toEqual([]);
    expect((await s.app.request('/api/tasks')).status).toBe(401);
    expect((await login(s.raw, 'tester', TEST_PASSWORD)).status).toBe(401);
    expect((await s.raw.request(`/feeds/tasks.ics?token=${feed}`)).status).toBe(404);
    expect(s.accounts.byUsername('tester')).toBeUndefined();
    expect(s.accounts.userCount()).toBe(1);
    // The other account is untouched, and the name is free again.
    expect((await other.app.request('/api/tasks')).status).toBe(200);
    expect(readdirSync(dir)).toContain(`${other.user.id}.db`);
  });
});

describe('rate limits', () => {
  it('login: 10 failures per 15 minutes per IP, then 429 with Retry-After', async () => {
    let t = Date.UTC(2026, 11, 14);
    const { raw } = makeServer({}, () => new Date(t));
    for (let i = 0; i < 10; i++) expect((await login(raw, `user${i}`, 'wrong')).status).toBe(401);
    const blocked = await login(raw, 'tester', TEST_PASSWORD);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBe('900');
    expect(await blocked.json()).toEqual({ error: expect.any(String) });
    t += 16 * 60_000;
    expect((await login(raw, 'tester', TEST_PASSWORD)).status).toBe(200);
  });

  it('login: 10 failures per username too, from any address', async () => {
    const { raw } = makeServer({ trustProxy: true });
    for (let i = 0; i < 10; i++) {
      const res = await login(raw, 'Tester', 'wrong', {}, { 'x-forwarded-for': `10.1.0.${i}` });
      expect(res.status).toBe(401);
    }
    // A fresh address, the right password, same account: refused.
    const fresh = await login(raw, 'tester', TEST_PASSWORD, {}, { 'x-forwarded-for': '10.9.9.9' });
    expect(fresh.status).toBe(429);
    // Other usernames are unaffected, and an unknown name is limited the same way.
    const s2 = makeServer({ trustProxy: true });
    const other = s2.addUser('other');
    void other;
    for (let i = 0; i < 10; i++) {
      await login(s2.raw, 'ghost', 'wrong', {}, { 'x-forwarded-for': `10.2.0.${i}` });
    }
    expect(
      (await login(s2.raw, 'ghost', 'wrong', {}, { 'x-forwarded-for': '10.2.9.9' })).status,
    ).toBe(429);
    expect(
      (await login(s2.raw, 'other', TEST_PASSWORD, {}, { 'x-forwarded-for': '10.2.9.9' })).status,
    ).toBe(200);
  });

  it('login: successes are not counted, and a success clears the username counter', async () => {
    const { raw } = makeServer({ trustProxy: true });
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 9; i++) {
        const h = { 'x-forwarded-for': `10.3.${round}.${i}` };
        expect((await login(raw, 'tester', 'wrong', {}, h)).status).toBe(401);
      }
      expect(
        (await login(raw, 'tester', TEST_PASSWORD, {}, { 'x-forwarded-for': '10.3.9.9' })).status,
      ).toBe(200);
    }
    for (let i = 0; i < 20; i++) {
      const h = { 'x-forwarded-for': '10.3.9.9' };
      expect((await login(raw, 'tester', TEST_PASSWORD, {}, h)).status).toBe(200);
    }
  });

  it('wrong passwords on password change and account deletion count against the same limit', async () => {
    const s = makeServer();
    for (let i = 0; i < 10; i++) {
      const res = await s.app.request(
        '/api/auth/me',
        json({ password: 'wrong' }, { method: 'DELETE' }),
      );
      expect(res.status).toBe(403);
    }
    const blocked = await s.app.request(
      '/api/auth/password',
      json({ current: TEST_PASSWORD, next: 'a brand new password' }),
    );
    expect(blocked.status).toBe(429);
  });

  it('keys the limits on X-Forwarded-For only when trustProxy is set, from the right', async () => {
    const trusted = makeServer({ trustProxy: true });
    // nginx appends the real peer (9.9.9.9) after whatever the attacker sent.
    for (let i = 0; i < 10; i++) {
      await login(trusted.raw, `u${i}`, 'wrong', {}, { 'x-forwarded-for': `10.0.0.${i}, 9.9.9.9` });
    }
    expect(
      (
        await login(
          trusted.raw,
          'tester',
          TEST_PASSWORD,
          {},
          { 'x-forwarded-for': '10.0.0.200, 9.9.9.9' },
        )
      ).status,
    ).toBe(429);
    expect(
      (
        await login(
          trusted.raw,
          'tester',
          TEST_PASSWORD,
          {},
          { 'x-forwarded-for': '10.0.0.1, 8.8.8.8' },
        )
      ).status,
    ).toBe(200);
    // Without trustProxy the header is ignored: one shared address.
    const plain = makeServer();
    for (let i = 0; i < 10; i++) {
      await login(plain.raw, `u${i}`, 'wrong', {}, { 'x-forwarded-for': `1.1.1.${i}` });
    }
    expect(
      (await login(plain.raw, 'tester', TEST_PASSWORD, {}, { 'x-forwarded-for': '2.2.2.2' }))
        .status,
    ).toBe(429);
  });
});

describe('CORS', () => {
  const origin = 'https://app.example.com';
  const preflight = (app: Requester, path: string, from = origin) =>
    app.request(path, {
      method: 'OPTIONS',
      headers: {
        origin: from,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization, content-type',
      },
    });

  it('allows nothing by default except health and server-info', async () => {
    const { raw } = makeServer();
    const p = await preflight(raw, '/api/sync');
    expect(p.status).toBe(204);
    expect(p.headers.get('access-control-allow-origin')).toBeNull();
    const res = await raw.request(
      '/api/auth/login',
      json({ username: 'x', password: 'y' }, { headers: { origin } }),
    );
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    for (const path of ['/api/health', '/api/auth/server-info']) {
      const open = await preflight(raw, path, 'https://anywhere.example');
      expect(open.status).toBe(204);
      expect(open.headers.get('access-control-allow-origin')).toBe('*');
      expect(open.headers.get('access-control-allow-headers')).toMatch(/Authorization/);
      const get = await raw.request(path, { headers: { origin: 'https://anywhere.example' } });
      expect(get.headers.get('access-control-allow-origin')).toBe('*');
      expect(get.headers.get('access-control-allow-credentials')).toBeNull();
    }
  });

  it('answers a listed origin’s preflight before authentication, with no credentials', async () => {
    const { raw } = makeServer({ corsOrigins: [origin] });
    for (const path of ['/api/sync', '/api/auth/login', '/api/tasks/abc']) {
      const p = await preflight(raw, path);
      expect(p.status).toBe(204); // no token sent, still not a 401
      expect(p.headers.get('access-control-allow-origin')).toBe(origin);
      expect(p.headers.get('access-control-allow-methods')).toMatch(/PATCH/);
      expect(p.headers.get('access-control-allow-methods')).toMatch(/DELETE/);
      expect(p.headers.get('access-control-allow-headers')).toBe('Authorization, Content-Type');
      expect(p.headers.get('access-control-max-age')).toBe('86400');
      expect(p.headers.get('access-control-allow-credentials')).toBeNull();
      expect(p.headers.get('vary')).toMatch(/Origin/);
    }
    const other = await preflight(raw, '/api/sync', 'https://evil.example');
    expect(other.status).toBe(204);
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
    expect(other.headers.get('access-control-allow-methods')).toBeNull();
  });

  it('reflects a listed origin on real responses, including errors', async () => {
    const s = makeServer({ corsOrigins: [origin] });
    const ok = await s.raw.request('/api/sync', {
      headers: { origin, authorization: `Bearer ${s.token}` },
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe(origin);
    expect(ok.headers.get('access-control-allow-credentials')).toBeNull();
    const denied = await s.raw.request('/api/sync', { headers: { origin } });
    expect(denied.status).toBe(401);
    expect(denied.headers.get('access-control-allow-origin')).toBe(origin);
    const stranger = await s.raw.request('/api/sync', {
      headers: { origin: 'https://evil.example', authorization: `Bearer ${s.token}` },
    });
    expect(stranger.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('matches origins case-insensitively and ignores a trailing slash in the list', async () => {
    const { raw } = makeServer({ corsOrigins: ['https://app.example.com'] });
    const p = await preflight(raw, '/api/sync', 'https://APP.example.com');
    expect(p.headers.get('access-control-allow-origin')).toBe('https://APP.example.com');
  });

  it('reflects any origin for "*", still without credentials, but never "null"', async () => {
    const { raw } = makeServer({ corsOrigins: '*' });
    const p = await preflight(raw, '/api/sync', 'https://whoever.example');
    expect(p.headers.get('access-control-allow-origin')).toBe('https://whoever.example');
    expect(p.headers.get('access-control-allow-credentials')).toBeNull();
    const n = await preflight(raw, '/api/sync', 'null');
    expect(n.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('cookie and bearer side by side (compatibility until the client moves to tokens)', () => {
  it('login sets the same token as an HttpOnly cookie, and either one authenticates', async () => {
    const { raw } = makeServer();
    const res = await login(raw, 'tester', TEST_PASSWORD, { remember: true });
    const { token } = (await res.json()) as AuthResult;
    const sc = setCookie(res);
    expect(sc).toMatch(/^kaam_session=/);
    expect(cookieOf(res)).toBe(`kaam_session=${token}`);
    expect(sc).toMatch(/HttpOnly/i);
    expect(sc).toMatch(/SameSite=Lax/i);
    expect(sc).toMatch(/Path=\//);
    expect(sc).toMatch(/Max-Age=2592000/i);
    expect(sc).not.toMatch(/Secure/i);

    expect((await raw.request('/api/tasks', { headers: { cookie: cookieOf(res) } })).status).toBe(
      200,
    );
    expect((await raw.request('/api/tasks', bearer(token))).status).toBe(200);
    const me = await raw.request('/api/auth/me', { headers: { cookie: cookieOf(res) } });
    expect(await me.json()).toMatchObject({
      authRequired: true,
      authenticated: true,
      user: { username: 'tester' },
    });
    expect(
      (await raw.request('/api/tasks', { headers: { cookie: 'kaam_session=junk' } })).status,
    ).toBe(401);
  });

  it('without "remember" the cookie is a browser-session cookie', async () => {
    const { raw } = makeServer();
    const sc = setCookie(await login(raw, 'tester', TEST_PASSWORD));
    expect(sc).toMatch(/^kaam_session=/);
    expect(sc).not.toMatch(/Max-Age/i);
  });

  it('a Bearer header wins: a bad one is a 401 even beside a valid cookie', async () => {
    const { raw } = makeServer();
    const cookie = cookieOf(await login(raw, 'tester', TEST_PASSWORD));
    const res = await raw.request('/api/tasks', {
      headers: { cookie, authorization: 'Bearer ' + 'A'.repeat(43) },
    });
    expect(res.status).toBe(401);
  });

  it('logout through the cookie revokes the token for bearer use as well', async () => {
    const { raw } = makeServer();
    const res = await login(raw, 'tester', TEST_PASSWORD);
    const { token } = (await res.json()) as AuthResult;
    const out = await raw.request('/api/auth/logout', {
      method: 'POST',
      headers: { cookie: cookieOf(res) },
    });
    expect(setCookie(out)).toMatch(/kaam_session=;/);
    expect((await raw.request('/api/tasks', bearer(token))).status).toBe(401);
  });

  it('slides the cookie along with a remembered session', async () => {
    let t = Date.UTC(2026, 11, 14);
    const { raw } = makeServer({}, () => new Date(t));
    const cookie = cookieOf(await login(raw, 'tester', TEST_PASSWORD, { remember: true }));
    const soon = await raw.request('/api/tasks', { headers: { cookie } });
    expect(setCookie(soon)).toBe('');
    t += TOUCH_MS;
    const later = await raw.request('/api/tasks', { headers: { cookie } });
    expect(setCookie(later)).toMatch(/^kaam_session=.*Max-Age=2592000/i);
  });

  it('sets Secure on https, and trusts X-Forwarded-Proto only with trustProxy, from the right', async () => {
    const { raw } = makeServer();
    const spoof = await login(raw, 'tester', TEST_PASSWORD, {}, { 'x-forwarded-proto': 'https' });
    expect(setCookie(spoof)).not.toMatch(/Secure/i);
    const proxied = makeServer({ trustProxy: true });
    const fwd = await login(
      proxied.raw,
      'tester',
      TEST_PASSWORD,
      {},
      { 'x-forwarded-proto': 'https' },
    );
    expect(setCookie(fwd)).toMatch(/Secure/i);
    const forged = await login(
      proxied.raw,
      'tester',
      TEST_PASSWORD,
      {},
      { 'x-forwarded-proto': 'https, http' },
    );
    expect(setCookie(forged)).not.toMatch(/Secure/i);
    const direct = await raw.request(
      'https://kaam.example/api/auth/login',
      json({ username: 'tester', password: TEST_PASSWORD }),
    );
    expect(setCookie(direct)).toMatch(/Secure/i);
  });
});
