// The client account layer against the REAL server (in-process Hono app) on fake-indexeddb.
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ServerInfo } from '@kaam/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeServer, TEST_PASSWORD, type TestServer } from '../../../../server/src/testkit';
import {
  AuthError,
  accountReady,
  changePassword,
  compareVersions,
  defaultServerUrl,
  deleteAccount,
  listSessions,
  logIn,
  logOut,
  markSessionInvalid,
  markSessionValid,
  normalizeServerUrl,
  probeServer,
  recentServers,
  resetAccountStateForTests,
  revokeOtherSessions,
  revokeSession,
  signUp,
  unsyncedChanges,
  updateDisplayName,
  useAccount,
} from '../account';
import { createTask } from '../actions';
import { createApi } from '../api';
import { useOptionalData, useData } from '../context';
import { DataProvider } from '../DataProvider';
import { useSyncStatus } from '../hooks';
import { setEngine, setStore } from '../instance';
import { LEGACY_DB } from '../legacy';
import { accountDbName, readRegistry, REGISTRY_CHANNEL, writeRegistry } from '../registry';
import { describeStatus } from '../statusLabel';
import { DataStore } from '../store';
import { SyncEngine } from '../sync';
import { fakeEnv } from '../testkit';

const HOME = 'http://kaam.test';
const OTHER = 'http://other.test';
// jsdom's own origin: "the server that served this app".
const SELF = 'http://localhost:3000';

type Servers = Record<string, TestServer | 'html' | 'down'>;
let servers: Servers = {};

/** Routes fetch by origin to in-process servers; anything unknown is unreachable. */
function route(map: Servers): void {
  servers = map;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    const target = servers[url.origin];
    if (!target || target === 'down') throw new TypeError('Failed to fetch');
    if (target === 'html') return new Response('<html>hello</html>', { status: 200 });
    // Like a browser: a cross-origin response without a matching Access-Control-Allow-Origin is a
    // network error to the page.
    const cross = url.origin !== location.origin;
    const headers = new Headers(init?.headers);
    if (cross) headers.set('origin', location.origin);
    const res = await target.raw.request(url.pathname + url.search, { ...init, headers });
    const allow = res.headers.get('access-control-allow-origin');
    if (cross && allow !== location.origin && allow !== '*') throw new TypeError('Failed to fetch');
    return res;
  });
}

async function wipeIndexedDb(): Promise<void> {
  for (const d of await indexedDB.databases()) {
    if (d.name) {
      await new Promise<void>((res) => {
        const r = indexedDB.deleteDatabase(d.name as string);
        r.onsuccess = r.onerror = () => res();
      });
    }
  }
}

async function dbNames(): Promise<string[]> {
  return (await indexedDB.databases()).map((d) => d.name ?? '');
}

/** A second login straight against the server (another device), returning its token. */
async function rawLogin(s: TestServer, label: string): Promise<string> {
  const res = await s.raw.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'tester', password: TEST_PASSWORD, label }),
  });
  return ((await res.json()) as { token: string }).token;
}

const server = () => makeServer({ signups: 'open', corsOrigins: [SELF] }, () => new Date());
const creds = (serverUrl: string, over = {}) => ({
  serverUrl,
  username: 'tester',
  password: TEST_PASSWORD,
  remember: true,
  ...over,
});

beforeEach(async () => {
  resetAccountStateForTests();
  setStore(null);
  setEngine(null);
  await wipeIndexedDb();
  localStorage.clear();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetAccountStateForTests();
  setStore(null);
  setEngine(null);
});

describe('server addresses', () => {
  it('normalises what people type', () => {
    expect(normalizeServerUrl('kaam.example.com')).toBe('https://kaam.example.com');
    expect(normalizeServerUrl('  KAAM.Example.COM/some/path?x=1#h  ')).toBe(
      'https://kaam.example.com',
    );
    expect(normalizeServerUrl('http://192.168.1.5:8787/')).toBe('http://192.168.1.5:8787');
    expect(normalizeServerUrl('https://kaam.example.com:443')).toBe('https://kaam.example.com');
    expect(normalizeServerUrl('localhost:8787')).toBe('https://localhost:8787');
    expect(normalizeServerUrl('HTTP://Host.Lan')).toBe('http://host.lan');
    expect(normalizeServerUrl('http://[::1]:8787')).toBe('http://[::1]:8787');
    expect(normalizeServerUrl('http://10.0.0.5:8787')).toBe('http://10.0.0.5:8787');
    expect(normalizeServerUrl('bücher.example')).toBe('https://xn--bcher-kva.example');
    for (const bad of [
      '',
      '   ',
      'ftp://x.example',
      'http://',
      'not a url',
      'javascript:alert(1)',
      'not%20a%20url',
      'my_host.example',
      'exa mple.com',
      'http://a b.example',
    ]) {
      expect(normalizeServerUrl(bad), bad).toBeNull();
    }
  });

  it('defaults to the origin that served the app', () => {
    expect(defaultServerUrl()).toBe(location.origin);
  });

  it('compares versions numerically', () => {
    expect(compareVersions('0.10.0', '0.9.0')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('0.1.0', '0.2.0')).toBeLessThan(0);
    expect(compareVersions('garbage', '1.0.0')).toBe(0);
  });
});

