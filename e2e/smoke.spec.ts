import { expect, test } from '@playwright/test';
import { signIn } from './fixtures';

// The dev server has no Kaam backend: a stored account is enough for the shell to render (its
// sync simply cannot succeed).
test.beforeEach(async ({ context, baseURL }) => {
  await signIn(
    context,
    { url: baseURL as string },
    {
      token: 'x'.repeat(43),
      expiresAt: Date.now() + 86_400_000,
      user: {
        id: 'smoke',
        username: 'smoke',
        name: '',
        admin: false,
        createdAt: '2026-01-01T00:00:00Z',
      },
    },
  );
});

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
