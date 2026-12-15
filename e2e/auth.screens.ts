import { expect, type Screen } from './auth.harness';

const server = (page: Parameters<Screen['ready']>[0]) => page.getByTestId('server-name');

/** The states of the auth screens that the screenshot and axe specs visit. */
export const SCREENS: Screen[] = [
  {
    name: 'landing',
    path: '/',
    ready: async (page) => {
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByText('Kaam on home.lan')).toBeVisible();
    },
  },
  {
    name: 'landing-closed',
    path: '/',
    cfg: { signups: 'closed' },
    ready: async (page) => {
      await expect(page.getByText('Kaam on home.lan')).toBeVisible();
      await expect(page.getByRole('link', { name: /Create (your )?account/ })).toHaveCount(0);
    },
  },
  {
    name: 'login',
    path: '/login',
    ready: async (page) => expect(server(page)).toHaveText('home.lan'),
  },
  {
    name: 'login-forgot',
    path: '/login',
    ready: async (page) => expect(server(page)).toHaveText('home.lan'),
    prepare: async (page) => {
      await page.getByRole('button', { name: 'Forgot password?' }).click();
      await page.getByRole('button', { name: 'Show password' }).click();
      await page.getByLabel('Username').fill('arghya');
      await page.getByLabel('Password', { exact: true }).fill('hunter2 hunter2');
    },
  },
  {
    name: 'login-picker',
    path: '/login',
    ready: async (page) => expect(server(page)).toHaveText('home.lan'),
    prepare: async (page) => {
      await page.getByRole('button', { name: 'Change' }).click();
      await expect(page.getByLabel('Server address')).toBeFocused();
    },
  },
  {
    name: 'login-picker-error',
    path: '/login',
    ready: async (page) => expect(server(page)).toHaveText('home.lan'),
    prepare: async (page) => {
      await page.getByRole('button', { name: 'Change' }).click();
      await page.getByLabel('Server address').fill('down.example.com');
      await page.getByRole('button', { name: 'Use this server' }).click();
      await expect(page.getByText(/Can't reach down\.example\.com/)).toBeVisible();
    },
  },
  {
    name: 'login-error',
    path: '/login',
    ready: async (page) => expect(server(page)).toHaveText('home.lan'),
    prepare: async (page) => {
      await page.getByLabel('Username').fill('arghya');
      await page.getByLabel('Password', { exact: true }).fill('wrong');
      await page.getByRole('button', { name: 'Log in', exact: true }).click();
      await expect(page.getByText('Wrong username or password.')).toBeVisible();
    },
  },
  {
    name: 'login-other-server',
    path: '/login?server=https%3A%2F%2Fnotes.example.com',
    cfg: { trusted: ['https://notes.example.com'] },
    ready: async (page) => expect(server(page)).toHaveText('Notes server'),
  },
  {
    name: 'login-link-confirm',
    path: '/login?server=https%3A%2F%2Fnotes.example.com',
    ready: async (page) =>
      expect(page.getByRole('alert')).toContainText('notes.example.com (Notes server)'),
  },
  {
    name: 'signup',
    path: '/signup',
    ready: async (page) => expect(server(page)).toHaveText('home.lan'),
  },
  {
    name: 'signup-errors',
    path: '/signup',
    ready: async (page) => expect(server(page)).toHaveText('home.lan'),
    prepare: async (page) => {
      await page.getByLabel('Username').fill('a');
      await page.getByLabel('Password', { exact: true }).fill('short');
      await page.getByRole('button', { name: 'Create account' }).click();
      await expect(page.getByText('Use 12 or more characters.').first()).toBeVisible();
    },
  },
  {
    name: 'signup-closed',
    path: '/signup',
    cfg: { signups: 'closed' },
    ready: async (page) => expect(page.getByText(/Sign-ups are closed on home\.lan/)).toBeVisible(),
  },
  {
    name: 'relogin',
    path: '/login?next=%2Ftasks',
    cfg: { as: 'expired' },
    ready: async (page) => expect(page.getByLabel('Username')).toHaveValue('arghya'),
  },
  {
    name: 'settings-account',
    path: '/settings',
    cfg: { as: 'signed-in' },
    ready: async (page) => {
      await expect(page.getByRole('region', { name: 'Account', exact: true })).toBeVisible();
      await expect(page.getByText('Safari on iPhone')).toBeVisible();
    },
  },
  {
    name: 'settings-delete',
    path: '/settings',
    cfg: { as: 'signed-in' },
    ready: async (page) =>
      expect(page.getByRole('region', { name: 'Delete account' })).toBeVisible(),
    prepare: async (page) => {
      await page.getByRole('button', { name: 'Delete account…' }).click();
      await page.getByLabel('Type arghya to confirm').fill('arghya');
    },
  },
  {
    name: 'settings-logout-confirm',
    path: '/settings',
    cfg: { as: 'signed-in', unsynced: 3 },
    ready: async (page) =>
      expect(page.getByRole('region', { name: 'Account', exact: true })).toBeVisible(),
    prepare: async (page) => {
      await page.getByRole('button', { name: 'Log out', exact: true }).click();
      await expect(page.getByRole('dialog')).toContainText("3 changes haven't synced");
    },
  },
];
