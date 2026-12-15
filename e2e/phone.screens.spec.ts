import type { BrowserContext, Locator, Page } from '@playwright/test';
import { SYNCED, expect, test, todayLocal, type ServerTask } from './phone.fixtures';

const rows = (page: Page) => page.getByTestId('task-row');
const rowOf = (page: Page, title: string) => rows(page).filter({ hasText: title }).first();

/** Waits for the outbox to drain, then polls the server for a task matching `pred`. */
async function serverTask(
  page: Page,
  server: { tasks(): Promise<ServerTask[]> },
  pred: (t: ServerTask) => boolean,
): Promise<ServerTask> {
  await page.goto('/today');
  await expect(page.getByTestId('sync-status')).toHaveText(SYNCED, { timeout: 20_000 });
  let found: ServerTask | undefined;
  await expect
    .poll(async () => (found = (await server.tasks()).find(pred)), { timeout: 20_000 })
    .toBeTruthy();
  return found as ServerTask;
}

test('Today: tag chips filter the list through the URL', async ({ phone }) => {
  const { page } = await phone();
  await expect(rowOf(page, 'Renew TLS certs')).toBeVisible();
  await expect(rowOf(page, 'Pick up dry cleaning')).toBeVisible();
  const chips = page.getByRole('group', { name: 'Filter by tag' });
  await chips.getByRole('button', { name: '#errands' }).click();
  await expect(page).toHaveURL(/\/today\?tags=errands/);
  await expect(rowOf(page, 'Pick up dry cleaning')).toBeVisible();
  await expect(rowOf(page, 'Oat milk')).toBeVisible();
  await expect(rowOf(page, 'Renew TLS certs')).toHaveCount(0);
  await chips.getByRole('button', { name: 'All' }).click();
  await expect(rowOf(page, 'Renew TLS certs')).toBeVisible();
  await expect(page).toHaveURL(/\/today$/);
});

