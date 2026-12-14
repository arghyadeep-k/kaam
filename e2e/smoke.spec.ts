import { expect, test } from '@playwright/test';

test('app shell renders for the viewport', async ({ page }, testInfo) => {
  await page.goto('/');
  if (testInfo.project.name === 'desktop') {
    await expect(page).toHaveURL(/\/tasks/);
    await expect(page.getByText('Kaam', { exact: true }).first()).toBeVisible();
  } else {
    await expect(page).toHaveURL(/\/today/);
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Today' })).toHaveAttribute('aria-current', 'page');
  }
});