describe('probeServer', () => {
  it('returns the server info of a Kaam server', async () => {
    route({ [HOME]: server() });
    const p = await probeServer('kaam.test');
    // https is assumed, and nothing answers there: unreachable
    expect(p).toMatchObject({ ok: false, reason: 'unreachable', serverUrl: 'https://kaam.test' });
    const ok = await probeServer(`${HOME}/some/page`);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.serverUrl).toBe(HOME);
      expect(ok.info).toMatchObject({ name: 'test-server', signups: 'open' });
    }
  });

  it('reports each failure with its reason', async () => {
    route({
      [HOME]: server(),
      'http://html.test': 'html',
      'http://down.test': 'down',
    });
    expect(await probeServer('   ')).toMatchObject({
      ok: false,
      serverUrl: null,
      reason: 'invalid-url',
    });
    expect(await probeServer('ftp://x.test')).toMatchObject({ reason: 'invalid-url' });
    expect(await probeServer('http://down.test')).toMatchObject({ reason: 'unreachable' });
    expect(await probeServer('http://html.test')).toMatchObject({ reason: 'not-kaam' });
    // A 404 from some other web server.
    expect(await probeServer('http://nothing.test')).toMatchObject({ reason: 'unreachable' });
  });

  it('says not-kaam for JSON of the wrong shape and for error statuses', async () => {
    vi.stubGlobal('fetch', async (u: string) =>
      u.startsWith('http://shape')
        ? new Response(JSON.stringify({ name: 'x' }), { status: 200 })
        : new Response('nope', { status: 404 }),
    );
    expect(await probeServer('http://shape.test')).toMatchObject({ reason: 'not-kaam' });
    expect(await probeServer('http://missing.test')).toMatchObject({ reason: 'not-kaam' });
  });

  it('detects an incompatible server (too new for this client, or too old)', async () => {
    const info = (over: Partial<ServerInfo>): ServerInfo => ({
      name: 'S',
      version: '0.1.0',
      signups: 'open',
      minClientVersion: '0.1.0',
      setupRequired: false,
      ...over,
    });
    const answer = (i: ServerInfo) =>
      vi.stubGlobal('fetch', async () => new Response(JSON.stringify(i), { status: 200 }));
    answer(info({ minClientVersion: '9.0.0' }));
    expect(await probeServer('http://s.test')).toMatchObject({ reason: 'incompatible' });
    answer(info({ version: '0.0.1' }));
    expect(await probeServer('http://s.test')).toMatchObject({ reason: 'incompatible' });
    answer(info({}));
    expect(await probeServer('http://s.test')).toMatchObject({ ok: true });
  });

  it('refuses an http server from an https page before fetching, except loopback', async () => {
    const fetchSpy = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('location', {
      ...window.location,
      protocol: 'https:',
      origin: 'https://app.test',
    });
    const p = await probeServer('http://192.168.1.5:8787');
    expect(p).toMatchObject({
      ok: false,
      reason: 'mixed-content',
      serverUrl: 'http://192.168.1.5:8787',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    await probeServer('http://localhost:8787');
    await probeServer('http://127.0.0.1:8787');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('times out an unresponsive server as unreachable', async () => {
    vi.stubGlobal('fetch', (_u: string, init: RequestInit) => {
      return new Promise((_res, rej) => {
        const abort = () => rej(new DOMException('timeout', 'TimeoutError'));
        if (init.signal?.aborted) abort();
        else init.signal?.addEventListener('abort', abort);
      });
    });
    const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      expect(ms).toBe(6000);
      return AbortSignal.abort(new DOMException('timeout', 'TimeoutError'));
    });
    expect(await probeServer('http://slow.test')).toMatchObject({ reason: 'unreachable' });
    expect(spy).toHaveBeenCalled();
  });
});

describe('probeServer and CORS', () => {
  it('flags a Kaam server that does not allow this app origin', async () => {
    const allowed = server();
    const refused = makeServer(
      { signups: 'open', corsOrigins: ['https://elsewhere.example'] },
      () => new Date(),
    );
    route({ [HOME]: allowed, [OTHER]: refused });
    expect(await probeServer(HOME)).toMatchObject({ ok: true });
    const p = await probeServer(OTHER);
    expect(p).toMatchObject({ ok: false, reason: 'origin-not-allowed', serverUrl: OTHER });
    if (!p.ok) {
      expect(p.message).toContain(`doesn't allow sign-ins from ${location.origin}`);
      expect(p.message).toContain('KAAM_CORS_ORIGINS');
    }
  });

  it('does not run the origin check for the server that served the app', async () => {
    const own = makeServer({ signups: 'open' }, () => new Date()); // no CORS list needed same-origin
    route({ [SELF]: own });
    expect(await probeServer(SELF)).toMatchObject({ ok: true });
  });
});

