import { describe, expect, it } from 'vitest';
import { json, makeServer } from './testkit';

const setCookie = (res: Response) => res.headers.get('set-cookie') ?? '';
const cookieOf = (res: Response) => setCookie(res).split(';')[0] as string;

describe('auth disabled', () => {
  it('leaves the API open', async () => {
    const { app } = makeServer();
    expect(await (await app.request('/api/auth/me')).json()).toEqual({
      authRequired: false,
      authenticated: true,
    });
    expect((await app.request('/api/tasks')).status).toBe(200);
    expect(await (await app.request('/api/health')).json()).toEqual({
      ok: true,
      name: 'test-server',
      version: expect.any(String),
    });
  });
});

describe('auth enabled', () => {
  const login = (app: ReturnType<typeof makeServer>['app'], password: string, headers = {}) =>
    app.request('/api/auth/login', json({ password }, { headers }));

  it('401s every gated route with the error shape, but not health, auth or the feed', async () => {
    const { app, store } = makeServer({ password: 'secret' });
    for (const [method, path] of [
      ['GET', '/api/tasks'],
      ['GET', '/api/sync'],
      ['POST', '/api/sync'],
      ['GET', '/api/settings'],
      ['GET', '/api/lists'],
      ['GET', '/api/nope'],
    ] as const) {
      const res = await app.request(path, { method });
      expect(res.status, `${method} ${path}`).toBe(401);
      expect(await res.json()).toEqual({ error: 'unauthorized' });
    }
    expect((await app.request('/api/health')).status).toBe(200);
    expect(await (await app.request('/api/auth/me')).json()).toEqual({
      authRequired: true,
      authenticated: false,
    });
    const feed = await app.request(`/feeds/tasks.ics?token=${store.feedToken}`);
    expect(feed.status).toBe(200);
  });

  it('rejects a wrong password and accepts the right one with a hardened cookie', async () => {
    const { app } = makeServer({ password: 'secret' });
    const bad = await login(app, 'nope');
    expect(bad.status).toBe(401);
    expect(await bad.json()).toEqual({ error: expect.any(String) });
    expect(setCookie(bad)).toBe('');

    const ok = await login(app, 'secret');
    expect(ok.status).toBe(200);
    const sc = setCookie(ok);
    expect(sc).toMatch(/^kaam_session=/);
    expect(sc).toMatch(/HttpOnly/i);
    expect(sc).toMatch(/SameSite=Lax/i);
    expect(sc).toMatch(/Path=\//);
    expect(sc).toMatch(/Max-Age=2592000/i);
    expect(sc).not.toMatch(/Secure/i);

    const cookie = cookieOf(ok);
    expect((await app.request('/api/tasks', { headers: { cookie } })).status).toBe(200);
    expect(await (await app.request('/api/auth/me', { headers: { cookie } })).json()).toEqual({
      authRequired: true,
      authenticated: true,
    });
    expect(
      (await app.request('/api/tasks', { headers: { cookie: 'kaam_session=v1.1.garbage' } }))
        .status,
    ).toBe(401);
  });

  it('sets Secure on https, and trusts X-Forwarded-Proto only with trustProxy', async () => {
    const { app } = makeServer({ password: 'secret' });
    const spoof = await login(app, 'secret', { 'x-forwarded-proto': 'https' });
    expect(setCookie(spoof)).not.toMatch(/Secure/i);
    const proxied = makeServer({ password: 'secret', trustProxy: true });
    const fwd = await login(proxied.app, 'secret', { 'x-forwarded-proto': 'https' });
    expect(setCookie(fwd)).toMatch(/Secure/i);
    const direct = await app.request(
      'https://kaam.example/api/auth/login',
      json({ password: 'secret' }),
    );
    expect(setCookie(direct)).toMatch(/Secure/i);
  });

  it('logout clears the cookie', async () => {
    const { app } = makeServer({ password: 'secret' });
    const res = await app.request('/api/auth/logout', { method: 'POST' });
    expect(res.status).toBe(200);
    expect(setCookie(res)).toMatch(/kaam_session=;/);
    expect(setCookie(res)).toMatch(/Max-Age=0/i);
  });

  it('logout revokes the session server-side', async () => {
    const { app, store } = makeServer({ password: 'secret' });
    const cookie = cookieOf(await login(app, 'secret'));
    expect((await app.request('/api/tasks', { headers: { cookie } })).status).toBe(200);
    const out = await app.request('/api/auth/logout', { method: 'POST', headers: { cookie } });
    expect(setCookie(out)).toMatch(/Max-Age=0/i);
    // The old cookie, replayed, no longer works.
    expect((await app.request('/api/tasks', { headers: { cookie } })).status).toBe(401);
    const n = (
      store.db.prepare('SELECT COUNT(*) AS n FROM revoked_sessions').get() as { n: number }
    ).n;
    expect(n).toBe(1);
    // Another login still works, with a different session id.
    const c2 = cookieOf(await login(app, 'secret'));
    expect(c2).not.toBe(cookie);
    expect((await app.request('/api/tasks', { headers: { cookie: c2 } })).status).toBe(200);
  });

  it('prunes expired revocations', async () => {
    let t = Date.UTC(2026, 11, 14);
    const { app, store } = makeServer({ password: 'secret' }, () => new Date(t));
    const cookie = cookieOf(await login(app, 'secret'));
    await app.request('/api/auth/logout', { method: 'POST', headers: { cookie } });
    store.prune();
    expect(store.db.prepare('SELECT * FROM revoked_sessions').all()).toHaveLength(1);
    t += 31 * 86_400_000;
    store.prune();
    expect(store.db.prepare('SELECT * FROM revoked_sessions').all()).toHaveLength(0);
  });

  it('renews past half its life and expires after 30 days', async () => {
    let t = Date.UTC(2026, 11, 14);
    const { app } = makeServer({ password: 'secret' }, () => new Date(t));
    const cookie = cookieOf(await login(app, 'secret'));

    t += 5 * 86_400_000;
    const young = await app.request('/api/tasks', { headers: { cookie } });
    expect(young.status).toBe(200);
    expect(setCookie(young)).toBe('');

    t += 11 * 86_400_000; // 16 days old
    const renewed = await app.request('/api/tasks', { headers: { cookie } });
    expect(renewed.status).toBe(200);
    expect(setCookie(renewed)).toMatch(/^kaam_session=/);

    t += 40 * 86_400_000; // original token long expired
    expect((await app.request('/api/tasks', { headers: { cookie } })).status).toBe(401);
    expect(
      (await app.request('/api/tasks', { headers: { cookie: cookieOf(renewed) } })).status,
    ).toBe(401);
  });

  it('invalidates sessions when the password changes', async () => {
    const a = makeServer({ password: 'one' });
    const cookie = cookieOf(await login(a.app, 'one'));
    const { createServer } = await import('./app');
    const b = createServer({ db: a.db, config: { ...a.config, password: 'two' } });
    expect((await b.app.request('/api/tasks', { headers: { cookie } })).status).toBe(401);
  });

  it('rate-limits login to 10 per 15 minutes per IP', async () => {
    let t = Date.UTC(2026, 11, 14);
    const { app } = makeServer({ password: 'secret' }, () => new Date(t));
    for (let i = 0; i < 10; i++) expect((await login(app, 'wrong')).status).toBe(401);
    const blocked = await login(app, 'secret');
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({ error: expect.any(String) });
    t += 16 * 60_000;
    expect((await login(app, 'secret')).status).toBe(200);
  });

  it('counts failed attempts only, and a success clears the counter', async () => {
    const { app } = makeServer({ password: 'secret' });
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 9; i++) expect((await login(app, 'wrong')).status).toBe(401);
      expect((await login(app, 'secret')).status).toBe(200);
    }
    // 30 failures in total, but never 10 in a row without a success: still not blocked.
    for (let i = 0; i < 20; i++) expect((await login(app, 'secret')).status).toBe(200);
  });

  it('keys the limit on X-Forwarded-For only when trustProxy is set', async () => {
    const { app } = makeServer({ password: 'secret', trustProxy: true });
    for (let i = 0; i < 10; i++) await login(app, 'wrong', { 'x-forwarded-for': '1.1.1.1' });
    expect((await login(app, 'secret', { 'x-forwarded-for': '1.1.1.1' })).status).toBe(429);
    expect((await login(app, 'secret', { 'x-forwarded-for': '2.2.2.2' })).status).toBe(200);
  });

  it('uses the rightmost X-Forwarded-For entry, so a spoofed left side cannot dodge the limit', async () => {
    const { app } = makeServer({ password: 'secret', trustProxy: true });
    // nginx appends the real peer (9.9.9.9) after whatever the attacker sent.
    for (let i = 0; i < 10; i++) {
      await login(app, 'wrong', { 'x-forwarded-for': `10.0.0.${i}, 9.9.9.9` });
    }
    expect((await login(app, 'secret', { 'x-forwarded-for': '10.0.0.200, 9.9.9.9' })).status).toBe(
      429,
    );
    expect((await login(app, 'secret', { 'x-forwarded-for': '10.0.0.1, 8.8.8.8' })).status).toBe(
      200,
    );
  });

  it('reads X-Forwarded-Proto from the right too', async () => {
    const { app } = makeServer({ password: 'secret', trustProxy: true });
    const forged = await login(app, 'secret', { 'x-forwarded-proto': 'https, http' });
    expect(setCookie(forged)).not.toMatch(/Secure/i);
    const real = await login(app, 'secret', { 'x-forwarded-proto': 'http, https' });
    expect(setCookie(real)).toMatch(/Secure/i);
  });
});
