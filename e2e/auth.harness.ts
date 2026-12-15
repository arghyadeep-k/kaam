import { test as base, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';

const client = resolve(import.meta.dirname, '..', 'client');

export interface HarnessConfig {
  as?: 'signed-out' | 'signed-in' | 'expired' | 'loading';
  signups?: 'open' | 'closed';
  setupRequired?: boolean;
  name?: string;
  unsynced?: number;
  delay?: number;
  /** Servers already chosen in this tab session (sessionStorage), so `?server=` is applied without a prompt. */
  trusted?: string[];
}

/**
 * The auth screens with a fake account module (client/vite.harness.config.ts), served by a Vite
 * dev server that each worker starts on its own port (8870 and up) and stops by itself.
 */
export const test = base.extend<{ harness: string }, { harnessServer: ViteDevServer }>({
  harnessServer: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use, workerInfo) => {
      const port = 8870 + workerInfo.workerIndex;
      const server = await createServer({
        root: client,
        configFile: resolve(client, 'vite.harness.config.ts'),
        logLevel: 'error',
        server: { host: '127.0.0.1', port, strictPort: true },
      });
      await server.listen();
      await use(server);
      await server.close();
    },
    { scope: 'worker' },
  ],
  harness: async ({ harnessServer }, use) => {
    const addr = harnessServer.httpServer?.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    await use(`http://127.0.0.1:${port}`);
  },
});

export { expect } from '@playwright/test';

/** Opens `path` in the harness with the given fake-account state. */
export async function openHarness(
  page: Page,
  base: string,
  path: string,
  cfg: HarnessConfig = {},
): Promise<void> {
  await page.addInitScript((c) => {
    (window as unknown as { __KAAM_HARNESS__: unknown }).__KAAM_HARNESS__ = c;
    sessionStorage.setItem('kaam.pickedServers', JSON.stringify(c.trusted ?? []));
  }, cfg);
  await page.goto(base + path);
}

export interface Screen {
  name: string;
  path: string;
  cfg?: HarnessConfig;
  /** Extra steps after the page opened (open the picker, trigger an error...). */
  prepare?: (page: Page) => Promise<void>;
  /** Wait for this to be visible before capturing. */
  ready: (page: Page) => Promise<void>;
}