describe('signUp and logIn', () => {
  it('logs in, stores the account in the registry and remembers the server', async () => {
    const s = server();
    route({ [HOME]: s });
    const account = await logIn(creds(`${HOME}/`));
    expect(account).toMatchObject({ serverUrl: HOME, serverName: 'test-server' });
    expect(account.user.username).toBe('tester');
    const stored = await readRegistry();
    expect(stored).toMatchObject({ v: 1, serverUrl: HOME, dbName: accountDbName(HOME, s.user.id) });
    expect(stored?.expiresAt).toBeGreaterThan(Date.now());
    expect(recentServers()).toEqual([HOME]);
    // The token is a real, working bearer token.
    expect(
      (
        await s.raw.request('/api/auth/me', {
          headers: { authorization: `Bearer ${stored?.token}` },
        })
      ).status,
    ).toBe(200);
  });

  it('sends a device label, JSON and no credentials', async () => {
    const s = server();
    const seen: { init?: RequestInit; url: string }[] = [];
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      seen.push({ url: input, ...(init ? { init } : {}) });
      return s.raw.request(new URL(input).pathname, init);
    });
    await logIn(creds(HOME));
    const call = seen.find((c) => c.url.endsWith('/api/auth/login'));
    expect(call?.init?.credentials).toBe('omit');
    expect(new Headers(call?.init?.headers).get('content-type')).toBe('application/json');
    const body = JSON.parse(call?.init?.body as string) as { label: string; remember: boolean };
    expect(body.label.length).toBeGreaterThan(0);
    expect(body.label.length).toBeLessThanOrEqual(60);
    expect(body.remember).toBe(true);
    const sessions = await listSessions();
    expect(sessions.some((x) => x.current && x.label === body.label)).toBe(true);
  });

  it('signs up a new account and leaves it signed in', async () => {
    const s = server();
    route({ [HOME]: s });
    const account = await signUp({
      serverUrl: HOME,
      username: 'Newbie',
      password: 'a long enough password',
      remember: false,
      name: ' New Bie ',
    });
    expect(account.user).toMatchObject({ username: 'newbie', name: 'New Bie', admin: false });
    expect((await readRegistry())?.user.id).toBe(account.user.id);
    expect(s.accounts.userCount()).toBe(2);
  });

  it('maps server errors to AuthError with the right field', async () => {
    // A fresh server per call keeps the sign-up and login rate limits out of the way.
    const taken = () => {
      const s = server();
      s.addUser('taken');
      route({ [HOME]: s });
    };
    const fail = async (p: Promise<unknown>) => {
      const e = await p.then(
        () => null,
        (x: unknown) => x,
      );
      expect(e).toBeInstanceOf(AuthError);
      return e as AuthError;
    };
    const up = (over: object) => {
      taken();
      return fail(
        signUp({
          serverUrl: HOME,
          username: 'fresh',
          password: 'a long enough password',
          remember: false,
          ...over,
        }),
      );
    };

    expect(await up({ username: 'taken' })).toMatchObject({ status: 409, field: 'username' });
    expect(await up({ username: '-bad' })).toMatchObject({ status: 422, field: 'username' });
    expect(await up({ username: 'ab' })).toMatchObject({ status: 422, field: 'username' });
    expect(await up({ password: 'short' })).toMatchObject({ status: 422, field: 'password' });
    expect(await up({ password: 'fresh' })).toMatchObject({ status: 422, field: 'password' });
    expect(await up({ name: 'x'.repeat(100) })).toMatchObject({ status: 422, field: 'name' });
    taken();
    expect(await fail(logIn(creds(HOME, { password: 'wrong wrong wrong' })))).toMatchObject({
      status: 401,
      field: null,
    });
    expect(await fail(logIn(creds('http://down.test')))).toMatchObject({ status: 0, field: null });
    expect(await fail(logIn(creds('  ')))).toMatchObject({ status: 400 });

    route({ [HOME]: makeServer({ signups: 'closed', corsOrigins: [SELF] }, () => new Date()) });
    expect(
      await fail(
        signUp({
          serverUrl: HOME,
          username: 'fresh',
          password: 'a long enough password',
          remember: false,
        }),
      ),
    ).toMatchObject({ status: 403, field: null });
    expect(await readRegistry()).toBeNull(); // nothing was stored by any failure
  });

  it('reports Retry-After as retryAfter on 429', async () => {
    const s = server();
    route({ [HOME]: s });
    let last: AuthError | null = null;
    for (let i = 0; i < 6; i++) {
      last = (await signUp({
        serverUrl: HOME,
        username: '-bad',
        password: 'a long enough password',
        remember: false,
      }).catch((e: unknown) => e)) as AuthError;
    }
    expect(last).toMatchObject({ status: 429, retryAfter: 3600 });
  });

  it('turns 503 (busy) into retryAfter too', async () => {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(JSON.stringify({ error: 'busy' }), {
          status: 503,
          headers: { 'Retry-After': '7' },
        }),
    );
    const e = (await logIn(creds(HOME)).catch((x: unknown) => x)) as AuthError;
    expect(e).toMatchObject({ status: 503, retryAfter: 7 });
  });

  it('keeps at most 5 recent servers, most recent first', async () => {
    const map: Servers = {};
    for (let i = 0; i < 7; i++) map[`http://s${i}.test`] = server();
    route(map);
    for (let i = 0; i < 7; i++) {
      await logIn(creds(`http://s${i}.test`));
      await logOut({ discardUnsynced: true });
    }
    expect(recentServers()).toEqual([6, 5, 4, 3, 2].map((i) => `http://s${i}.test`));
  });

  it('survives a reload: the registry brings the account back, "loading" first', async () => {
    const s = server();
    route({ [HOME]: s });
    await logIn(creds(HOME));
    resetAccountStateForTests(); // a fresh page load: memory is gone, IndexedDB stays
    const { result } = renderHook(() => useAccount());
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    expect(result.current).toMatchObject({
      status: 'signed-in',
      sessionValid: true,
      account: { serverUrl: HOME, user: { username: 'tester' } },
    });
  });

  it('is signed-out when the registry is empty', async () => {
    const { result } = renderHook(() => useAccount());
    await waitFor(() => expect(result.current.status).toBe('signed-out'));
  });

  it('a stale stored expiresAt does not end the session: only a 401 does, and a sync confirms it', async () => {
    const s = server();
    route({ [HOME]: s });
    const a = await logIn(creds(HOME));
    const stored = (await readRegistry())!;
    await writeRegistry({ ...stored, expiresAt: Date.now() - 1000 });
    resetAccountStateForTests();
    await accountReady();
    expect((await accountReady()) as unknown).toMatchObject({
      status: 'signed-in',
      sessionValid: true,
    });
    const store = await DataStore.open({
      dbName: accountDbName(HOME, a.user.id),
      channel: null,
      strictValidation: true,
    });
    setStore(store);
    markSessionInvalid();
    const engine = new SyncEngine(store, createApi({ baseUrl: HOME }), fakeEnv(), {
      userId: a.user.id,
      onAuthorized: markSessionValid,
    });
    await engine.syncNow();
    expect(await accountReady()).toMatchObject({ sessionValid: true });
    store.close();
  });
});

