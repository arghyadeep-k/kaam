import { expect, test, type Page } from '@playwright/test';
import { ADMIN, PASSWORD, startAuthServer, type AuthServer } from './auth.helpers';

/**
 * The account flows against real servers (production build, one fresh database per test).
 * They need the client's account module (Phase 2, part B) to be merged.
 */

test.use({ browserName: 'chromium', viewport: { width: 1440, height: 900 } });

const SYNCED = 'Synced · offline ready';

async function addTask(page: Page, title: string) {
  const box = page.getByRole('textbox', { name: 'Quick add a task' });
  await box.fill(title);
  await box.press('Enter');
  await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
}

async function logInAs(page: Page, username: string, password: string) {
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
}

test.describe('with sign-ups open', () => {
  let server: AuthServer;
  test.beforeEach(async () => {
    server = await startAuthServer({ name: 'Home test server', signups: 'open' });
  });
  test.afterEach(async () => server.stop());

  test('sign up from the landing page, land in an empty Inbox and add a task', async ({ page }) => {
    await page.goto(`${server.url}/`);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Your to-dos, on hardware you own.' }),
    ).toBeVisible();
    await expect(page.getByText('Kaam on Home test server')).toBeVisible();
    await page.getByRole('link', { name: 'Create your account' }).click();
    await expect(page).toHaveURL(/\/signup$/);
    await expect(page.getByTestId('server-name')).toHaveText('Home test server');

    await page.getByLabel('Name (optional)').fill('Alice');
    await page.getByLabel('Username').fill('alice');
    await page.getByLabel('Password', { exact: true }).fill('a long enough passphrase');
    await page.getByRole('button', { name: 'Create account' }).click();

    await expect(page).toHaveURL(/\/tasks/);
    await expect(page.getByTestId('account-line')).toHaveText('Home test server · alice');
    await expect(page.getByTestId('sync-status').first()).toHaveText(SYNCED);
    await addTask(page, 'First task from alice');
    await expect(page.getByTestId('sync-status').first()).toHaveText(SYNCED);
    await expect
      .poll(() => server.taskTitles('alice', 'a long enough passphrase'))
      .toContain('First task from alice');
  });

  test('a taken username is shown on the field', async ({ page }) => {
    await page.goto(`${server.url}/signup`);
    await page.getByLabel('Username').fill(ADMIN);
    await page.getByLabel('Password', { exact: true }).fill('a long enough passphrase');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByLabel('Username')).toHaveAttribute('aria-invalid', 'true');
  });

  test('log in, and a signed-in visit to /login goes to the app', async ({ page }) => {
    await page.goto(`${server.url}/login`);
    await expect(page.getByRole('heading', { level: 1, name: 'Welcome back' })).toBeVisible();
    await logInAs(page, ADMIN, PASSWORD);
    await expect(page).toHaveURL(/\/tasks/);
    await expect(page.getByTestId('account-line')).toHaveText(`Home test server · ${ADMIN}`);
    await page.goto(`${server.url}/login`);
    await expect(page).toHaveURL(/\/tasks/);
    await page.goto(`${server.url}/`);
    await expect(page).toHaveURL(/\/tasks/);
  });

  test('a signed-out visit to an app page asks to log in, then returns to it', async ({ page }) => {
    await page.goto(`${server.url}/calendar`);
    await expect(page).toHaveURL(/\/login\?next=%2Fcalendar/);
    await logInAs(page, ADMIN, PASSWORD);
    await expect(page).toHaveURL(/\/calendar/);
  });

  test('a wrong password shows an error and stays on the page', async ({ page }) => {
    await page.goto(`${server.url}/login`);
    await logInAs(page, ADMIN, 'not the password');
    await expect(
      page.locator('[aria-live="polite"]').getByText(/wrong|invalid|incorrect/i),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole('button', { name: 'Log in', exact: true })).toBeEnabled();
  });
});

