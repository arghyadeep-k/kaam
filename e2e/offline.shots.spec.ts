import { SYNCED, expect, expireSession, quickAdd, test } from './fixtures';

for (const vp of [
  { name: 'desktop-1440', width: 1440, height: 900, route: '/tasks' },
  { name: 'phone-390', width: 390, height: 844, route: '/today' },
]) {
  test(`status screenshots at ${vp.name}`, async ({ device }, testInfo) => {
    const { page, context } = await device();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload(); // from now on the service worker controls the page
    await expect(page.getByTestId('sync-status')).toHaveText(SYNCED);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    const clip = vp.name.startsWith('desktop')
      ? { x: 0, y: vp.height - 110, width: 320, height: 110 }
      : { x: 0, y: 0, width: vp.width, height: 56 };
    const shot = async (state: string, text: string | RegExp) => {
      await page.goto(vp.route);
      await expect(page.getByTestId('sync-status')).toHaveText(text);
      await page.screenshot({ path: testInfo.outputPath(`${vp.name}-${state}.png`), clip });
    };

    await shot('synced', SYNCED);

    await context.setOffline(true);
    await page.goto('/dev/data');
    await quickAdd(page, 'Screenshot task one');
    await quickAdd(page, 'Screenshot task two');
    await expect(page.getByTestId('pending')).toHaveText('2');
    await shot('offline', 'Offline · 2 changes saved locally');
    await context.setOffline(false);

    await page.route('**/api/sync*', async (route) => {
      await new Promise((r) => setTimeout(r, 4000));
      await route.continue().catch(() => undefined);
    });
    await shot('syncing', 'Syncing…');
    await page.unroute('**/api/sync*');
    await page.goto('/dev/data');
    await expect(page.getByTestId('sync-status')).toHaveText(SYNCED, { timeout: 15_000 });

    await page.route('**/api/sync', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const ops = (route.request().postDataJSON() as { ops: { opId: string }[] }).ops;
      await route.fulfill({
        json: {
          applied: [],
          rejected: ops.map((o) => ({ opId: o.opId, reason: 'title: too long (demo)' })),
          cursor: 0,
        },
      });
    });
    await quickAdd(page, 'Rejected task');
    await expect(page.getByTestId('issues')).toHaveText('1');
    await shot('issue', SYNCED);
    await expect(page.getByTestId('sync-issues')).toHaveText('· 1 issue');
    await page.screenshot({ path: testInfo.outputPath(`${vp.name}-issue.png`), clip });
    await page.unroute('**/api/sync');

    await page.route('**/api/sync*', (route) =>
      route.fulfill({ status: 503, json: { error: 'down' } }),
    );
    await page.goto('/dev/data');
    await page.getByTestId('sync-now').click();
    await expect(page.getByTestId('state')).toHaveText('error');
    await shot('error', 'Sync issue');
    await page.unroute('**/api/sync*');

    await expireSession(page);
    await page.goto('/dev/data');
    await quickAdd(page, 'Signed out task');
    await page.getByTestId('sync-now').click();
    await expect(page.getByTestId('state')).toHaveText('signedOut');
    await shot('signed-out', 'Signed out · changes kept locally');
  });
}