describe('one account per browser', () => {
  it('re-login as the same user keeps the outbox and replaces the token', async () => {
    const s = server();
    route({ [HOME]: s });
    const a = await logIn(creds(HOME));
    const db = accountDbName(HOME, a.user.id);
    const store = await DataStore.open({ dbName: db, channel: null, strictValidation: true });
    setStore(store);
    await createTask({ title: 'written while signed out' });
    markSessionInvalid();
    expect(await accountReady()).toMatchObject({ status: 'signed-in', sessionValid: false });
    const oldToken = (await readRegistry())!.token;

    await logIn(creds(HOME));
    const stored = (await readRegistry())!;
    expect(stored.token).not.toBe(oldToken);
    expect(stored.dbName).toBe(db);
    expect(await accountReady()).toMatchObject({ status: 'signed-in', sessionValid: true });
    expect(store.pendingCount).toBe(1);
    expect(await dbNames()).toContain(db);
    expect(await unsyncedChanges()).toBe(1);
    store.close();
  });

  it('refuses another user or another server with 409 and touches nothing', async () => {
    const s = server();
    s.addUser('other');
    const s2 = server();
    route({ [HOME]: s, [OTHER]: s2 });
    const a = await logIn(creds(HOME));
    const db = accountDbName(HOME, a.user.id);
    const store = await DataStore.open({ dbName: db, channel: null, strictValidation: true });
    setStore(store);
    await createTask({ title: 'mine' });
    markSessionInvalid();
    const before = await readRegistry();
    const sessionsBefore = (
      s.authDb.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }
    ).n;

    const e1 = (await logIn(creds(HOME, { username: 'other' })).catch(
      (x: unknown) => x,
    )) as AuthError;
    expect(e1).toMatchObject({ status: 409, field: null });
    expect(e1.message).toMatch(/Log out of tester/);
    const e2 = (await logIn(creds(OTHER)).catch((x: unknown) => x)) as AuthError;
    expect(e2).toMatchObject({ status: 409 });
    const e3 = (await signUp({
      ...creds(HOME),
      username: 'brandnew',
      password: 'a long enough password',
    }).catch((x: unknown) => x)) as AuthError;
    expect(e3).toMatchObject({ status: 409 });

    expect(await readRegistry()).toEqual(before);
    expect(await dbNames()).toContain(db);
    expect(store.pendingCount).toBe(1);
    // No request reached either server: no new session, no new account.
    expect((s.authDb.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n).toBe(
      sessionsBefore,
    );
    expect(s2.accounts.userCount()).toBe(1);
    store.close();
  });

  it('keeps two accounts data apart: names differ per server and user, and data never mixes', async () => {
    const s = server();
    const bob = s.addUser('bob', { password: 'bob bob bob bob bob' });
    route({ [HOME]: s });
    const a = await logIn(creds(HOME));
    expect(accountDbName(HOME, a.user.id)).toMatch(/^kaam:[0-9a-f]{16}:[0-9A-Za-z]+$/);
    expect(accountDbName(HOME, a.user.id)).not.toBe(accountDbName(OTHER, a.user.id));
    expect(accountDbName(HOME, a.user.id)).not.toBe(accountDbName(HOME, bob.user.id));

    const storeA = await DataStore.open({
      dbName: accountDbName(HOME, a.user.id),
      channel: null,
      strictValidation: true,
    });
    setStore(storeA);
    await createTask({ title: 'only in tester' });
    expect(storeA.pendingCount).toBe(1);
    storeA.close();
    setStore(null);

    await logOut({ discardUnsynced: true });
    await logIn(creds(HOME, { username: 'bob', password: 'bob bob bob bob bob' }));
    const storeB = await DataStore.open({
      dbName: accountDbName(HOME, bob.user.id),
      channel: null,
      strictValidation: true,
    });
    expect(storeB.pendingCount).toBe(0);
    expect(storeB.getDataset().tasks.map((t) => t.title)).not.toContain('only in tester');
    storeB.close();
  });
});

