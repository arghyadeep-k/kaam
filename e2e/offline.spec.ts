import {
  ADMIN,
  PASSWORD,
  expireSession,
  SYNCED,
  expect,
  openData,
  quickAdd,
  rename,
  row,
  setDue,
  settle,
  test,
} from './fixtures';
import type { Page } from '@playwright/test';

const OFFLINE = /^Offline · \d+ changes? saved locally$/;
const titles = async (server: { tasks(): Promise<{ title: string }[]> }) =>
  (await server.tasks()).map((t) => t.title);

async function waitSw(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
}

test('1. offline reload: shell and data render on every route', async ({ device }) => {
  const { page, context } = await device();
  await quickAdd(page, 'Offline reload task #home');
  await expect(row(page, 'Offline reload task')).toBeVisible();
  await settle(page);
  await waitSw(page);
  await page.reload(); // now controlled by the service worker
  await expect(page.getByTestId('sync-status')).toHaveText(SYNCED);
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  await context.setOffline(true);
  await page.reload();
  await expect(row(page, 'Offline reload task')).toBeVisible();
  await expect(page.getByTestId('task').first()).toBeVisible();
  for (const path of ['/tasks', '/calendar']) {
    await page.goto(path);
    await expect(page.getByText('Kaam', { exact: true }).first()).toBeVisible({ timeout: 10_000 });
  }
  for (const path of ['/dev/components', '/dev/data']) {
    await page.goto(path);
    await expect(page.locator('#root > *').first()).toBeVisible({ timeout: 10_000 });
  }
  // data still comes from IndexedDB after navigating around
  await expect(row(page, 'Offline reload task')).toBeVisible();
  await expect(page.getByTestId('sync-status')).toHaveText(/^Offline/);
});

test('2. offline create/edit/complete/delete/schedule, then drain and match the server', async ({
  device,
  server,
}) => {
  const { page, context } = await device();
  const seeded = await server.tasks();
  expect(seeded.length).toBeGreaterThan(3);
  const [toDelete, toComplete, toEdit] = seeded
    .filter((t) => !t.done && t.dueDate !== '2026-12-24')
    .slice(0, 3)
    .map((t) => t.title);

  await context.setOffline(true);
  await expect(page.getByTestId('sync-status')).toHaveText(/^Offline/);
  await quickAdd(page, 'Call plumber fri 9am #home ^Personal');
  await expect(row(page, 'Call plumber')).toBeVisible();
  await rename(page, toEdit!, 'Edited offline');
  await row(page, toComplete!).getByTestId('toggle-done').click();
  await row(page, toDelete!).getByTestId('delete').click();
  await expect(row(page, toDelete!)).toHaveCount(0);
  await setDue(page, 'Call plumber', '2026-12-24');
  await expect(page.getByTestId('sync-status')).toHaveText(OFFLINE);
  const pending = Number(await page.getByTestId('pending').textContent());
  expect(pending).toBeGreaterThanOrEqual(6);
  await expect(page.getByTestId('sync-status')).toHaveText(
    `Offline · ${pending} changes saved locally`,
  );

  await context.setOffline(false);
  await expect(page.getByTestId('sync-status')).toHaveText(SYNCED, { timeout: 15_000 });
  await expect(page.getByTestId('pending')).toHaveText('0');

  const after = await server.tasks();
  const t = after.find((x) => x.title === 'Call plumber');
  expect(t).toMatchObject({ dueDate: '2026-12-24', tags: ['home'], list: 'Personal' });
  expect(after.some((x) => x.title === 'Edited offline')).toBe(true);
  expect(after.some((x) => x.title === toDelete)).toBe(false);
  expect(after.find((x) => x.title === toComplete)?.done).toBe(true);
});

test('3. two devices edit offline: different fields both survive, same field later wins', async ({
  device,
  server,
}) => {
  const a = await device();
  const b = await device();
  await quickAdd(a.page, 'Shared task');
  await settle(a.page);
  await settle(b.page);
  await expect(row(b.page, 'Shared task')).toBeVisible();

  await a.context.setOffline(true);
  await b.context.setOffline(true);
  await rename(a.page, 'Shared task', 'Title from A');
  await setDue(b.page, 'Shared task', '2026-12-30');
  await a.context.setOffline(false);
  await b.context.setOffline(false);
  await expect(a.page.getByTestId('pending')).toHaveText('0', { timeout: 15_000 });
  await expect(b.page.getByTestId('pending')).toHaveText('0', { timeout: 15_000 });
  await settle(a.page);
  await settle(b.page);
  for (const p of [a.page, b.page]) {
    await expect(row(p, 'Title from A').getByTestId('task-due')).toHaveText('2026-12-30');
  }
  expect((await server.tasks()).find((t) => t.title === 'Title from A')?.dueDate).toBe(
    '2026-12-30',
  );

  // same field: B edits later, so B wins everywhere
  await a.context.setOffline(true);
  await b.context.setOffline(true);
  await rename(a.page, 'Title from A', 'A wrote this');
  await a.page.waitForTimeout(50);
  await rename(b.page, 'Title from A', 'B wrote this later');
  await a.context.setOffline(false);
  await b.context.setOffline(false);
  await expect(a.page.getByTestId('pending')).toHaveText('0', { timeout: 15_000 });
  await expect(b.page.getByTestId('pending')).toHaveText('0', { timeout: 15_000 });
  await settle(a.page);
  await settle(b.page);
  for (const p of [a.page, b.page]) {
    await expect(row(p, 'B wrote this later')).toBeVisible();
    await expect(row(p, 'A wrote this')).toHaveCount(0);
  }
  const names = await titles(server);
  expect(names).toContain('B wrote this later');
  expect(names).not.toContain('A wrote this');
});

