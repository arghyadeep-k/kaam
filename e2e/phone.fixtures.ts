import type { BrowserContext, Page } from '@playwright/test';
import { SYNCED, expect, signIn, test as base } from './fixtures';

export { expect, SYNCED };
export type { ServerTask } from './fixtures';

/** Today's local date in the test process, which is also the server's "today" for seeded dates. */
export function todayLocal(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export interface PhoneOptions {
  colorScheme?: 'light' | 'dark';
  /** Pin the page clock to the seed's "today" (10:00 local) so content matches the artboards. */
  fixClock?: boolean;
  route?: string;
}

export const test = base.extend<{
  /** A signed-in mobile context (390x844, touch) on its own fresh, seeded server. */
  phone: (opts?: PhoneOptions) => Promise<{ page: Page; context: BrowserContext }>;
}>({
  phone: async ({ browser, server }, use) => {
    const made: BrowserContext[] = [];
    await use(async (opts = {}) => {
      const context = await browser.newContext({
        baseURL: server.url,
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2,
        colorScheme: opts.colorScheme ?? 'light',
      });
      made.push(context);
      await signIn(context, server);
      const page = await context.newPage();
      if (opts.fixClock) {
        const [y, m, d] = todayLocal().split('-').map(Number) as [number, number, number];
        await page.clock.setFixedTime(new Date(y, m - 1, d, 10, 0, 0));
      }
      // The first sync happens on Today, which shows the sync status.
      await page.goto('/today');
      await expect(page.getByTestId('sync-status')).toHaveText(SYNCED, { timeout: 20_000 });
      if (opts.route && opts.route !== '/today') await page.goto(opts.route);
      return { page, context };
    });
    for (const c of made) await c.close();
  },
});
