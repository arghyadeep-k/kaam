import type { AuthResult } from '@kaam/shared';
import {
  accountDbName,
  REGISTRY_CHANNEL,
  REGISTRY_DB,
  REGISTRY_KEY,
  REGISTRY_STORE,
  type StoredAccount,
} from '../client/src/data/registry';
import {
  expect,
  test as base,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const PASSWORD = 'test-pass-12345';
export const ADMIN = 'admin';
const root = resolve(import.meta.dirname, '..');

function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => res(port));
    });
    s.on('error', rej);
  });
}

export interface ServerTask {
  id: string;
  title: string;
  dueDate: string | null;
  done: boolean;
  repeatOf: string | null;
  tags: string[];
  list: string;
}

export interface TestServer {
  url: string;
  /** Authenticated GET /api/tasks?includeDone=1. */
  tasks(): Promise<ServerTask[]>;
}

/** A production server on its own port and its own empty database, for one test. */
async function startServer(): Promise<{ server: TestServer; stop: () => Promise<void> }> {
  const port = await freePort();
  const dir = mkdtempSync(join(tmpdir(), 'kaam-e2e-'));
  const child: ChildProcess = spawn('node', [join(root, 'server/dist/index.js')], {
    env: {
      ...process.env,
      KAAM_DB: join(dir, 'kaam.db'),
      KAAM_ADMIN_USERNAME: ADMIN,
      KAAM_ADMIN_PASSWORD: PASSWORD,
      KAAM_SEED: '1',
      KAAM_PORT: String(port),
      KAAM_HOST: '127.0.0.1',
      KAAM_STATIC_DIR: join(root, 'client/dist-e2e'),
    },
    stdio: 'ignore',
  });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${url}/api/health`)).ok) break;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  const server: TestServer = {
    url,
    async tasks() {
      const { token } = await apiLogin(url);
      const res = await fetch(`${url}/api/tasks?includeDone=1`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      return (await res.json()) as ServerTask[];
    },
  };
  return {
    server,
    stop: async () => {
      child.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 100));
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export interface Device {
  context: BrowserContext;
  page: Page;
}

export const test = base.extend<{
  server: TestServer;
  /** Opens a new browser context (a "device"), signed in, with /dev/data loaded and synced. */
  device: () => Promise<Device>;
}>({
  // eslint-disable-next-line no-empty-pattern
  server: async ({}, use) => {
    const s = await startServer();
    await use(s.server);
    await s.stop();
  },
  device: async ({ browser, server }, use) => {
    const made: BrowserContext[] = [];
    await use(() => newDevice(browser, server, made));
    for (const c of made) await c.close();
  },
});

export { expect };

async function newDevice(
  browser: Browser,
  server: TestServer,
  made: BrowserContext[],
): Promise<Device> {
  const context = await browser.newContext({
    baseURL: server.url,
    viewport: { width: 1440, height: 900 },
  });
  made.push(context);
  await signIn(context, server);
  const page = await context.newPage();
  await openData(page);
  return { context, page };
}

/** Logs in through the API (username and password of the bootstrap admin). */
export async function apiLogin(serverUrl: string): Promise<AuthResult> {
  const r = await fetch(`${serverUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: ADMIN, password: PASSWORD, remember: true }),
  });
  expect(r.ok).toBe(true);
  return (await r.json()) as AuthResult;
}