test('4. delete on one device and edit on the other: the task stays deleted', async ({
  device,
  server,
}) => {
  const a = await device();
  const b = await device();
  await quickAdd(a.page, 'Doomed task');
  await settle(a.page);
  await settle(b.page);
  await expect(row(b.page, 'Doomed task')).toBeVisible();
  await a.context.setOffline(true);
  await b.context.setOffline(true);
  await row(a.page, 'Doomed task').getByTestId('delete').click();
  await a.page.waitForTimeout(50);
  await rename(b.page, 'Doomed task', 'Edited after delete'); // later than the delete
  await a.context.setOffline(false);
  await b.context.setOffline(false);
  await expect(a.page.getByTestId('pending')).toHaveText('0', { timeout: 15_000 });
  await expect(b.page.getByTestId('pending')).toHaveText('0', { timeout: 15_000 });
  await settle(a.page);
  await settle(b.page);
  for (const p of [a.page, b.page]) {
    await expect(row(p, 'Doomed task')).toHaveCount(0);
    await expect(row(p, 'Edited after delete')).toHaveCount(0);
  }
  const names = await titles(server);
  expect(names).not.toContain('Doomed task');
  expect(names).not.toContain('Edited after delete');
});

test('5. network killed mid-flush: retry creates no duplicates', async ({ device, server }) => {
  const { page } = await device();
  // The request reaches the server (ops applied) but the response is lost.
  await page.route('**/api/sync', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    await route.fetch();
    await route.abort('connectionreset');
  });
  for (const t of ['Flush one', 'Flush two', 'Flush three']) await quickAdd(page, t);
  await expect(page.getByTestId('sync-status')).toHaveText(OFFLINE, { timeout: 10_000 });
  await expect(page.getByTestId('pending')).toHaveText('3');
  expect((await titles(server)).filter((t) => t.startsWith('Flush'))).toHaveLength(3);

  await page.unroute('**/api/sync');
  await expect(page.getByTestId('sync-status')).toHaveText(SYNCED, { timeout: 15_000 });
  await expect(page.getByTestId('pending')).toHaveText('0');
  const flushed = (await titles(server)).filter((t) => t.startsWith('Flush'));
  expect(flushed.sort()).toEqual(['Flush one', 'Flush three', 'Flush two']);
  await expect(page.getByTestId('task-title').filter({ hasText: /^Flush/ })).toHaveCount(3);
});

test('6. completing a repeating task offline on two devices yields exactly one next task', async ({
  device,
  server,
}) => {
  const a = await device();
  const b = await device();
  await a.page.getByTestId('repeat-input').fill('Water plants');
  await a.page.getByTestId('repeat-submit').click();
  await settle(a.page);
  await settle(b.page);
  await expect(row(b.page, 'Water plants')).toBeVisible();
  await a.context.setOffline(true);
  await b.context.setOffline(true);
  await row(a.page, 'Water plants').getByTestId('toggle-done').click();
  await row(b.page, 'Water plants').getByTestId('toggle-done').click();
  await expect(row(a.page, 'Water plants')).toHaveCount(2);
  await a.context.setOffline(false);
  await b.context.setOffline(false);
  await expect(a.page.getByTestId('pending')).toHaveText('0', { timeout: 15_000 });
  await expect(b.page.getByTestId('pending')).toHaveText('0', { timeout: 15_000 });
  await settle(a.page);
  await settle(b.page);
  const water = (await server.tasks()).filter((t) => t.title === 'Water plants');
  expect(water.filter((t) => t.done)).toHaveLength(1);
  expect(water.filter((t) => !t.done)).toHaveLength(1);
  for (const p of [a.page, b.page]) await expect(row(p, 'Water plants')).toHaveCount(2);
});