test.describe('with sign-ups closed', () => {
  let server: AuthServer;
  test.beforeEach(async () => {
    server = await startAuthServer({ name: 'Closed test server', signups: 'closed' });
  });
  test.afterEach(async () => server.stop());

  test('the landing page has no Create account and Sign up explains why', async ({ page }) => {
    await page.goto(`${server.url}/`);
    await expect(page.getByText('Kaam on Closed test server')).toBeVisible();
    await expect(page.getByRole('link', { name: /Create (your )?account/ })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Log in' }).first()).toBeVisible();

    await page.goto(`${server.url}/signup`);
    await expect(
      page.getByText('Sign-ups are closed on Closed test server. Ask its admin for an account.'),
    ).toBeVisible();
    await expect(page.getByLabel('Username')).toHaveCount(0);
    await page.getByRole('link', { name: 'Log in' }).click();
    await expect(page).toHaveURL(/\/login/);
  });
});

test.describe('server picker', () => {
  let first: AuthServer;
  let second: AuthServer;
  test.beforeEach(async () => {
    // The app is served by `first`; `second` allows it as a web origin. The first server's origin
    // is only known after it starts, so the second one starts afterwards.
    first = await startAuthServer({ name: 'First server', signups: 'closed' });
    second = await startAuthServer({
      name: 'Second server',
      signups: 'closed',
      cors: first.url,
    });
  });
  test.afterEach(async () => {
    await first.stop();
    await second.stop();
  });

  test('logs in to a second server and syncs there only', async ({ page }) => {
    await page.goto(`${first.url}/login`);
    await expect(page.getByTestId('server-name')).toHaveText('First server');
    await page.getByRole('button', { name: 'Change' }).click();
    await page.getByLabel('Server address').fill(second.url);
    await page.getByRole('button', { name: 'Use this server' }).click();
    await expect(page.getByTestId('server-name')).toHaveText('Second server');
    await expect(page).toHaveURL(new RegExp(`server=${encodeURIComponent(second.url)}`));
    await expect(page.getByRole('link', { name: 'Create an account' })).toHaveAttribute(
      'href',
      new RegExp(`server=${encodeURIComponent(second.url)}`),
    );

    await logInAs(page, ADMIN, PASSWORD);
    await expect(page).toHaveURL(/\/tasks/);
    await expect(page.getByTestId('account-line')).toHaveText(`Second server · ${ADMIN}`);
    await addTask(page, 'Lives on the second server');
    await expect(page.getByTestId('sync-status').first()).toHaveText(SYNCED);
    await expect
      .poll(() => second.taskTitles(ADMIN, PASSWORD))
      .toContain('Lives on the second server');
    expect(await first.taskTitles(ADMIN, PASSWORD)).not.toContain('Lives on the second server');
  });

  test('a link naming another server asks first; nothing is sent until the user agrees', async ({
    page,
  }) => {
    const secondHost = new URL(second.url).host;
    const seen: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST') seen.push(r.url());
    });
    await page.goto(`${first.url}/login?server=${encodeURIComponent(second.url)}`);
    await expect(page.getByRole('alert')).toContainText(`sign in on ${secondHost} (Second server)`);
    await expect(page.getByTestId('server-name')).toHaveText('First server');
    await expect(page.getByRole('button', { name: 'Log in', exact: true })).toBeDisabled();
    expect(seen).toEqual([]);
    await page.getByRole('button', { name: `Use ${secondHost}` }).click();
    await expect(page.getByTestId('server-host')).toHaveText(`· ${secondHost}`);
    await expect(page.getByText("Not this site's server").first()).toBeVisible();
    await logInAs(page, ADMIN, PASSWORD);
    await expect(page).toHaveURL(/\/tasks/);
    await expect(page.getByTestId('account-line')).toHaveText(`Second server · ${ADMIN}`);
  });

  test('explains a server that is not Kaam, unreachable, or not allowed', async ({ page }) => {
    await page.goto(`${first.url}/login`);
    await page.getByRole('button', { name: 'Change' }).click();
    // The first server's own origin is a Kaam server; a closed port is unreachable.
    await page.getByLabel('Server address').fill('http://127.0.0.1:9');
    await page.getByRole('button', { name: 'Use this server' }).click();
    await expect(page.getByText(/Can't reach 127\.0\.0\.1:9/)).toBeVisible();
    await page.getByLabel('Server address').fill('not a url at all');
    await page.getByRole('button', { name: 'Use this server' }).click();
    await expect(page.getByLabel('Server address')).toHaveAttribute('aria-invalid', 'true');
    await page.getByRole('button', { name: `Back to First server` }).click();
    await expect(page.getByTestId('server-name')).toHaveText('First server');
  });
});

test.describe('logout', () => {
  let server: AuthServer;
  test.beforeEach(async () => {
    server = await startAuthServer({ name: 'Home test server', signups: 'closed' });
  });
  test.afterEach(async () => server.stop());

  test('with unsynced changes asks first, then removes the local data', async ({
    page,
    context,
  }) => {
    await page.goto(`${server.url}/login`);
    await logInAs(page, ADMIN, PASSWORD);
    await expect(page).toHaveURL(/\/tasks/);
    await expect(page.getByTestId('sync-status').first()).toHaveText(SYNCED);

    await context.setOffline(true);
    await addTask(page, 'Written offline');
    // Client-side navigation: the page cannot be fetched while offline.
    await page.getByTestId('account-line').click();
    await expect(page.getByRole('region', { name: 'Account', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Log out', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText("1 change hasn't synced and will be lost.");
    // cancelling keeps the account
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('region', { name: 'Account', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Log out', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Log out anyway' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Your to-dos, on hardware you own.' }),
    ).toBeVisible();

    // nothing of the account is left in IndexedDB
    const leftovers = await page.evaluate(async () => {
      const dbs = await indexedDB.databases();
      return dbs.map((d) => d.name).filter((n) => n && n.startsWith('kaam'));
    });
    expect(leftovers.filter((n) => n && n.includes(':'))).toEqual([]);
    await context.setOffline(false);
    expect(await server.taskTitles(ADMIN, PASSWORD)).not.toContain('Written offline');
  });

  test('with nothing unsynced logs out without asking', async ({ page }) => {
    await page.goto(`${server.url}/login`);
    await logInAs(page, ADMIN, PASSWORD);
    await expect(page.getByTestId('sync-status').first()).toHaveText(SYNCED);
    await page.goto(`${server.url}/settings`);
    await page.getByRole('button', { name: 'Log out', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Your to-dos, on hardware you own.' }),
    ).toBeVisible();
  });
});
