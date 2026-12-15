import { hostname } from 'node:os';
import { describe, expect, it } from 'vitest';
import { configError, loadConfig } from './config';
import { hostAllowed, hostnameOf } from './origin';
import { json, makeServer, testConfig } from './testkit';

describe('password is required unless explicitly waived', () => {
  it('refuses a config with neither a password nor the opt-out', () => {
    expect(configError(loadConfig({}))).toMatch(/KAAM_INSECURE_NO_AUTH=1/);
    expect(configError(loadConfig({ KAAM_INSECURE_NO_AUTH: 'true' }))).not.toBeNull();
    expect(() => makeServer({ insecureNoAuth: false })).toThrow(/KAAM_PASSWORD is not set/);
  });

  it('accepts a password, or the opt-out', () => {
    expect(configError(loadConfig({ KAAM_PASSWORD: 'pw' }))).toBeNull();
    expect(configError(loadConfig({ KAAM_INSECURE_NO_AUTH: '1' }))).toBeNull();
    expect(configError(testConfig({ password: 'pw', insecureNoAuth: false }))).toBeNull();
  });

  it('parses KAAM_ALLOWED_HOSTS', () => {
    expect(loadConfig({ KAAM_ALLOWED_HOSTS: ' Kaam.LAN, nas.home. ,' }).allowedHosts).toEqual([
      'kaam.lan',
      'nas.home',
    ]);
  });
});

describe('hostAllowed', () => {
  const allowed = new Set(['kaam.lan']);
  it('accepts IP literals, localhost and listed names', () => {
    for (const h of [
      '192.168.1.20:8787',
      '10.0.0.5',
      '[::1]:8787',
      '[fe80::1]',
      'localhost:5173',
      'app.localhost',
      'KAAM.lan:8787',
      'kaam.lan.',
    ]) {
      expect(hostAllowed(h, allowed), h).toBe(true);
    }
  });
  it('refuses other names', () => {
    for (const h of ['evil.example', 'kaam.lan.evil.example:8787', '', 'localhost.evil.example']) {
      expect(hostAllowed(h, allowed), h).toBe(false);
    }
  });
  it('hostnameOf strips ports and brackets', () => {
    expect(hostnameOf('[::1]:80')).toBe('::1');
    expect(hostnameOf('Box.Local:8787')).toBe('box.local');
  });
});

describe('DNS rebinding guard (no-auth mode only)', () => {
  it('refuses an unknown Host with no password', async () => {
    const { app } = makeServer();
    const res = await app.request('http://evil.example/api/sync?cursor=0');
    expect(res.status).toBe(421);
    expect((await app.request('http://evil.example/')).status).toBe(421);
  });

  it('accepts IPs, localhost, this machine and KAAM_ALLOWED_HOSTS', async () => {
    const { app } = makeServer({ allowedHosts: ['kaam.lan'] });
    const base = hostname()
      .toLowerCase()
      .replace(/\.local$/, '');
    for (const h of ['192.168.1.20:8787', 'localhost:8787', 'kaam.lan', `${base}.local:8787`]) {
      expect((await app.request(`http://${h}/api/sync?cursor=0`)).status, h).toBe(200);
    }
  });

  it('behind a trusted proxy, X-Forwarded-Host cannot launder an unknown Host', async () => {
    const { app } = makeServer({ trustProxy: true, allowedHosts: ['kaam.lan'] });
    const spoof = await app.request('http://evil.example/api/sync?cursor=0', {
      headers: { 'x-forwarded-host': 'localhost' },
    });
    expect(spoof.status).toBe(421);
    // Both must pass; the rightmost forwarded entry is the proxy's.
    const bad = await app.request('http://127.0.0.1:8787/api/sync?cursor=0', {
      headers: { 'x-forwarded-host': 'localhost, evil.example' },
    });
    expect(bad.status).toBe(421);
    const ok = await app.request('http://127.0.0.1:8787/api/sync?cursor=0', {
      headers: { 'x-forwarded-host': 'evil.example, kaam.lan' },
    });
    expect(ok.status).toBe(200);
  });

  it('ignores X-Forwarded-Host without a trusted proxy', async () => {
    const { app } = makeServer();
    const res = await app.request('http://evil.example/api/sync?cursor=0', {
      headers: { 'x-forwarded-host': 'localhost' },
    });
    expect(res.status).toBe(421);
  });

  it('is skipped when a password is set, so any proxy domain works', async () => {
    const { app } = makeServer({ password: 'pw', insecureNoAuth: false });
    expect((await app.request('http://kaam.example.com/api/sync?cursor=0')).status).toBe(401);
    expect((await app.request('http://kaam.example.com/api/health')).status).toBe(200);
  });
});

describe('cross-site requests', () => {
  const ops = { ops: [] };

  it('refuses /api requests a browser marks cross-site or same-site', async () => {
    const { app } = makeServer();
    for (const site of ['cross-site', 'same-site']) {
      const res = await app.request(
        'http://localhost/api/sync',
        json(ops, { headers: { 'sec-fetch-site': site } }),
      );
      expect(res.status, site).toBe(403);
    }
    const read = await app.request('http://localhost/api/sync?cursor=0', {
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    expect(read.status).toBe(403);
  });

  it('refuses a mismatched or null Origin when Sec-Fetch-Site is absent', async () => {
    const { app } = makeServer();
    for (const origin of ['http://evil.example', 'http://localhost:9999', 'null', 'not a url']) {
      const res = await app.request(
        'http://localhost:8787/api/sync',
        json(ops, { headers: { origin } }),
      );
      expect(res.status, origin).toBe(403);
    }
  });

  it('refuses cross-site login too, with a password set', async () => {
    const { app } = makeServer({ password: 'pw', insecureNoAuth: false });
    const res = await app.request(
      'http://kaam.example.com/api/auth/login',
      json({ password: 'pw' }, { headers: { origin: 'https://evil.example' } }),
    );
    expect(res.status).toBe(403);
  });

  it('allows same-origin browsers and header-less clients', async () => {
    const { app } = makeServer();
    const cases: Record<string, string>[] = [
      { 'sec-fetch-site': 'same-origin', origin: 'http://localhost:8787' },
      { 'sec-fetch-site': 'none' },
      { origin: 'http://localhost:8787' },
      {},
    ];
    for (const headers of cases) {
      const res = await app.request('http://localhost:8787/api/sync', json(ops, { headers }));
      expect(res.status, JSON.stringify(headers)).toBe(200);
    }
  });

  it('compares Origin with X-Forwarded-Host only behind a trusted proxy', async () => {
    const headers = { origin: 'https://kaam.example.com', 'x-forwarded-host': 'kaam.example.com' };
    const trusted = makeServer({ trustProxy: true, allowedHosts: ['kaam.example.com'] });
    const ok = await trusted.app.request('http://127.0.0.1:8787/api/sync', json(ops, { headers }));
    expect(ok.status).toBe(200);
    const untrusted = makeServer();
    const no = await untrusted.app.request(
      'http://127.0.0.1:8787/api/sync',
      json(ops, { headers }),
    );
    expect(no.status).toBe(403);
  });

  it('leaves feeds and static GETs alone (calendar apps and links from elsewhere)', async () => {
    const { app } = makeServer();
    const res = await app.request('http://localhost/api/health', {
      headers: { 'sec-fetch-site': 'same-origin' },
    });
    expect(res.status).toBe(200);
    const feed = await app.request('http://localhost/feeds/tasks.ics?token=wrong', {
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    expect(feed.status).not.toBe(403);
  });
});