test('7. two tabs: edits propagate and only one tab flushes', async ({ device, server }) => {
  const { context, page: p1 } = await device();
  const p2 = await context.newPage();
  await openData(p2);
  expect(await p1.getByTestId('device').textContent()).not.toBe(
    await p2.getByTestId('device').textContent(),
  );

  const pushed: string[] = [];
  context.on('request', (req) => {
    if (req.method() === 'POST' && req.url().endsWith('/api/sync')) {
      const ops = (req.postDataJSON() as { ops: { opId: string }[] }).ops;
      pushed.push(...ops.map((o) => o.opId));
    }
  });
  await quickAdd(p1, 'Tab one task');
  await expect(row(p2, 'Tab one task')).toBeVisible();
  await rename(p2, 'Tab one task', 'Renamed in tab two');
  await expect(row(p1, 'Renamed in tab two')).toBeVisible();
  await expect(p1.getByTestId('pending')).toHaveText('0', { timeout: 15_000 });
  await expect(p2.getByTestId('pending')).toHaveText('0', { timeout: 15_000 });
  await expect(p1.getByTestId('sync-status')).toHaveText(SYNCED);
  await expect(p2.getByTestId('sync-status')).toHaveText(SYNCED);
  expect(pushed.length).toBe(2);
  expect(new Set(pushed).size).toBe(pushed.length); // no op was sent twice
  expect(await titles(server)).toContain('Renamed in tab two');
});

test('8. expired session: edits queue, then sync after signing in again', async ({
  device,
  server,
}) => {
  const { page } = await device();
  await expireSession(page); // the session ends
  await quickAdd(page, 'Written while signed out');
  await rename(page, 'Written while signed out', 'Written while signed out 2');
  await page.getByTestId('sync-now').click();
  await expect(page.getByTestId('sync-status')).toHaveText('Signed out · changes kept locally');
  await expect(page.getByTestId('pending')).toHaveText('2');
  expect(await titles(server)).not.toContain('Written while signed out 2');

  // "Log in again" opens Log in for this account (server and username fixed), keeping the app usable.
  await page.getByRole('link', { name: /Log in again/ }).click();
  await expect(page).toHaveURL(/\/login\?next=/);
  await expect(page.getByRole('heading', { level: 1, name: 'Welcome back' })).toBeVisible();
  await expect(page.getByLabel('Username')).toHaveValue(ADMIN);
  await expect(page.getByLabel('Username')).toHaveAttribute('readonly', '');
  const field = page.getByLabel('Password', { exact: true });
  await field.fill('wrong');
  await field.press('Enter');
  await expect(page.getByText('Wrong username or password.')).toBeVisible();
  await field.fill(PASSWORD);
  await field.press('Enter');
  // back where the user was, and the queued edits sync
  await expect(page).toHaveURL(/\/dev\/data/);
  await expect(page.getByTestId('sync-status')).toHaveText(SYNCED, { timeout: 15_000 });
  await expect(page.getByTestId('pending')).toHaveText('0');
  expect(await titles(server)).toContain('Written while signed out 2');
});

test('6b. complete, undo, complete again leaves exactly one live successor on the server', async ({
  device,
  server,
}) => {
  const { page } = await device();
  await page.getByTestId('repeat-input').fill('Undo cycle');
  await page.getByTestId('repeat-submit').click();
  await settle(page);
  await row(page, 'Undo cycle').getByTestId('toggle-done').click();
  await expect(row(page, 'Undo cycle')).toHaveCount(2);
  await settle(page);
  await page.getByTestId('undo').click(); // sent already: inverse ops
  await expect(row(page, 'Undo cycle')).toHaveCount(1);
  await settle(page);
  expect((await server.tasks()).filter((t) => t.title === 'Undo cycle')).toHaveLength(1);
  await row(page, 'Undo cycle').getByTestId('toggle-done').click();
  await expect(row(page, 'Undo cycle')).toHaveCount(2);
  await settle(page);
  const all = (await server.tasks()).filter((t) => t.title === 'Undo cycle');
  expect(all.filter((t) => t.done)).toHaveLength(1);
  expect(all.filter((t) => !t.done)).toHaveLength(1);
  expect(all.filter((t) => t.repeatOf !== null)).toHaveLength(1);
});

test('9. pending ops survive an offline reload and then sync', async ({ device, server }) => {
  const { page, context } = await device();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload(); // the service worker now controls the page
  await expect(page.getByTestId('sync-status')).toHaveText(SYNCED);
  await context.setOffline(true);
  await quickAdd(page, 'Survives reload one');
  await quickAdd(page, 'Survives reload two');
  await expect(page.getByTestId('pending')).toHaveText('2');
  await page.reload();
  await expect(row(page, 'Survives reload one')).toBeVisible();
  await expect(row(page, 'Survives reload two')).toBeVisible();
  await expect(page.getByTestId('pending')).toHaveText('2');
  await expect(page.getByTestId('sync-status')).toHaveText('Offline · 2 changes saved locally');
  await context.setOffline(false);
  await expect(page.getByTestId('sync-status')).toHaveText(SYNCED, { timeout: 15_000 });
  await expect(page.getByTestId('pending')).toHaveText('0');
  const names = await titles(server);
  expect(names).toContain('Survives reload one');
  expect(names).toContain('Survives reload two');
});