/** GET /api/settings as the bootstrap admin (feed token and path). */
export async function serverSettings(server: {
  url: string;
}): Promise<{ feedToken: string; feedPath: string }> {
  const { token } = await apiLogin(server.url);
  const res = await fetch(`${server.url}/api/settings`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return (await res.json()) as { feedToken: string; feedPath: string };
}

/**
 * Signs a browser context in the way the app does: the bearer token and account go into the
 * `kaam-accounts` IndexedDB (the format of client/src/data/registry.ts, which this imports), so the
 * app finds a signed-in account on its first load. No sign-in screen is involved.
 */
export async function signIn(
  context: BrowserContext,
  server: { url: string },
  session?: AuthResult,
): Promise<AuthResult> {
  const s = session ?? (await apiLogin(server.url));
  const entry: StoredAccount = {
    v: 1,
    serverUrl: server.url,
    serverName: 'test-server',
    user: s.user,
    token: s.token,
    expiresAt: s.expiresAt,
    dbName: accountDbName(server.url, s.user.id),
  };
  const page = await context.newPage();
  try {
    // A blank page on the app's origin (no app code runs), just to reach that origin's IndexedDB.
    await page.route('**/__seed', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>seed</title>' }),
    );
    await page.goto(`${server.url}/__seed`);
    await writeRegistry(page, entry);
  } finally {
    await page.close();
  }
  return s;
}

/** Writes the registry entry in `page`'s origin and tells the other tabs of it, like the app does. */
export async function writeRegistry(page: Page, entry: StoredAccount): Promise<void> {
  await page.evaluate(
    async ({ entry, db, store, key, channel }) => {
      const conn = await new Promise<IDBDatabase>((res, rej) => {
        const req = indexedDB.open(db, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(store);
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
      await new Promise<void>((res, rej) => {
        const tx = conn.transaction(store, 'readwrite');
        tx.objectStore(store).put(entry, key);
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
      conn.close();
      const ch = new BroadcastChannel(channel);
      ch.postMessage({ type: 'changed' });
      ch.close();
    },
    {
      entry,
      db: REGISTRY_DB,
      store: REGISTRY_STORE,
      key: REGISTRY_KEY,
      channel: REGISTRY_CHANNEL,
    },
  );
}

/** Ends the page's session on the server (its token is revoked), as an expiry would. */
export async function expireSession(page: Page): Promise<void> {
  await page.evaluate(
    async ({ db, store, key }) => {
      const conn = await new Promise<IDBDatabase>((res, rej) => {
        const req = indexedDB.open(db, 1);
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
      const entry = await new Promise<{ token: string }>((res, rej) => {
        const req = conn.transaction(store).objectStore(store).get(key);
        req.onsuccess = () => res(req.result as { token: string });
        req.onerror = () => rej(req.error);
      });
      conn.close();
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${entry.token}` },
      });
    },
    { db: REGISTRY_DB, store: REGISTRY_STORE, key: REGISTRY_KEY },
  );
}

export const SYNCED = 'Synced · offline ready';

export async function openData(page: Page): Promise<void> {
  await page.goto('/dev/data');
  await expect(page.getByTestId('sync-status')).toHaveText(SYNCED);
}

// ---- page helpers (all drive the /dev/data page) ----
export const row = (page: Page, title: string) =>
  page
    .getByTestId('task')
    .filter({ has: page.getByTestId('task-title').getByText(title, { exact: true }) });

export async function quickAdd(page: Page, text: string): Promise<void> {
  await page.getByTestId('quick-add-input').fill(text);
  await page.getByTestId('quick-add-submit').click();
}

export async function rename(page: Page, from: string, to: string): Promise<void> {
  const r = row(page, from);
  await r.getByTestId('rename-input').fill(to);
  await r.getByTestId('rename').click();
  await expect(row(page, to)).toBeVisible();
}

export async function setDue(page: Page, title: string, date: string): Promise<void> {
  const r = row(page, title);
  await r.getByTestId('due-input').fill(date);
  await r.getByTestId('set-due').click();
  await expect(r.getByTestId('task-due')).toHaveText(date);
}

/** Clicks "Sync now" until the page settles on the synced status with nothing pending. */
export async function settle(page: Page): Promise<void> {
  await page.getByTestId('sync-now').click();
  await expect(page.getByTestId('sync-status')).toHaveText(SYNCED);
  await expect(page.getByTestId('pending')).toHaveText('0');
}
