import { SYNCED, expect, test } from './fixtures';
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
  await expect(page.getByRole('region', { name: 'This week' })).toContainText('Call plumber');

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
  await panel.getByRole('button', { name: /Edit title/ }).click();
  await panel.getByRole('textbox', { name: 'Task title' }).fill('Pay electric bill (Dec)');
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('heading', { level: 2 })).toContainText('Pay electric bill (Dec)');

  // due date
  await panel.getByLabel('Due', { exact: true }).fill('2026-12-22');
  await expect(panel.getByText('Tue, Dec 22')).toBeVisible();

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
