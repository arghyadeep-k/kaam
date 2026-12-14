import { SYNCED, expect, test } from './fixtures';

const OUT =
  process.env.KAAM_SHOTS_DIR ??
  '/private/tmp/claude-501/-Users-arghya-Code-kaam/5aeba277-9913-4c80-a27c-b44aa615d738/scratchpad/phase4-desktop';

// The server seeds relative to its own today; the design's today is Mon, Dec 14 2026, so the fake
// clock is pinned to that day. (When the real date differs, the seeded days shift and the shots
// no longer line up with the artboards.)
for (const scheme of ['light', 'dark'] as const) {
  test(`screenshots at 1440x900 (${scheme})`, async ({ device }) => {
    const { page } = await device();
    await page.emulateMedia({ colorScheme: scheme });
    await page.clock.setFixedTime(new Date('2026-12-14T09:30:00'));
    await page.goto('/tasks');
    await expect(page.getByTestId('sync-status').first()).toHaveText(SYNCED);
    await page.getByRole('button', { name: 'Renew TLS certs on the reverse proxy' }).click();
    await expect(page.getByRole('complementary', { name: 'Task details' })).toBeVisible();
    await page.screenshot({ path: `${OUT}/e2e-tasks-${scheme}.png`, fullPage: true });
    await page.goto('/calendar');
    await expect(page.getByTestId('sync-status').first()).toHaveText(SYNCED);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('December 2026');
    await page.screenshot({ path: `${OUT}/e2e-calendar-${scheme}.png`, fullPage: true });
  });
}
