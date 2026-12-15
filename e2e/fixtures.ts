import {
  expect,
  test as base,
  type APIRequestContext,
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
      KAAM_ADMIN_USERNAME: 'admin',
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
      const r = await fetch(`${url}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: PASSWORD }),
      });
      const cookie = r.headers.get('set-cookie')?.split(';')[0] ?? '';
      const res = await fetch(`${url}/api/tasks?includeDone=1`, { headers: { cookie } });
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
  await login(context.request);
  const page = await context.newPage();
  await openData(page);
  return { context, page };
}

export async function login(request: APIRequestContext): Promise<void> {
  const r = await request.post('/api/auth/login', { data: { password: PASSWORD } });
  expect(r.ok()).toBe(true);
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
