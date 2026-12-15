import { describe, expect, it } from 'vitest';
import { configError, loadConfig } from './config';
import { json, makeServer, TEST_PASSWORD, testConfig } from './testkit';

describe('configuration', () => {
  it('defaults to closed sign-ups, no seed and no CORS origins', () => {
    const c = loadConfig({});
    expect(c.signups).toBe('closed');
    expect(c.seed).toBe(false);
    expect(c.corsOrigins).toEqual([]);
    expect(c.adminUsername).toBeNull();
    expect(configError(c)).toBeNull(); // no admin env is fine: the CLI creates the first account
  });

  it('parses the new settings', () => {
    const c = loadConfig({
      KAAM_SIGNUPS: 'open',
      KAAM_SEED: '1',
      KAAM_CORS_ORIGINS: ' https://App.example.com/, http://localhost:5173 ',
      KAAM_ADMIN_USERNAME: 'Root',
      KAAM_ADMIN_PASSWORD: 'a long enough password',
      KAAM_DB: '/srv/kaam/kaam.db',
    });
    expect(c.signups).toBe('open');
    expect(c.seed).toBe(true);
    expect(c.corsOrigins).toEqual(['https://app.example.com', 'http://localhost:5173']);
    expect(c.adminUsername).toBe('root');
    expect(c.usersDir).toBe('/srv/kaam/users');
    expect(configError(c)).toBeNull();
    expect(loadConfig({ KAAM_CORS_ORIGINS: 'https://a.example, *' }).corsOrigins).toBe('*');
    expect(loadConfig({ KAAM_SIGNUPS: 'whatever' }).signups).toBe('closed');
  });

  it('needs both admin variables or neither, and they must satisfy the rules', () => {
    expect(configError(loadConfig({ KAAM_ADMIN_USERNAME: 'root' }))).toMatch(/both/);
    expect(configError(loadConfig({ KAAM_ADMIN_PASSWORD: 'a long enough password' }))).toMatch(
      /both/,
    );
    expect(
      configError(loadConfig({ KAAM_ADMIN_USERNAME: 'root', KAAM_ADMIN_PASSWORD: 'short' })),
    ).toMatch(/12 or more/);
    expect(
      configError(
        loadConfig({ KAAM_ADMIN_USERNAME: '-bad', KAAM_ADMIN_PASSWORD: 'a long enough password' }),
      ),
    ).toMatch(/Username/);
  });

  it('treats KAAM_PASSWORD as a deprecated alias with a warning', () => {
    const c = loadConfig({ KAAM_PASSWORD: 'a long enough password' });
    expect(c.adminPassword).toBe('a long enough password');
    expect(c.adminUsername).toBe('admin');
    expect(c.warnings.join()).toMatch(/KAAM_PASSWORD is deprecated/);
    const named = loadConfig({ KAAM_PASSWORD: 'x'.repeat(12), KAAM_ADMIN_USERNAME: 'boss' });
    expect(named.adminUsername).toBe('boss');
    const explicit = loadConfig({
      KAAM_PASSWORD: 'old old old old',
      KAAM_ADMIN_USERNAME: 'boss',
      KAAM_ADMIN_PASSWORD: 'new new new new',
    });
    expect(explicit.adminPassword).toBe('new new new new');
  });

  it('warns that the removed no-auth settings are ignored', () => {
    const c = loadConfig({ KAAM_INSECURE_NO_AUTH: '1', KAAM_ALLOWED_HOSTS: 'a.lan' });
    expect(c.warnings.join()).toMatch(/KAAM_INSECURE_NO_AUTH is no longer used/);
    expect(c.warnings.join()).toMatch(/KAAM_ALLOWED_HOSTS is no longer used/);
    expect(() => makeServer({ adminUsername: 'x' })).toThrow(/both/);
    expect(configError(testConfig())).toBeNull();
  });
});