describe('logOut', () => {
  it('deletes the database, token and registry entry and revokes the session on the server', async () => {
    const s = server();
    route({ [HOME]: s });
    const a = await logIn(creds(HOME));
    const db = accountDbName(HOME, a.user.id);
    const token = (await readRegistry())!.token;
    const store = await DataStore.open({ dbName: db, channel: null, strictValidation: true });
    setStore(store);
    expect(await dbNames()).toContain(db);

    await logOut({ discardUnsynced: false }); // nothing is unsynced
    expect(await dbNames()).not.toContain(db);
    expect(await readRegistry()).toBeNull();
    expect(await accountReady()).toEqual({ status: 'signed-out' });
    expect(
      (await s.raw.request('/api/auth/me', { headers: { authorization: `Bearer ${token}` } }))
        .status,
    ).toBe(401);
  });

  it('refuses with 409 while changes are unsynced, and discards them on request', async () => {
    const s = server();
    route({ [HOME]: s });
    const a = await logIn(creds(HOME));
    const db = accountDbName(HOME, a.user.id);
    const store = await DataStore.open({ dbName: db, channel: null, strictValidation: true });
    setStore(store);
    await createTask({ title: 'not yet synced' });
    // Offline: the one sync attempt cannot succeed.
    const down = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', down);
    expect(await unsyncedChanges()).toBe(1);
    const e = (await logOut({ discardUnsynced: false }).catch((x: unknown) => x)) as AuthError;
    expect(e).toMatchObject({ status: 409 });
    expect(e.message).toMatch(/1 change has not synced/);
    expect(await dbNames()).toContain(db); // untouched
    expect(await readRegistry()).not.toBeNull();

    await logOut({ discardUnsynced: true });
    expect(await dbNames()).not.toContain(db);
    expect(await readRegistry()).toBeNull();
  });

  it('syncs first: changes that go through do not block the logout', async () => {
    const s = server();
    route({ [HOME]: s });
    const a = await logIn(creds(HOME));
    const db = accountDbName(HOME, a.user.id);
    const store = await DataStore.open({ dbName: db, channel: null, strictValidation: true });
    setStore(store);
    const engine = new SyncEngine(store, createApi({ baseUrl: HOME }), fakeEnv(), {
      userId: a.user.id,
    });
    setEngine(engine);
    await createTask({ title: 'pushed on the way out' });
    await logOut({ discardUnsynced: false });
    expect(await dbNames()).not.toContain(db);
    const tasks = (await s.app.request('/api/tasks')).json() as Promise<{ title: string }[]>;
    expect((await tasks).map((t) => t.title)).toContain('pushed on the way out');
  });

  it('tells other tabs (broadcast) and they flip to signed-out', async () => {
    const s = server();
    route({ [HOME]: s });
    await logIn(creds(HOME));
    const heard: unknown[] = [];
    const other = new BroadcastChannel(REGISTRY_CHANNEL);
    other.onmessage = (e) => heard.push(e.data);
    await logOut({ discardUnsynced: true });
    await waitFor(() => expect(heard).toContainEqual({ type: 'changed' }));
    other.close();
  });

  it('follows another tab: a registry change announced on the channel updates useAccount', async () => {
    const s = server();
    route({ [HOME]: s });
    const a = await logIn(creds(HOME));
    const { result } = renderHook(() => useAccount());
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    const stored = (await readRegistry())!;
    const tab = new BroadcastChannel(REGISTRY_CHANNEL);

    await writeRegistry(null); // "another tab logged out"
    tab.postMessage({ type: 'changed' });
    await waitFor(() => expect(result.current.status).toBe('signed-out'));

    await writeRegistry({ ...stored, token: 'n'.repeat(43) }); // "another tab logged in"
    tab.postMessage({ type: 'changed' });
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    expect(result.current).toMatchObject({
      account: { user: { id: a.user.id } },
      sessionValid: true,
    });
    tab.close();
  });
});