test('Filter: pick homelab, "Show N tasks" equals the rows shown', async ({ phone }) => {
  const { page } = await phone();
  await page.getByRole('link', { name: 'Filter by tags and lists' }).click();
  await expect(page).toHaveURL(/\/filter/);
  await page.getByRole('button', { name: /^#homelab/ }).click();
  await expect(page).toHaveURL(/tags=homelab/);
  const show = page.getByRole('button', { name: /^Show \d+ tasks?$/ });
  await expect(show).toHaveText('Show 4 tasks');
  const n = Number(/\d+/.exec((await show.textContent()) ?? '')?.[0]);
  await show.click();
  // Not every homelab task is due this week, so the results open on the Lists tab.
  await expect(page).toHaveURL(/\/lists\?tags=homelab/);
  await expect(page.getByRole('heading', { name: 'Filtered tasks' })).toBeVisible();
  await expect(rows(page)).toHaveCount(n);
  await expect(rowOf(page, 'Try a new DNS blocklist')).toBeVisible();

  // With a tag whose tasks all fall in the Today window, the button goes to Today.
  await page.goto('/filter?tags=urgent');
  await expect(page.getByRole('button', { name: /^Show \d+ tasks?$/ })).toBeVisible();
  const m = Number(
    /\d+/.exec((await page.getByRole('button', { name: /^Show/ }).textContent()) ?? '')?.[0],
  );
  await page.getByRole('button', { name: /^Show/ }).click();
  await expect(page).toHaveURL(/\/today\?tags=urgent/);
  await expect(rows(page)).toHaveCount(m);
});

test('Filter: Save as list shows up in Lists and opens its tasks', async ({ phone }) => {
  const { page } = await phone();
  await page.goto('/filter?tags=homelab');
  await page.getByRole('button', { name: 'Save as list' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save as list' });
  await dialog.getByLabel('Name').fill('Lab work');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved “Lab work” to Lists')).toBeVisible();
  // The Filter screen has no tab bar; the toast links to Lists, as does the tab bar elsewhere.
  await page.getByRole('button', { name: 'View' }).click();
  await expect(page).toHaveURL(/\/lists$/);
  const link = page.getByRole('link', { name: /^Lab work/ });
  await expect(link).toBeVisible();
  await expect(link).toContainText('4');
  await link.click();
  await expect(page.getByRole('heading', { name: 'Lab work', level: 1 })).toBeVisible();
  await expect(rows(page)).toHaveCount(4);
});

test('Add sheet: add a task with a date from the FAB; it shows on the Calendar that day', async ({
  phone,
  server,
}) => {
  const { page } = await phone();
  const date = todayLocal(2);
  await page.getByRole('button', { name: 'Add task', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Add task' });
  await expect(sheet.getByLabel('New task')).toBeFocused();
  await sheet.getByLabel('New task').fill('Water the ferns #home');
  await sheet.locator('input[type="date"]').fill(date);
  await expect(sheet.getByText('#home')).toBeVisible();
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(sheet.getByText('Added “Water the ferns”')).toBeVisible();
  await expect(sheet.getByLabel('New task')).toHaveValue('');
  await sheet.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(sheet).toBeHidden();

  await page.getByRole('link', { name: 'Calendar' }).click();
  await page.goto(`/calendar?day=${date}`);
  await expect(page.getByText('Water the ferns')).toBeVisible();
  const t = await serverTask(page, server, (x) => x.title === 'Water the ferns');
  expect(t.dueDate).toBe(date);
  expect(t.tags).toContain('home');
});

test('Calendar: select a day, toggle done in the agenda sheet, the server agrees', async ({
  phone,
  server,
}) => {
  const { page } = await phone({ route: '/calendar' });
  const title = 'Reply to landlord about lease renewal';
  await expect(page.getByRole('heading', { level: 2 }).first()).toContainText('Today');
  const sheet = page.getByRole('region', { name: /^Tasks on / });
  await expect(sheet.getByText('3 open of 4')).toBeVisible();
  // Pick another day, then come back to today.
  const tomorrow = todayLocal(1);
  await page.goto(`/calendar?day=${tomorrow}`);
  await expect(sheet.getByText('Pick up dry cleaning')).toBeVisible();
  await expect(sheet.getByText(title)).toHaveCount(0);
  await page.goto('/calendar');
  await sheet.getByRole('checkbox', { name: `Mark done: ${title}` }).click();
  await expect(sheet.getByRole('checkbox', { name: `Mark not done: ${title}` })).toBeVisible();
  await expect(sheet.getByText('2 open of 4')).toBeVisible();
  const t = await serverTask(page, server, (x) => x.title === title && x.done);
  expect(t.done).toBe(true);
});

test('Task sheet: edits to title, tags and subtasks persist across a reload and sync', async ({
  phone,
  server,
}) => {
  const { page } = await phone();
  await rowOf(page, 'Reply to landlord')
    .getByRole('button', { name: /Reply to landlord/ })
    .click();
  const sheet = page.getByRole('dialog', { name: 'Task details' });
  await expect(sheet).toBeVisible();

  const title = sheet.getByRole('textbox', { name: 'Title' });
  await title.fill('Reply to the landlord');
  await title.blur();
  await sheet.getByRole('textbox', { name: 'Add tag' }).fill('lease');
  await sheet.getByRole('textbox', { name: 'Add tag' }).press('Enter');
  await expect(sheet.getByRole('button', { name: 'Remove tag #lease' })).toBeVisible();
  await sheet.getByRole('textbox', { name: 'Add subtask' }).fill('Find the lease PDF');
  await sheet.getByRole('textbox', { name: 'Add subtask' }).press('Enter');
  await expect(sheet.getByRole('textbox', { name: 'Subtask: Find the lease PDF' })).toBeVisible();
  await sheet.getByRole('textbox', { name: 'Notes' }).fill('Ask about **parking**');
  await sheet.getByRole('textbox', { name: 'Title' }).click(); // blur the notes: saved
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toBeHidden();
  await expect(rowOf(page, 'Reply to the landlord')).toBeVisible();

  await page.reload();
  await expect(page.getByTestId('sync-status')).toHaveText(SYNCED, { timeout: 20_000 });
  await rowOf(page, 'Reply to the landlord')
    .getByRole('button', { name: /Reply to the landlord/ })
    .click();
  const again = page.getByRole('dialog', { name: 'Task details' });
  await expect(again.getByRole('textbox', { name: 'Title' })).toHaveValue('Reply to the landlord');
  await expect(again.getByRole('button', { name: 'Remove tag #lease' })).toBeVisible();
  await expect(again.getByRole('textbox', { name: 'Subtask: Find the lease PDF' })).toBeVisible();
  await expect(again.getByTestId('notes-preview').locator('strong')).toHaveText('parking');

  const t = await serverTask(page, server, (x) => x.title === 'Reply to the landlord');
  expect(t.tags).toContain('lease');
});

test('Today: swipe left reveals Delete, with an Undo toast', async ({ phone, server }) => {
  const { page } = await phone();
  const row = rowOf(page, 'Pick up dry cleaning');
  await expect(row).toBeVisible();
  const box = (await row.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width - 40, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 90, y, { steps: 4 });
  await page.mouse.move(box.x + box.width - 160, y, { steps: 4 });
  await page.mouse.up();
  const del = page.getByRole('button', { name: 'Delete task: Pick up dry cleaning' });
  await expect(del).toBeVisible();
  await del.click();
  await expect(rowOf(page, 'Pick up dry cleaning')).toHaveCount(0);
  const toast = page.getByRole('status').filter({ hasText: 'Task deleted' });
  await expect(toast).toContainText('Task deleted');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(rowOf(page, 'Pick up dry cleaning')).toBeVisible();
  void server;
});

async function swipeRight(page: Page, context: BrowserContext, row: Locator) {
  const box = (await row.boundingBox())!;
  const y = box.y + box.height / 2;
  const cdp = await context.newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  await touch('touchStart', box.x + 40);
  for (let x = 60; x <= 200; x += 20) await touch('touchMove', box.x + x);
  await touch('touchEnd', box.x + 200);
}

test('Today: a real touch swipe right toggles done', async ({ phone, server }) => {
  const { page, context } = await phone();
  const title = 'Oat milk, coffee beans, eggs';
  const row = rowOf(page, title);
  await expect(row.getByRole('checkbox', { name: `Mark done: ${title}` })).toBeVisible();
  await swipeRight(page, context, row);
  await expect(row.getByRole('checkbox', { name: `Mark not done: ${title}` })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Task completed' })).toBeVisible();
  const t = await serverTask(page, server, (x) => x.title === title && x.done);
  expect(t.done).toBe(true);
});

test('Today: a completed task lingers struck through, then goes; Show completed brings it back', async ({
  phone,
}) => {
  const { page } = await phone();
  const title = 'Oat milk, coffee beans, eggs';
  const row = rowOf(page, title);
  await row.getByRole('checkbox', { name: `Mark done: ${title}` }).click();
  await expect(row.getByRole('checkbox', { name: `Mark not done: ${title}` })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Task completed' })).toBeVisible();
  await expect(rows(page).filter({ hasText: title })).toHaveCount(0, { timeout: 4000 });
  await page.goto('/today?done=1');
  await expect(row.getByRole('checkbox', { name: `Mark not done: ${title}` })).toBeVisible();
});

test('Today: a swipe right offers Undo, like desktop', async ({ phone }) => {
  const { page, context } = await phone();
  const title = 'Oat milk, coffee beans, eggs';
  const row = rowOf(page, title);
  await expect(row.getByRole('checkbox', { name: `Mark done: ${title}` })).toBeVisible();
  await swipeRight(page, context, row);
  const toast = page.getByRole('status').filter({ hasText: 'Task completed' });
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(row.getByRole('checkbox', { name: `Mark done: ${title}` })).toBeVisible();
});

test('Add sheet: fast entries are all created, and a preset tap keeps the keyboard up', async ({
  phone,
  server,
}) => {
  const { page } = await phone();
  await page.getByRole('button', { name: 'Add task' }).click();
  const input = page.getByLabel('New task');
  await expect(input).toBeFocused();
  for (const t of ['rapid-one', 'rapid-two', 'rapid-three']) {
    await page.keyboard.type(t, { delay: 0 });
    await page.keyboard.press('Enter');
  }
  await page.getByRole('button', { name: 'Tomorrow', exact: true }).click();
  // focus stays in the text field after a preset
  await expect(input).toBeFocused();
  await expect(page.getByRole('button', { name: 'Tomorrow', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.keyboard.type('rapid-four');
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => (await server.tasks()).filter((t) => t.title.startsWith('rapid-')).length)
    .toBe(4);
  const titles = (await server.tasks()).map((t) => t.title);
  for (const t of ['rapid-one', 'rapid-two', 'rapid-three', 'rapid-four']) {
    expect(titles).toContain(t);
  }
  // the parsed preview is a real list
  await page.keyboard.type('Water plants fri #home');
  await expect(page.getByRole('list', { name: 'Parsed from your text' })).toBeVisible();
  await expect(
    page.getByRole('list', { name: 'Parsed from your text' }).getByRole('listitem'),
  ).not.toHaveCount(0);
});

test('Lists tab keeps the filter query', async ({ phone }) => {
  const { page } = await phone();
  await page.getByRole('button', { name: '#homelab', exact: true }).click();
  const lists = page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Lists' });
  await expect(lists).toHaveAttribute('href', '/lists?tags=homelab');
  await lists.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Filtered tasks' })).toBeVisible();
});

test('Tags tab: rename a tag and the new name reaches the server', async ({ phone, server }) => {
  const { page } = await phone({ route: '/tags' });
  await page.getByRole('link', { name: 'Tags', exact: true }).click();
  await page.getByRole('button', { name: 'Edit #errands' }).click();
  const sheet = page.getByRole('dialog', { name: 'Edit #errands' });
  await sheet.getByLabel('Name').fill('chores');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('link', { name: /^#chores/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /^#errands/ })).toHaveCount(0);
  await page.getByRole('link', { name: /^#chores/ }).click();
  await expect(page).toHaveURL(/\/today\?tags=chores/);
  await expect(rowOf(page, 'Pick up dry cleaning')).toBeVisible();
  const t = await serverTask(page, server, (x) => x.title === 'Pick up dry cleaning');
  expect(t.tags).toContain('chores');
});

test('sheets close on Escape and return focus to the opener', async ({ phone }) => {
  const { page } = await phone();
  const fab = page.getByRole('button', { name: 'Add task', exact: true });
  await fab.click();
  const sheet = page.getByRole('dialog', { name: 'Add task' });
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(fab).toBeFocused();
  await rowOf(page, 'Pay electric bill')
    .getByRole('button', { name: /Pay electric bill/ })
    .click();
  await expect(page.getByRole('dialog', { name: 'Task details' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Task details' })).toBeHidden();
});

test('works at 320px wide without horizontal scroll', async ({ phone }) => {
  const { page } = await phone();
  await page.setViewportSize({ width: 320, height: 640 });
  for (const route of ['/today', '/calendar', '/filter', '/lists', '/tags']) {
    await page.goto(route);
    await expect(page.locator('h1').first()).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, route).toBeLessThanOrEqual(0);
  }
});