describe('cross-site requests', () => {
  const ops = { ops: [] };
  const cookieOf = async (s: ReturnType<typeof makeServer>) => {
    const res = await s.raw.request(
      '/api/auth/login',
      json({ username: 'tester', password: TEST_PASSWORD }),
    );
    return (res.headers.get('set-cookie') ?? '').split(';')[0] as string;
  };

  it('refuses a cross-site or same-site request that carries the session cookie', async () => {
    const s = makeServer();
    const cookie = await cookieOf(s);
    for (const site of ['cross-site', 'same-site']) {
      const res = await s.raw.request(
        'http://localhost/api/sync',
        json(ops, { headers: { 'sec-fetch-site': site, cookie } }),
      );
      expect(res.status, site).toBe(403);
    }
    const read = await s.raw.request('http://localhost/api/sync?cursor=0', {
      headers: { 'sec-fetch-site': 'cross-site', cookie },
    });
    expect(read.status).toBe(403);
  });

  it('refuses a mismatched or null Origin on a cookie request when Sec-Fetch-Site is absent', async () => {
    const s = makeServer();
    const cookie = await cookieOf(s);
    for (const origin of ['http://evil.example', 'http://localhost:9999', 'null', 'not a url']) {
      const res = await s.raw.request(
        'http://localhost:8787/api/sync',
        json(ops, { headers: { origin, cookie } }),
      );
      expect(res.status, origin).toBe(403);
    }
  });

  it('refuses a cross-site cookie request even with a junk Authorization header trick', async () => {
    // A bearer header means the cookie is ignored entirely, so this is a plain 401, not a pass.
    const s = makeServer();
    const cookie = await cookieOf(s);
    const res = await s.raw.request(
      'http://localhost/api/sync',
      json(ops, {
        headers: { 'sec-fetch-site': 'cross-site', cookie, authorization: 'Bearer nope' },
      }),
    );
    expect(res.status).toBe(401);
  });

  it('lets a cross-origin client use a bearer token, and sign in, with no cookie', async () => {
    const s = makeServer();
    const headers = { 'sec-fetch-site': 'cross-site', origin: 'https://app.example' };
    const ok = await s.raw.request(
      'http://localhost/api/sync',
      json(ops, { headers: { ...headers, authorization: `Bearer ${s.token}` } }),
    );
    expect(ok.status).toBe(200);
    const login = await s.raw.request(
      'http://localhost/api/auth/login',
      json({ username: 'tester', password: TEST_PASSWORD }, { headers }),
    );
    expect(login.status).toBe(200);
  });

  it('allows same-origin browsers and header-less clients', async () => {
    const s = makeServer();
    const cookie = await cookieOf(s);
    const cases: Record<string, string>[] = [
      { 'sec-fetch-site': 'same-origin', origin: 'http://localhost:8787' },
      { 'sec-fetch-site': 'none' },
      { origin: 'http://localhost:8787' },
      {},
    ];
    for (const headers of cases) {
      const res = await s.raw.request(
        'http://localhost:8787/api/sync',
        json(ops, { headers: { ...headers, cookie } }),
      );
      expect(res.status, JSON.stringify(headers)).toBe(200);
    }
  });

  it('compares Origin with X-Forwarded-Host only behind a trusted proxy', async () => {
    const headers = { origin: 'https://kaam.example.com', 'x-forwarded-host': 'kaam.example.com' };
    const trusted = makeServer({ trustProxy: true });
    const cookie = await cookieOf(trusted);
    const ok = await trusted.raw.request(
      'http://127.0.0.1:8787/api/sync',
      json(ops, { headers: { ...headers, cookie } }),
    );
    expect(ok.status).toBe(200);
    const untrusted = makeServer();
    const no = await untrusted.raw.request(
      'http://127.0.0.1:8787/api/sync',
      json(ops, { headers: { ...headers, cookie: await cookieOf(untrusted) } }),
    );
    expect(no.status).toBe(403);
  });

  it('leaves feeds, health and static GETs alone', async () => {
    const { raw } = makeServer();
    const res = await raw.request('http://localhost/api/health', {
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    expect(res.status).toBe(200);
    const feed = await raw.request('http://localhost/feeds/tasks.ics?token=wrong', {
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    expect(feed.status).not.toBe(403);
  });
});