describe('logOut result and sign-in races', () => {
  it('reports whether the token was revoked on the server', async () => {
    const s = server();
    route({ [HOME]: s });
    await logIn(creds(HOME));
    expect(await logOut({ discardUnsynced: true })).toEqual({ revoked: true });
    await logIn(creds(HOME));
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await logOut({ discardUnsynced: true })).toEqual({ revoked: false });
    expect(await readRegistry()).toBeNull();
  });

  it('a sign-in that another tab completed meanwhile is seen, not overwritten', async () => {
    const s = server();
    s.addUser('other', { password: 'other other other' });
    route({ [HOME]: s });
    await accountReady(); // this tab believes nobody is signed in
    // "Another tab" signs in as tester: registry written, no message to this tab.
    const other = await rawLogin(s, 'Tab 2');
    await writeRegistry({
      v: 1,
      serverUrl: HOME,
      serverName: 'test-server',
      user: s.user as never,
      token: other,
      expiresAt: Date.now() + 1e6,
      dbName: accountDbName(HOME, s.user.id),
    });
    const e = (await logIn(creds(HOME, { username: 'other', password: 'other other other' })).catch(
      (x: unknown) => x,
    )) as AuthError;
    expect(e).toMatchObject({ status: 409 });
    expect((await readRegistry())?.token).toBe(other);
    expect(await accountReady()).toMatchObject({ status: 'signed-in' });
  });

  it('serialises two simultaneous sign-ins in one tab', async () => {
    const s = server();
    s.addUser('other', { password: 'other other other' });
    route({ [HOME]: s });
    const results = await Promise.allSettled([
      logIn(creds(HOME)),
      logIn(creds(HOME, { username: 'other', password: 'other other other' })),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const names = (await dbNames()).filter((n) => n.startsWith('kaam:'));
    expect(names.length).toBeLessThanOrEqual(1);
  });
});

describe('401 and account mismatch', () => {
  it('a 401 from an account call flips sessionValid to false and keeps the outbox', async () => {
    const s = server();
    route({ [HOME]: s });
    const a = await logIn(creds(HOME));
    const store = await DataStore.open({
      dbName: accountDbName(HOME, a.user.id),
      channel: null,
      strictValidation: true,
    });
    setStore(store);
    await createTask({ title: 'kept' });
    s.authDb.prepare("UPDATE sessions SET revoked = 1 WHERE label != 'test'").run();
    const { result } = renderHook(() => useAccount());
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    const e = (await listSessions().catch((x: unknown) => x)) as AuthError;
    expect(e).toMatchObject({ status: 401 });
    await waitFor(() =>
      expect(result.current).toMatchObject({ status: 'signed-in', sessionValid: false }),
    );
    expect(store.pendingCount).toBe(1);
    expect(await dbNames()).toContain(accountDbName(HOME, a.user.id));
    store.close();
  });

  it('a 401 from sync marks the store signed out and flips the account', async () => {
    const s = server();
    route({ [HOME]: s });
    const a = await logIn(creds(HOME));
    const store = await DataStore.open({
      dbName: accountDbName(HOME, a.user.id),
      channel: null,
      strictValidation: true,
    });
    setStore(store);
    const engine = new SyncEngine(store, createApi({ baseUrl: HOME }), fakeEnv(), {
      userId: a.user.id,
      onUnauthorized: markSessionInvalid,
    });
    await createTask({ title: 'queued' });
    s.authDb.prepare("UPDATE sessions SET revoked = 1 WHERE label != 'test'").run();
    await engine.syncNow();
    expect(store.getStatus()).toMatchObject({ state: 'signedOut', pending: 1 });
    expect(describeStatus(store.getStatus()).label).toBe('Signed out · changes kept locally');
    expect(await accountReady()).toMatchObject({ sessionValid: false });
    store.close();
  });

  it('a pull for a different user stops syncing with the account-mismatch status', async () => {
    const s = server();
    route({ [HOME]: s });
    const a = await logIn(creds(HOME));
    const store = await DataStore.open({
      dbName: accountDbName(HOME, a.user.id),
      channel: null,
      strictValidation: true,
    });
    setStore(store);
    const engine = new SyncEngine(store, createApi({ baseUrl: HOME }), fakeEnv(), {
      userId: 'someone-else',
    });
    await createTask({ title: 'must not be pushed' });
    await engine.syncNow();
    const status = store.getStatus();
    expect(status.accountMismatch).toBe(true);
    expect(status.state).toBe('error');
    expect(describeStatus(status)).toMatchObject({
      label: 'Signed in as a different account',
      dot: 'error',
    });
    expect(store.cursor).toBe(0); // the foreign pull was not applied
    expect(status.pending).toBe(1); // and nothing was pushed
    const calls = (await s.app.request('/api/tasks')).json() as Promise<unknown[]>;
    expect((await calls).some((t) => (t as { title: string }).title === 'must not be pushed')).toBe(
      false,
    );
    // It stays stopped until resumed.
    await engine.syncNow();
    expect(store.getStatus().accountMismatch).toBe(true);
    store.close();
  });
});

describe('account API', () => {
  it('changes the password (current kept, others revoked), the display name and lists sessions', async () => {
    const s = server();
    route({ [HOME]: s });
    await logIn(creds(HOME));
    await logIn(creds(HOME)); // a second session for the same user (token replaced locally)
    const other = { token: await rawLogin(s, 'Phone') };

    const wrong = (await changePassword('nope nope nope', 'a new long password').catch(
      (x: unknown) => x,
    )) as AuthError;
    expect(wrong).toMatchObject({ status: 403, field: 'current' });
    const weak = (await changePassword(TEST_PASSWORD, 'short').catch(
      (x: unknown) => x,
    )) as AuthError;
    expect(weak).toMatchObject({ status: 422, field: 'password' });

    await changePassword(TEST_PASSWORD, 'a new long password');
    expect((await listSessions()).some((x) => x.current)).toBe(true); // we are still signed in
    expect(
      (await s.raw.request('/api/auth/me', { headers: { authorization: `Bearer ${other.token}` } }))
        .status,
    ).toBe(401);
    expect(await accountReady()).toMatchObject({ sessionValid: true });

    const user = await updateDisplayName('  Tess  ');
    expect(user.name).toBe('Tess');
    const { result } = renderHook(() => useAccount());
    await waitFor(() =>
      expect(result.current).toMatchObject({ account: { user: { name: 'Tess' } } }),
    );
    expect((await readRegistry())?.user.name).toBe('Tess');
  });

  it('revokes one session and all the others', async () => {
    const s = server();
    route({ [HOME]: s });
    await logIn(creds(HOME));
    const mk = (label: string) => rawLogin(s, label);
    const t1 = await mk('A');
    const t2 = await mk('B');
    const list = await listSessions();
    const a = list.find((x) => x.label === 'A')!;
    await revokeSession(a.id);
    expect(
      (await s.raw.request('/api/auth/me', { headers: { authorization: `Bearer ${t1}` } })).status,
    ).toBe(401);
    await revokeOtherSessions();
    expect(
      (await s.raw.request('/api/auth/me', { headers: { authorization: `Bearer ${t2}` } })).status,
    ).toBe(401);
    expect((await listSessions()).filter((x) => !x.current)).toHaveLength(0);
  });

  it('deletes the account on the server (password required) and wipes local data', async () => {
    const s = server();
    const bob = s.addUser('bob', { password: 'bob bob bob bob bob' });
    route({ [HOME]: s });
    await logIn(creds(HOME, { username: 'bob', password: 'bob bob bob bob bob' }));
    const db = accountDbName(HOME, bob.user.id);
    const store = await DataStore.open({ dbName: db, channel: null, strictValidation: true });
    setStore(store);
    const wrong = (await deleteAccount('nope nope nope nope').catch(
      (x: unknown) => x,
    )) as AuthError;
    expect(wrong).toMatchObject({ status: 403, field: 'password' });
    expect(await accountReady()).toMatchObject({ status: 'signed-in', sessionValid: true });
    await deleteAccount('bob bob bob bob bob');
    expect(s.accounts.byUsername('bob')).toBeUndefined();
    expect(await dbNames()).not.toContain(db);
    expect(await readRegistry()).toBeNull();
  });

  it('account calls fail with 401 when signed out', async () => {
    route({ [HOME]: server() });
    await expect(listSessions()).rejects.toMatchObject({ status: 401 });
  });
});

describe('legacy local data', () => {
  async function legacyWithOps(titles: string[]): Promise<void> {
    const store = await DataStore.open({
      dbName: LEGACY_DB,
      channel: null,
      strictValidation: true,
    });
    setStore(store);
    for (const t of titles) await createTask({ title: t });
    expect(store.pendingCount).toBe(titles.length);
    store.close();
    setStore(null);
  }
  const serverTitles = async (s: TestServer) =>
    ((await (await s.app.request('/api/tasks')).json()) as { title: string }[]).map((t) => t.title);

  it('an admin signing in to this origin pushes the old outbox, then the legacy database is deleted', async () => {
    const s = server();
    route({ [SELF]: s });
    await legacyWithOps(['old one', 'old two']);
    await logIn(creds(SELF));
    expect(await serverTitles(s)).toEqual(expect.arrayContaining(['old one', 'old two']));
    expect(await dbNames()).not.toContain(LEGACY_DB);
  });

  it('is idempotent: ops the server already has are not duplicated', async () => {
    const s = server();
    route({ [SELF]: s });
    await legacyWithOps(['same']);
    // Sign in once with the push failing midway: the legacy database must survive a failure.
    const real = fetch;
    vi.stubGlobal('fetch', async (u: RequestInfo | URL, init?: RequestInit) => {
      if (String(u).endsWith('/api/sync') && init?.method === 'POST')
        throw new TypeError('offline');
      return real(u, init);
    });
    await logIn(creds(SELF));
    expect(await dbNames()).toContain(LEGACY_DB);
    await logOut({ discardUnsynced: true });
    vi.stubGlobal('fetch', real);
    await logIn(creds(SELF));
    await logOut({ discardUnsynced: true });
    await logIn(creds(SELF));
    expect((await serverTitles(s)).filter((t) => t === 'same')).toHaveLength(1);
    expect(await dbNames()).not.toContain(LEGACY_DB);
  });

  it('leaves the legacy database alone for a non-admin', async () => {
    const s = server();
    s.addUser('plain', { password: 'plain plain plain' });
    route({ [SELF]: s });
    await legacyWithOps(['old']);
    await logIn(creds(SELF, { username: 'plain', password: 'plain plain plain' }));
    expect(await dbNames()).toContain(LEGACY_DB);
    expect(await serverTitles(s)).not.toContain('old');
  });

  it('leaves it alone for an admin on a different server', async () => {
    const s = server();
    route({ [OTHER]: s });
    await legacyWithOps(['old']);
    await logIn(creds(OTHER));
    expect(await dbNames()).toContain(LEGACY_DB);
    expect(await serverTitles(s)).not.toContain('old');
  });

  it('does nothing when there is no legacy database', async () => {
    const s = server();
    route({ [SELF]: s });
    await logIn(creds(SELF));
    expect(await dbNames()).not.toContain(LEGACY_DB);
  });
});

describe('DataProvider with an account', () => {
  function Inner() {
    const data = useOptionalData();
    return <p data-testid="inner">{data ? `data:${data.store.getStatus().state}` : 'no-data'}</p>;
  }

  it('opens data for the signed-in account, syncs, and closes on sign-out (children keep rendering)', async () => {
    const s = server();
    route({ [HOME]: s });
    const a = await new Promise<void>((r) => r());
    void a;
    render(
      <DataProvider>
        <Inner />
      </DataProvider>,
    );
    expect(await screen.findByText('no-data')).toBeInTheDocument(); // signed out: no data context
    let userId = '';
    await act(async () => {
      userId = (await logIn(creds(HOME))).user.id;
    });
    await waitFor(() => expect(screen.getByTestId('inner').textContent).toMatch(/^data:/));
    expect(await dbNames()).toContain(accountDbName(HOME, userId));
    await waitFor(() => expect(screen.getByTestId('inner').textContent).toBe('data:synced'));
    await act(async () => {
      await logOut({ discardUnsynced: true });
    });
    expect(await screen.findByText('no-data')).toBeInTheDocument();
    expect(await dbNames()).not.toContain(accountDbName(HOME, userId));
  });

  it('keeps the outbox and shows signed-out on a 401, and resumes after re-login', async () => {
    const s = server();
    route({ [HOME]: s });
    let userId = '';
    await logIn(creds(HOME)).then((x) => (userId = x.user.id));
    function Writer() {
      const { store } = useData();
      const st = useSyncStatus();
      return (
        <>
          <p data-testid="st">{`${st.state}:${st.pending}`}</p>
          <button onClick={() => void createTask({ title: 'offline write' })}>add</button>
          <i hidden>{store.deviceId}</i>
        </>
      );
    }
    render(
      <DataProvider>
        <Writer />
      </DataProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('st').textContent).toBe('synced:0'));
    s.authDb.prepare("UPDATE sessions SET revoked = 1 WHERE label != 'test'").run();
    await act(async () => {
      screen.getByText('add').click();
    });
    await waitFor(() => expect(screen.getByTestId('st').textContent).toBe('signedOut:1'));
    expect(await accountReady()).toMatchObject({ sessionValid: false });

    await act(async () => {
      await logIn(creds(HOME));
    });
    await waitFor(() => expect(screen.getByTestId('st').textContent).toBe('synced:0'));
    const titles = ((await (await s.app.request('/api/tasks')).json()) as { title: string }[]).map(
      (t) => t.title,
    );
    expect(titles).toContain('offline write');
    expect(await dbNames()).toContain(accountDbName(HOME, userId));
  });
});
