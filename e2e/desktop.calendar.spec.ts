import { SYNCED, expect, test } from './fixtures';
import type { Page } from '@playwright/test';

async function openApp(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByTestId('sync-status').first()).toHaveText(SYNCED);
}

const pad = (n: number) => String(n).padStart(2, '0');
const now = new Date();
const ym = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

test('month grid, navigation and the tag filter', async ({ device }) => {
  const { page } = await device();
  await openApp(page, '/calendar');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    `${MONTHS[now.getMonth()]} ${now.getFullYear()}`,
  );
  const cells = page.locator('[data-date]');
  expect([35, 42]).toContain(await cells.count());
  // today has the accent number
  await expect(
    page.locator(`[data-date="${ym}-${pad(now.getDate())}"] [aria-current="date"]`),
  ).toHaveText(String(now.getDate()));

  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(page).toHaveURL(/month=\d{4}-\d{2}/);
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(
    `${MONTHS[now.getMonth()]} ${now.getFullYear()}`,
  );
  await page.getByRole('button', { name: 'Today' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    `${MONTHS[now.getMonth()]} ${now.getFullYear()}`,
  );

  await page.getByRole('button', { name: '#homelab' }).first().click();
  await expect(page).toHaveURL(/tags=homelab/);
  await expect(page.getByRole('complementary', { name: 'Unscheduled tasks' })).toContainText(
    'Try a new DNS blocklist',
  );
  await expect(page.getByRole('complementary', { name: 'Unscheduled tasks' })).not.toContainText(
    'Sort garage shelves',
  );
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(page.getByRole('complementary', { name: 'Unscheduled tasks' })).toContainText(
    'Sort garage shelves',
  );
});

test('week view lists every task of each day', async ({ device }) => {
  const { page } = await device();
  await openApp(page, '/calendar');
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(page).toHaveURL(/week=/);
  await expect(page.locator('[data-date]')).toHaveCount(7);
  await page.getByRole('button', { name: 'Next week' }).click();
  await page.getByRole('button', { name: 'Today' }).click();
  await expect(page.locator('[data-date]')).toHaveCount(7);
});

