import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './phone.fixtures';

/**
 * Screenshots of the phone screens for visual review. Written to $PHONE_SHOTS_DIR when set
 * (otherwise to the test's output folder).
 */
for (const scheme of ['light', 'dark'] as const) {
  test(`phone screenshots, ${scheme}`, async ({ phone }, testInfo) => {
    const dir = process.env.PHONE_SHOTS_DIR;
    if (dir) mkdirSync(dir, { recursive: true });
    const { page } = await phone({ colorScheme: scheme, fixClock: true });
    const shot = (name: string) =>
      page.screenshot({
        path: dir
          ? join(dir, `${name}-${scheme}.png`)
          : testInfo.outputPath(`${name}-${scheme}.png`),
      });
    const settle = async () => {
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(350);
    };

    await settle();
    await shot('today');

    await page.getByRole('button', { name: 'Add task', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Add task' })).toBeVisible();
    await page.getByLabel('New task').fill('Call plumber fri 9am #home ^Personal');
    await settle();
    await shot('add-sheet');
    await page.getByRole('button', { name: 'Done', exact: true }).click();

    await page.getByText('Renew TLS certs on the reverse proxy').click();
    await expect(page.getByRole('dialog', { name: 'Task details' })).toBeVisible();
    await settle();
    await shot('task-sheet');
    await page.getByRole('button', { name: 'Close' }).click();

    await page.goto('/calendar');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await settle();
    await shot('calendar');

    await page.goto('/filter?tags=homelab');
    await expect(page.getByRole('button', { name: /^Show \d+ tasks?$/ })).toBeVisible();
    await settle();
    await shot('filter');

    await page.goto('/lists');
    await expect(page.getByRole('heading', { name: 'Lists', level: 1 })).toBeVisible();
    await settle();
    await shot('lists');

    await page.goto('/tags');
    await expect(page.getByRole('heading', { name: 'Tags', level: 1 })).toBeVisible();
    await settle();
    await shot('tags');
  });
}
