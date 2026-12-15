import { SYNCED, expect, expireSession, test } from './fixtures';
import type { Page } from '@playwright/test';

/** Opens a desktop route on a device whose data has already synced from the seeded server. */
async function openApp(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByTestId('sync-status').first()).toHaveText(SYNCED);
}

const taskRow = (page: Page, title: string) =>
  page
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: title, exact: true }) });

test('quick-add of the design sample line', async ({ device, server }) => {
  const { page } = await device();
  await openApp(page, '/tasks');
  const input = page.getByRole('textbox', { name: 'Quick add a task' });
  await expect(input).toHaveAttribute(
    'placeholder',
    'Add a task. Try: Call plumber fri 9am #home ^Personal',
  );
  await input.fill('Call plumber fri 9am #home ^Personal');
  const preview = page.getByRole('list', { name: 'Parsed from your text' });
  await expect(preview).toContainText('9:00 AM');
  await expect(preview).toContainText('#home');
  await expect(preview).toContainText('Personal');
  await input.press('Enter');
  await expect(input).toHaveValue('');
  const row = taskRow(page, 'Call plumber');
  await expect(row).toBeVisible();
  await expect(row).toContainText('Personal');
  await expect(row).toContainText('home');
  await expect(page.getByRole('list', { name: 'This week tasks' })).toContainText('Call plumber');

  await expect
    .poll(async () => (await server.tasks()).find((t) => t.title === 'Call plumber')?.tags)
    .toEqual(['home']);
  const t = (await server.tasks()).find((x) => x.title === 'Call plumber');
  expect(t?.list).toBe('Personal');
  expect(t?.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});

test('tag filter Any / All and Clear', async ({ device }) => {
  const { page } = await device();
  await openApp(page, '/tasks');
  await page.getByRole('button', { name: '#homelab' }).first().click();
  await page.getByRole('button', { name: '#urgent' }).first().click();
  await expect(page).toHaveURL(/tags=/);
  await expect(page.getByText(/Showing \d+ of \d+ tasks tagged #homelab or #urgent/)).toBeVisible();
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect(page).toHaveURL(/mode=all/);
  await expect(page.getByText(/tagged #homelab and #urgent/)).toBeVisible();
  await expect(taskRow(page, 'Renew TLS certs on the reverse proxy')).toBeVisible();
  await expect(taskRow(page, 'Pay electric bill')).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(page).not.toHaveURL(/tags=/);
  await expect(page.getByText(/\d+ tasks · \d+ open/)).toBeVisible();
  // an impossible combination shows the empty state copy
  await page.getByRole('button', { name: '#work' }).first().click();
  await page.getByRole('button', { name: '#bills' }).first().click();
  await expect(page.getByText('No tasks match this filter')).toBeVisible();
  await expect(
    page.getByText('Switch to Any, pick another list, or clear the tags.'),
  ).toBeVisible();
});

test('edit a task in the details panel and keep the edits across a reload and another device', async ({
  device,
  server,
}) => {
  const { page } = await device();
  await openApp(page, '/tasks');
  await page.getByRole('button', { name: 'Pay electric bill', exact: true }).click();
  await expect(page).toHaveURL(/sel=/);
  const panel = page.getByRole('complementary', { name: 'Task details' });
  await expect(panel.getByRole('heading', { level: 2 })).toContainText('Pay electric bill');

  // title
  await panel.getByRole('heading', { level: 2 }).click();
  await panel.getByRole('textbox', { name: 'Task title' }).fill('Pay electric bill (Dec)');
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('heading', { level: 2 })).toContainText('Pay electric bill (Dec)');

  // due date
  await panel.getByRole('button', { name: /^Due:/ }).click();
  await page.getByRole('dialog', { name: 'Due date' }).getByLabel('Date').fill('2026-12-22');
  await page
    .getByRole('dialog', { name: 'Due date' })
    .getByRole('button', { name: 'Save' })
    .click();
  await expect(panel.getByRole('button', { name: /^Due: Tue, Dec 22/ })).toBeVisible();

  // tag
  await panel.getByRole('button', { name: '+ Add tag' }).click();
  await panel.getByRole('combobox', { name: 'New tag name' }).fill('finance');
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('button', { name: 'Remove tag finance' })).toBeVisible();

  // notes (autosave) and a subtask
  await panel.getByRole('button', { name: 'Notes' }).click();
  await panel.getByRole('textbox', { name: 'Notes' }).fill('Account **1234**');
  await panel.getByRole('heading', { name: 'Tags' }).click(); // blur the notes: they save and render
  await expect(panel.getByTestId('notes-rendered').locator('strong')).toHaveText('1234');
  await panel.getByRole('button', { name: '+ Add subtask' }).click();
  await page.getByRole('textbox', { name: 'New subtask' }).fill('Find the paper bill');
  await page.keyboard.press('Enter');
  await expect(panel.getByText('Find the paper bill')).toBeVisible();
  await expect(panel.getByText('0 of 1')).toBeVisible();
  await page.getByRole('textbox', { name: 'New subtask' }).press('Escape');

  // reload: still there on this device
  await expect
    .poll(async () => (await server.tasks()).find((t) => t.title === 'Pay electric bill (Dec)'))
    .toBeTruthy();
  await page.reload();
  await expect(page.getByTestId('sync-status').first()).toHaveText(SYNCED);
  const after = page.getByRole('complementary', { name: 'Task details' });
  await expect(after.getByRole('heading', { level: 2 })).toContainText('Pay electric bill (Dec)');
  await expect(after.getByText('Tue, Dec 22')).toBeVisible();
  await expect(after.getByRole('button', { name: 'Remove tag finance' })).toBeVisible();
  await expect(after.getByText('Find the paper bill')).toBeVisible();
  await expect(after.getByTestId('notes-rendered').locator('strong')).toHaveText('1234');

  // the server has the edits
  const saved = (await server.tasks()).find((t) => t.title === 'Pay electric bill (Dec)');
  expect(saved?.dueDate).toBe('2026-12-22');
  expect(saved?.tags).toContain('finance');
});

test('complete a task and undo it', async ({ device }) => {
  const { page } = await device();
  await openApp(page, '/tasks');
  const check = page.getByRole('checkbox', { name: 'Mark done: Pick up dry cleaning' });
  await check.click();
  await expect(
    page.getByRole('checkbox', { name: 'Mark not done: Pick up dry cleaning' }),
  ).toBeChecked();
  await page.keyboard.press('Control+z');
  await expect(
    page.getByRole('checkbox', { name: 'Mark done: Pick up dry cleaning' }),
  ).not.toBeChecked();
  await expect(page.getByRole('status').filter({ hasText: 'Undone' })).toBeVisible();
});

test('Show completed off: a completed task lingers struck through, then goes; on, it is back', async ({
  device,
}) => {
  const { page } = await device();
  await openApp(page, '/tasks');
  const title = 'Pick up dry cleaning';
  const row = taskRow(page, title);
  await expect(page.getByRole('checkbox', { name: 'Show completed' })).not.toBeChecked();
  await row.getByRole('checkbox', { name: `Mark done: ${title}` }).click();
  // Still there, struck through, with an Undo toast.
  await expect(row.getByRole('checkbox', { name: `Mark not done: ${title}` })).toBeChecked();
  await expect(row.getByRole('button', { name: title, exact: true })).toHaveCSS(
    'text-decoration-line',
    'line-through',
  );
  await expect(page.getByRole('status').filter({ hasText: 'Task completed' })).toBeVisible();
  // Gone after about two seconds.
  await expect(row).toHaveCount(1);
  await expect(row).toHaveCount(0, { timeout: 4000 });
  // Switch it on: the completed task is back, struck through.
  await page.getByRole('checkbox', { name: 'Show completed' }).click();
  await expect(page).toHaveURL(/done=1/);
  await expect(row).toBeVisible();
  await expect(row.getByRole('checkbox', { name: `Mark not done: ${title}` })).toBeChecked();
  await expect(row.getByRole('button', { name: title, exact: true })).toHaveCSS(
    'text-decoration-line',
    'line-through',
  );
});

test('delete asks first and Undo brings the task back', async ({ device }) => {
  const { page } = await device();
  await openApp(page, '/tasks');
  await page.getByRole('button', { name: 'Sort garage shelves', exact: true }).click();
  await page
    .getByRole('complementary', { name: 'Task details' })
    .getByRole('button', { name: 'Delete' })
    .click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(taskRow(page, 'Sort garage shelves')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(taskRow(page, 'Sort garage shelves')).toBeVisible();
});

test('keyboard shortcuts', async ({ device }) => {
  const { page } = await device();
  await openApp(page, '/tasks');
  // n focuses quick add; typing the letters of a shortcut inside it is plain text
  await page.keyboard.press('n');
  const quick = page.getByRole('textbox', { name: 'Quick add a task' });
  await expect(quick).toBeFocused();
  await page.keyboard.type('nj/x?');
  await expect(quick).toHaveValue('nj/x?');
  await quick.fill('');
  await quick.press('Escape');
  await page.locator('body').click({ position: { x: 700, y: 5 } });

  // / focuses search
  await page.keyboard.press('/');
  await expect(page.getByRole('searchbox', { name: 'Search tasks' })).toBeFocused();
  await page.keyboard.type('dry');
  await expect(page).toHaveURL(/q=dry/);
  await expect(taskRow(page, 'Pick up dry cleaning')).toBeVisible();
  await expect(taskRow(page, 'Pay electric bill')).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Search tasks' }).press('Escape');
  await expect(page).not.toHaveURL(/q=/);

  // j / k move the selection, x toggles done, Escape closes the panel
  await page.locator('body').click({ position: { x: 700, y: 5 } });
  await page.keyboard.press('j');
  await expect(page).toHaveURL(/sel=/);
  await page.keyboard.press('j');
  await page.keyboard.press('k');
  await expect(page.locator('[role="listitem"][aria-current="true"]')).toHaveCount(1);
  const current = page.locator('[role="listitem"][aria-current="true"]');
  await page.keyboard.press('x');
  await expect(current.getByRole('checkbox')).toBeChecked();
  await page.keyboard.press('x');
  await expect(current.getByRole('checkbox')).not.toBeChecked();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('[role="listitem"][aria-current="true"]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/sel=/);

  // ? lists the shortcuts
  await page.locator('body').click({ position: { x: 700, y: 5 } });
  await page.keyboard.press('Shift+?');
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Undo');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('sidebar lists: add, rename and delete a list, filter by list', async ({ device }) => {
  const { page } = await device();
  await openApp(page, '/tasks');
  const nav = page.getByRole('complementary', { name: 'Navigation' });
  await nav.getByRole('button', { name: 'New list' }).click();
  await page.getByRole('textbox', { name: 'New list name' }).fill('Errands run');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/view=list/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Errands run');

  await nav.getByRole('button', { name: 'Options for Errands run' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByRole('textbox', { name: 'Rename list Errands run' }).fill('Chores');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Chores');

  await nav.getByRole('link', { name: /^Personal/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Personal');
  // the Inbox cannot be deleted
  await expect(nav.getByRole('button', { name: 'Options for Inbox' })).toHaveCount(0);

  await nav.getByRole('button', { name: 'Options for Chores' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(nav.getByRole('link', { name: /^Chores/ })).toHaveCount(0);
});

test('quick-add: rapid entries with no delay between keys are all created, none merged', async ({
  device,
  server,
}) => {
  const { page } = await device();
  await openApp(page, '/tasks');
  const input = page.getByRole('textbox', { name: 'Quick add a task' });
  await input.click();
  const names = ['kilo', 'lima', 'mike', 'november', 'oscar', 'papa'];
  for (const t of names) {
    await page.keyboard.type(t, { delay: 0 });
    await page.keyboard.press('Enter');
  }
  await expect(input).toHaveValue('');
  await expect
    .poll(async () => (await server.tasks()).filter((t) => names.includes(t.title)).length)
    .toBe(names.length);
});

test('below 1128px the details open as a drawer that closes with Escape', async ({ device }) => {
  const { page } = await device();
  await page.setViewportSize({ width: 1024, height: 900 });
  await openApp(page, '/tasks');
  await page.getByRole('button', { name: 'Pay electric bill', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Task details' });
  await expect(drawer).toBeVisible();
  // (it slides in, so wait for it to settle)
  await expect
    .poll(async () => {
      const box = (await drawer.boundingBox())!;
      return [Math.round(box.x + box.width), Math.round(box.width)];
    })
    .toEqual([1024, 400]);
  // focus is inside it
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest('dialog[open]')))
    .toBe(true);
  await expect(drawer.getByRole('heading', { level: 2 })).toContainText('Pay electric bill');
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(page).not.toHaveURL(/sel=/);
  // and at 1200px it is the inline panel again
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.getByRole('button', { name: 'Pay electric bill', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Task details' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the task list is one Tab stop; arrows move inside it', async ({ device }) => {
  const { page } = await device();
  await openApp(page, '/tasks');
  const stops = await page.evaluate(
    () =>
      [...document.querySelectorAll('[role="listitem"] button')].filter(
        (b) => (b as HTMLElement).tabIndex === 0,
      ).length,
  );
  expect(stops).toBe(1);
  const first = page.getByRole('listitem').first().locator('button[id^="task-title-"]');
  await first.focus();
  await page.keyboard.press('ArrowDown');
  // focus moves on (a frame later), to exactly one other title button
  await expect(first).not.toBeFocused();
  await expect(page.locator('button[id^="task-title-"]:focus')).toHaveCount(1);
  // the roving stop followed the focus
  const stops2 = await page.evaluate(
    () =>
      [...document.querySelectorAll('[role="listitem"] button')].filter(
        (b) => (b as HTMLElement).tabIndex === 0,
      ).length,
  );
  expect(stops2).toBe(1);
});

test('the sidebar Today link carries no tags after Clear', async ({ device }) => {
  const { page } = await device();
  await openApp(page, '/tasks');
  const today = page
    .getByRole('navigation', { name: 'Views' })
    .getByRole('link', { name: /^Today/ });
  await page.getByRole('button', { name: '#homelab', exact: true }).click();
  await page.getByRole('button', { name: '#urgent', exact: true }).click();
  await expect(today).toHaveAttribute('href', /tags=homelab%2Curgent/);
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(today).not.toHaveAttribute('href', /tags/);
  await today.click();
  await expect(page).not.toHaveURL(/tags=/);
});

test('quick-add of a row below the fold: no scroll, a toast offers Show', async ({ device }) => {
  const { page } = await device();
  await openApp(page, '/tasks');
  const input = page.getByRole('textbox', { name: 'Quick add a task' });
  await input.fill('Zzz far away row');
  await input.press('Enter');
  const toast = page.getByRole('status').filter({ hasText: 'Added to No date' });
  await expect(toast).toBeVisible();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await expect(input).toBeInViewport();
  await toast.getByRole('button', { name: 'Show' }).click();
  await expect(
    page.getByRole('button', { name: 'Zzz far away row', exact: true }),
  ).toBeInViewport();
  await expect(page).toHaveURL(/sel=/);
});

test('ten fast j presses move ten rows, and End goes to the last task', async ({ device }) => {
  const { page } = await device();
  await openApp(page, '/tasks');
  await page.locator('main h1').click();
  for (let i = 0; i < 10; i++) await page.keyboard.press('j');
  const ids = await page.evaluate(() =>
    [...document.querySelectorAll('[role="listitem"]')].map((e) => e.getAttribute('data-task-id')),
  );
  await expect.poll(() => new URL(page.url()).searchParams.get('sel')).toBe(ids[9] ?? null);
  await page.locator('button[id^="task-title-"]:focus').press('End');
  await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toBeTruthy();
  const last = page.locator('[role="listitem"]').last();
  await expect(last).toBeInViewport();
});

test('Escape in a popover inside the drawer closes only the popover', async ({ device }) => {
  const { page } = await device();
  await page.setViewportSize({ width: 1024, height: 900 });
  await openApp(page, '/tasks');
  await page.getByRole('button', { name: 'Pay electric bill', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Task details' })
    .getByRole('button', { name: /^Due:/ })
    .click();
  await expect(page.getByRole('dialog', { name: 'Due date' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Due date' })).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Task details' })).toBeVisible();
  await expect(page).toHaveURL(/sel=/);
});

test('details rows match the artboard rhythm: 29px rows, 40px subtask pitch, List opens a popover', async ({
  device,
}) => {
  const { page } = await device();
  await openApp(page, '/tasks');
  await page
    .getByRole('button', { name: 'Renew TLS certs on the reverse proxy', exact: true })
    .click();
  const panel = page.getByRole('complementary', { name: 'Task details' });
  await expect(panel.getByRole('button', { name: /^Reminder:/ })).toBeVisible();
  const tops = await panel
    .locator('dl dd')
    .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(tops.slice(1).map((t, i) => t - tops[i]!)).toEqual([29, 29, 29]);
  const subs = await panel
    .locator('li')
    .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(subs.slice(1).map((t, i) => t - subs[i]!)).toEqual([40, 40]);
  await expect(panel.getByRole('combobox')).toHaveCount(0);
  await panel.getByRole('button', { name: /^List:/ }).click();
  await page
    .getByRole('dialog', { name: 'List' })
    .getByRole('combobox')
    .selectOption({ label: 'Work' });
  await page.getByRole('dialog', { name: 'List' }).getByRole('button', { name: 'Save' }).click();
  await expect(panel.getByRole('button', { name: 'List: Work' })).toBeVisible();
});

test('the signed-out status and Log in again link do not cover the details panel or take focus', async ({
  device,
}) => {
  const { page } = await device();
  await openApp(page, '/tasks');
  await page.getByRole('button', { name: 'Pay electric bill', exact: true }).click();
  const del = page
    .getByRole('complementary', { name: 'Task details' })
    .getByRole('button', { name: 'Delete', exact: true });
  await expect(del).toBeVisible();
  await expireSession(page);
  const input = page.getByRole('textbox', { name: 'Quick add a task' });
  await input.fill('signed out add');
  await input.press('Enter');
  const status = page.getByTestId('sync-status').first();
  await expect(status).toHaveText('Signed out · changes kept locally');
  const link = page.getByRole('link', { name: /Log in again/ });
  await expect(link).toBeVisible();
  const c = (await link.boundingBox())!;
  const d = (await del.boundingBox())!;
  const overlaps =
    c.x < d.x + d.width && c.x + c.width > d.x && c.y < d.y + d.height && c.y + c.height > d.y;
  expect(overlaps).toBe(false);
  await expect(del).toBeVisible();
  // nothing opened by itself: still on the app, and focus was not moved to the link
  await expect(page).toHaveURL(/\/tasks/);
  await expect(link).not.toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