test('drag an unscheduled task onto a day, then move it again', async ({ device, server }) => {
  const { page } = await device();
  await openApp(page, '/calendar');
  const card = page
    .getByRole('complementary', { name: 'Unscheduled tasks' })
    .getByText('Sort garage shelves');
  const target = page.locator(`[data-date="${ym}-25"]`);
  await card.dragTo(target);
  await expect(target.getByRole('link', { name: /Sort garage shelves/ })).toBeVisible();
  await expect(
    page.getByRole('complementary', { name: 'Unscheduled tasks' }).getByText('Sort garage shelves'),
  ).toHaveCount(0);
  await expect
    .poll(
      async () => (await server.tasks()).find((t) => t.title === 'Sort garage shelves')?.dueDate,
    )
    .toBe(`${ym}-25`);

  // drag the pill onto another day
  const pill = target.getByRole('link', { name: /Sort garage shelves/ });
  const other = page.locator(`[data-date="${ym}-26"]`);
  await pill.dragTo(other);
  await expect(other.getByRole('link', { name: /Sort garage shelves/ })).toBeVisible();

  // keyboard route: "Move to…"
  await other.getByRole('link', { name: /Sort garage shelves/ }).focus();
  await page.getByRole('button', { name: 'Move to… Sort garage shelves' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Move to…' });
  await dialog.getByLabel('Date').fill(`${ym}-27`);
  await dialog.getByRole('button', { name: 'Move', exact: true }).click();
  const moved = page
    .locator(`[data-date="${ym}-27"]`)
    .getByRole('link', { name: /Sort garage shelves/ });
  await expect(moved).toBeVisible();
  // focus follows the task to its new day
  await expect(moved).toBeFocused();
});

test('Move from the Unscheduled panel to a day that is not shown focuses the next card', async ({
  device,
}) => {
  const { page } = await device();
  await openApp(page, '/calendar');
  const panel = page.getByRole('complementary', { name: 'Unscheduled tasks' });
  const moves = panel.getByRole('button', { name: /^Move to… / });
  const first = await moves.first().getAttribute('aria-label');
  expect(first).toMatch(/^Move to… .+/);
  const count = await moves.count();
  expect(count).toBeGreaterThan(1);
  const second = (await moves.nth(1).getAttribute('aria-label'))!.replace('Move to… ', '');
  await moves.first().click();
  // a day in another year: not on this month's grid
  await page.getByRole('dialog', { name: 'Move to…' }).getByLabel('Date').fill('2030-01-15');
  await page
    .getByRole('dialog', { name: 'Move to…' })
    .getByRole('button', { name: 'Move', exact: true })
    .click();
  await expect(panel.getByRole('link', { name: second, exact: true })).toBeFocused();
});

test('"+N more" lists the whole day and a pill opens the task', async ({ device }) => {
  const { page } = await device();
  await openApp(page, '/tasks');
  const quick = page.getByRole('textbox', { name: 'Quick add a task' });
  for (const n of ['A', 'B', 'C', 'D']) {
    await quick.fill(`Crowded ${n} tomorrow`);
    await quick.press('Enter');
    await expect(taskRowByTitle(page, `Crowded ${n}`)).toBeVisible();
  }
  const t = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const tomorrow = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
  await page.getByRole('link', { name: 'Calendar', exact: true }).first().click();
  if (t.getMonth() !== now.getMonth())
    await page.getByRole('button', { name: 'Next month' }).click();
  const cell = page.locator(`[data-date="${tomorrow}"]`);
  await expect(cell.getByRole('link')).toHaveCount(3);
  await cell.getByRole('button', { name: /^\+\d+ more$/ }).click();
  const dialog = page.getByRole('dialog');
  expect(await dialog.getByRole('link').count()).toBeGreaterThanOrEqual(4);
  await dialog.getByRole('link', { name: /Crowded A/ }).click();
  await expect(page).toHaveURL(/\/tasks\?sel=/);
  await expect(page.getByRole('complementary', { name: 'Task details' })).toContainText(
    'Crowded A',
  );
});

test('the feed box follows the tag filter and Copy produces the URL', async ({ device }) => {
  const { page, context } = await device();
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const settings = (await (await context.request.get('/api/settings')).json()) as {
    feedToken: string;
    feedPath: string;
  };
  await openApp(page, '/calendar');
  const origin = new URL(page.url()).origin;
  await expect(page.getByTestId('feed-url')).toHaveText(
    `${origin}${settings.feedPath}?token=${settings.feedToken}`,
  );
  await page.getByRole('button', { name: '#home', exact: true }).first().click();
  await page.getByRole('button', { name: '#work', exact: true }).first().click();
  await page.getByRole('button', { name: 'Copy' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toBe(
    `${origin}${settings.feedPath}?token=${settings.feedToken}&tags=home,work&mode=any`,
  );
  // "Copied" goes back to "Copy" after two seconds
  await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible({ timeout: 4000 });
});

test('offline, the feed box says it updates when the device syncs', async ({ device }) => {
  const { page, context } = await device();
  await openApp(page, '/tasks');
  await context.setOffline(true);
  const quick = page.getByRole('textbox', { name: 'Quick add a task' });
  await quick.fill('Added offline');
  await quick.press('Enter');
  await expect(page.getByTestId('sync-status').first()).toContainText('Offline');
  await page.getByRole('link', { name: 'Calendar', exact: true }).first().click();
  await expect(page.getByText('Feed updates when this device syncs')).toBeVisible();
  await context.setOffline(false);
});

const taskRowByTitle = (page: Page, title: string) =>
  page
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: title, exact: true }) });
