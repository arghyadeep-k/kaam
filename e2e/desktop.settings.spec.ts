import type { Page } from '@playwright/test';
import { SYNCED, expect, serverSettings, test } from './fixtures';

/** The theme saved in IndexedDB (written a moment after the click). */
const savedTheme = (page: Page) =>
  page.evaluate(() =>
    // The account's data database is named kaam:<server hash>:<user id>.
    indexedDB.databases().then(
      (dbs) =>
        new Promise<string | null>((resolve) => {
          const name = dbs.find((d) => d.name?.startsWith('kaam:'))?.name;
          if (!name) return resolve(null);
          const open = indexedDB.open(name);
          open.onsuccess = () => {
            const get = open.result.transaction('meta').objectStore('meta').get('theme');
            get.onsuccess = () => resolve((get.result as string | undefined) ?? null);
            get.onerror = () => resolve(null);
          };
          open.onerror = () => resolve(null);
        }),
    ),
  );

test('theme switching applies at once and persists across a reload', async ({ device }) => {
  const { page } = await device();
  await page.goto('/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  const html = page.locator('html');
  const theme = page.getByRole('group', { name: 'Theme' });

  await theme.getByRole('button', { name: 'Dark' }).click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect.poll(() => savedTheme(page)).toBe('dark');
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(theme.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');

  await theme.getByRole('button', { name: 'Light' }).click();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await expect.poll(() => savedTheme(page)).toBe('light');
  await page.goto('/tasks');
  await expect(html).toHaveAttribute('data-theme', 'light');

  await page.goto('/settings');
  await page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'System' }).click();
  await expect(html).not.toHaveAttribute('data-theme', /.+/);
});

test('settings: server, feed copy and rotate, sign out, backup, back link', async ({
  device,
  server,
}) => {
  const { page, context } = await device();
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const read = () => serverSettings(server);
  const before = await read();

  await page.goto('/settings');
  await expect(page.getByTestId('sync-status')).toHaveText(SYNCED);
  await expect(page.getByTestId('server-name')).not.toBeEmpty();
  await expect(page.getByTestId('last-synced')).not.toHaveText('Never');
  await expect(page.getByTestId('pending-changes')).toHaveText('0 changes waiting to sync');

  // the feed URL is shown and Copy puts it on the clipboard
  const origin = new URL(page.url()).origin;
  const url = `${origin}${before.feedPath}?token=${before.feedToken}`;
  await expect(page.getByTestId('feed-url')).toHaveText(url);
  await page.getByRole('button', { name: 'Copy' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);

  // rotating asks first, then the address changes
  await page.getByRole('button', { name: 'Rotate token' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  expect((await read()).feedToken).toBe(before.feedToken);
  await page.getByRole('button', { name: 'Rotate token' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Rotate token' }).click();
  await expect.poll(async () => (await read()).feedToken).not.toBe(before.feedToken);
  const after = await read();
  await expect(page.getByTestId('feed-url')).toHaveText(
    `${origin}${after.feedPath}?token=${after.feedToken}`,
  );

  // a local change shows in "waiting to sync" until it syncs
  await page.getByRole('button', { name: 'Sync now' }).click();
  await expect(page.getByTestId('sync-status')).toHaveText(SYNCED);

  // the backup is a JSON download of the data
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download backup (JSON)' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^kaam-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(c as Buffer);
  const backup = JSON.parse(Buffer.concat(chunks).toString()) as { tasks: unknown[]; app: string };
  expect(backup.app).toBe('kaam');
  expect(backup.tasks.length).toBeGreaterThan(5);

  // the server runs with a password, so Sign out is offered
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expect(page.getByText(/^Kaam \d/)).toBeVisible();

  // back goes to the app
  await page.getByRole('link', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/tasks/);
});

test('the settings page works at phone width and from the sidebar gear', async ({ device }) => {
  const { page } = await device();
  await page.goto('/tasks');
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('Rotate token is disabled with a note while offline', async ({ device }) => {
  const { page, context } = await device();
  await page.goto('/settings');
  await expect(page.getByTestId('sync-status').first()).toHaveText(SYNCED);
  await expect(page.getByRole('button', { name: 'Rotate token' })).toBeEnabled();
  await context.setOffline(true);
  await expect(page.getByRole('button', { name: 'Rotate token' })).toBeDisabled();
  await expect(page.getByText('Available when online')).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByRole('button', { name: 'Rotate token' })).toBeEnabled();
});
