import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { SYNCED, expect } from './fixtures';
import { test as desktopTest } from './fixtures';
import { test as phoneTest } from './phone.fixtures';

/**
 * axe-core over the production build, in light and dark. Serious and critical violations fail the
 * test; moderate and minor ones are printed (A11Y-NOTE lines) so they can be reviewed.
 */
async function scan(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  for (const v of results.violations) {
    if (v.impact === 'moderate' || v.impact === 'minor') {
      console.log(`A11Y-NOTE [${label}] ${v.impact} ${v.id}: ${v.nodes.length} node(s) ${v.help}`);
    }
  }
  const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(
    bad.map((v) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.slice(0, 3).map((n) => `${n.target.join(' ')} :: ${n.failureSummary}`),
    })),
    `axe violations on ${label}`,
  ).toEqual([]);
}

const SCHEMES = ['light', 'dark'] as const;

async function openApp(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByTestId('sync-status').first()).toHaveText(SYNCED);
}

for (const scheme of SCHEMES) {
  desktopTest(`desktop screens have no serious violations (${scheme})`, async ({ device }) => {
    const { page } = await device();
    await page.emulateMedia({ colorScheme: scheme });
    await openApp(page, '/tasks');

    // list with a selection, details panel open
    await page.getByRole('button', { name: 'Pay electric bill', exact: true }).click();
    await expect(page.getByRole('complementary', { name: 'Task details' })).toBeVisible();
    await scan(page, `desktop /tasks + details (${scheme})`);

    // a confirm dialog
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Delete this task?' })).toBeVisible();
    await scan(page, `desktop confirm dialog (${scheme})`);
    await page.getByRole('button', { name: 'Cancel' }).click();

    // a due-date popover
    await page.getByRole('button', { name: /^Due:/ }).click();
    await expect(page.getByRole('dialog', { name: 'Due date' })).toBeVisible();
    await scan(page, `desktop due popover (${scheme})`);
    await page.keyboard.press('Escape');

    // the drawer, at 1024px
    await page.setViewportSize({ width: 1024, height: 900 });
    await expect(page.getByRole('dialog', { name: 'Task details' })).toBeVisible();
    await scan(page, `desktop details drawer 1024 (${scheme})`);
    await page.setViewportSize({ width: 1440, height: 900 });

    await openApp(page, '/calendar');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await scan(page, `desktop /calendar (${scheme})`);

    await openApp(page, '/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await scan(page, `desktop /settings (${scheme})`);
  });

  phoneTest(`phone screens have no serious violations (${scheme})`, async ({ phone }) => {
    const { page } = await phone({ colorScheme: scheme, fixClock: true });
    await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
    await scan(page, `phone /today (${scheme})`);

    await page.goto('/calendar');
    await expect(page.getByTestId('calendar-grid')).toBeVisible();
    await scan(page, `phone /calendar (${scheme})`);

    await page.goto('/filter');
    await expect(page.getByRole('heading', { level: 1, name: 'Filter' })).toBeVisible();
    await scan(page, `phone /filter (${scheme})`);

    await page.goto('/lists');
    await expect(page.getByRole('heading', { level: 1, name: 'Lists' })).toBeVisible();
    await scan(page, `phone /lists (${scheme})`);

    await page.goto('/tags');
    await expect(page.getByRole('heading', { level: 1, name: 'Tags' })).toBeVisible();
    await scan(page, `phone /tags (${scheme})`);

    await page.goto('/today');
    await page.getByRole('button', { name: 'Add task' }).click();
    await expect(page.getByRole('dialog', { name: 'Add task' })).toBeVisible();
    await page.keyboard.type('Call plumber fri 9am #home');
    await scan(page, `phone Add sheet (${scheme})`);
    await page.keyboard.press('Escape');

    await page
      .getByRole('button', { name: /^Pick up dry cleaning/ })
      .first()
      .click();
    await expect(page.getByRole('dialog', { name: 'Task details' })).toBeVisible();
    await scan(page, `phone Task sheet (${scheme})`);
  });
}
