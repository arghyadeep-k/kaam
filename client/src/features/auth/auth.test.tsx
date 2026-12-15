import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthError, type ProbeFailure } from '../../data/account';
import { FAKE_ACCOUNT, fake } from '../../test-stubs/fakeAccount';
import { LandingPage } from './LandingPage';
import { LoginPage } from './LoginPage';
import { SignupPage } from './SignupPage';
import { renderAt } from './testUtils';

vi.mock('../../data/account', async () =>
  (await import('../../test-stubs/fakeAccount')).fakeAccountModule(),
);

beforeEach(() => {
  fake.reset();
  fake.signedOut();
});
afterEach(() => vi.restoreAllMocks());

const GOOD_PASSWORD = 'correct horse battery';

describe('LandingPage', () => {
  it('shows Create account everywhere while sign-ups are open', async () => {
    renderAt(<LandingPage />, '/', '/');
    expect(await screen.findByText('Kaam on Home server')).toBeInTheDocument();
    for (const link of screen.getAllByRole('link', { name: 'Create account' })) {
      expect(link).toHaveAttribute('href', '/signup');
    }
    expect(screen.getAllByRole('link', { name: 'Create account' })).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Create your account' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Log in' }).length).toBeGreaterThanOrEqual(2);
    expect(fake.fns.probeServer).toHaveBeenCalledTimes(1);
    expect(fake.fns.probeServer).toHaveBeenCalledWith('http://localhost:8787');
  });

  it('shows Create account while the server has not answered yet', () => {
    fake.fns.probeServer.mockImplementation(() => new Promise(() => undefined));
    renderAt(<LandingPage />, '/', '/');
    expect(screen.getByRole('link', { name: 'Create your account' })).toBeInTheDocument();
    expect(screen.getByText('Kaam on localhost:8787')).toBeInTheDocument();
  });

  it('hides every Create account button when sign-ups are closed', async () => {
    fake.fns.probeServer.mockResolvedValue(fake.probeOk({ signups: 'closed' }));
    renderAt(<LandingPage />, '/', '/');
    await screen.findByText('Kaam on Home server');
    expect(screen.queryByRole('link', { name: /Create (your )?account/ })).toBeNull();
    expect(screen.getAllByRole('link', { name: 'Log in' }).length).toBeGreaterThanOrEqual(2);
  });

  it('says there are no accounts yet when the server needs setup', async () => {
    fake.fns.probeServer.mockResolvedValue(
      fake.probeOk({ signups: 'closed', setupRequired: true }),
    );
    renderAt(<LandingPage />, '/', '/');
    expect(await screen.findByText(/This server has no accounts yet/)).toHaveTextContent(
      'see the README',
    );
    expect(screen.queryByRole('link', { name: /Create (your )?account/ })).toBeNull();
  });

  it('keeps the decorative preview out of the accessibility tree and has one h1', async () => {
    const { container } = renderAt(<LandingPage />, '/', '/');
    await screen.findByText('Kaam on Home server');
    expect(container.querySelector('[aria-hidden="true"][class*="preview"]')).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(
      screen.getByText('Renew TLS certs on the reverse proxy').closest('[aria-hidden="true"]'),
    ).not.toBeNull();
    expect(screen.getByLabelText('docker-compose.yml')).toHaveTextContent('8787:8787');
    expect(screen.getByText('Open or closed sign-ups, your choice')).toBeInTheDocument();
  });
});

describe('LoginPage', () => {
  it('shows the server row with the probed name', async () => {
    renderAt(<LoginPage />, '/login');
    await waitFor(() => expect(screen.getByTestId('server-name')).toHaveTextContent('Home server'));
    expect(screen.getByText('Logging in on server')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('validates before submitting', async () => {
    const user = userEvent.setup();
    renderAt(<LoginPage />, '/login');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    const username = screen.getByLabelText('Username');
    expect(username).toHaveAttribute('aria-invalid', 'true');
    expect(username).toHaveAccessibleDescription('Enter your username.');
    expect(username).toHaveFocus();
    await user.type(username, 'arghya');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Enter your password.')).toBeInTheDocument();
    expect(fake.fns.logIn).not.toHaveBeenCalled();
  });

  it('rejects a username the server could never have', async () => {
    const user = userEvent.setup();
    renderAt(<LoginPage />, '/login');
    await user.type(screen.getByLabelText('Username'), '-bad name');
    await user.type(screen.getByLabelText('Password'), 'x');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(screen.getByLabelText('Username')).toHaveAttribute('aria-invalid', 'true');
    expect(fake.fns.logIn).not.toHaveBeenCalled();
  });

  it('logs in with a normalised username and goes to `next`', async () => {
    const user = userEvent.setup();
    const { router } = renderAt(<LoginPage />, '/login?next=%2Ftasks');
    await user.type(screen.getByLabelText('Username'), '  ArGhya ');
    await user.type(screen.getByLabelText('Password'), GOOD_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(fake.fns.logIn).toHaveBeenCalledWith({
      serverUrl: 'http://localhost:8787',
      username: 'arghya',
      password: GOOD_PASSWORD,
      remember: true,
    });
    expect(await screen.findByText('TASKS PAGE')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/tasks');
  });

  it('keeps me signed in by default and passes the unchecked state', async () => {
    const user = userEvent.setup();
    renderAt(<LoginPage />, '/login');
    const box = screen.getByRole('checkbox', { name: 'Keep me signed in on this device' });
    expect(box).toBeChecked();
    await user.click(box);
    await user.type(screen.getByLabelText('Username'), 'arghya');
    await user.type(screen.getByLabelText('Password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(fake.fns.logIn).toHaveBeenCalledWith(expect.objectContaining({ remember: false }));
  });

  it('ignores an unsafe `next`', async () => {
    const user = userEvent.setup();
    const { router } = renderAt(<LoginPage />, '/login?next=%2F%2Fevil.example');
    await user.type(screen.getByLabelText('Username'), 'arghya');
    await user.type(screen.getByLabelText('Password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    await screen.findByText('HOME PAGE');
    expect(router.state.location.pathname).toBe('/');
  });

  it('puts a field error on its field', async () => {
    const user = userEvent.setup();
    fake.fns.logIn.mockRejectedValue(new AuthError('No such user here', 401, 'username'));
    renderAt(<LoginPage />, '/login');
    await user.type(screen.getByLabelText('Username'), 'arghya');
    await user.type(screen.getByLabelText('Password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    const field = await screen.findByLabelText('Username');
    await waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'true'));
    expect(field).toHaveAccessibleDescription('No such user here');
    expect(field).toHaveFocus();
  });

  it('puts a form-level error in the live region', async () => {
    const user = userEvent.setup();
    fake.fns.logIn.mockRejectedValue(new AuthError('Wrong username or password.', 401));
    const { container } = renderAt(<LoginPage />, '/login');
    await user.type(screen.getByLabelText('Username'), 'arghya');
    await user.type(screen.getByLabelText('Password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    const text = await screen.findByText('Wrong username or password.');
    expect(text.closest('[aria-live]')).not.toBeNull();
    expect(container.querySelector('[aria-invalid="true"]')).toBeNull();
  });

  it.each([429, 503])('says when to retry after a %i', async (status) => {
    const user = userEvent.setup();
    fake.fns.logIn.mockRejectedValue(new AuthError('slow down', status, null, 30));
    renderAt(<LoginPage />, '/login');
    await user.type(screen.getByLabelText('Username'), 'arghya');
    await user.type(screen.getByLabelText('Password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(
      await screen.findByText('Too many attempts. Try again in 30 seconds.'),
    ).toBeInTheDocument();
  });

  it('says it cannot reach the server on a network failure', async () => {
    const user = userEvent.setup();
    fake.fns.logIn.mockRejectedValue(new AuthError('Failed to fetch', 0));
    renderAt(<LoginPage />, '/login');
    await user.type(screen.getByLabelText('Username'), 'arghya');
    await user.type(screen.getByLabelText('Password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText("Can't reach Home server")).toBeInTheDocument();
  });

  it('disables the button while the request is pending', async () => {
    const user = userEvent.setup();
    let finish: () => void = () => undefined;
    fake.fns.logIn.mockImplementation(
      () => new Promise((res) => (finish = () => res(FAKE_ACCOUNT))),
    );
    renderAt(<LoginPage />, '/login');
    await user.type(screen.getByLabelText('Username'), 'arghya');
    await user.type(screen.getByLabelText('Password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    const busy = screen.getByRole('button', { name: 'Logging in…' });
    expect(busy).toBeDisabled();
    await user.click(busy);
    expect(fake.fns.logIn).toHaveBeenCalledTimes(1);
    await act(async () => finish());
  });

  it('shows the offline banner and disables submit', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    renderAt(<LoginPage />, '/login');
    expect(screen.getByRole('status')).toHaveTextContent("You're offline. Connect to sign in.");
    expect(screen.getByRole('button', { name: 'Log in' })).toBeDisabled();
  });

  it('toggles the password and the forgot-password note', async () => {
    const user = userEvent.setup();
    renderAt(<LoginPage />, '/login');
    const pw = screen.getByLabelText('Password');
    expect(pw).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(pw).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Hide password' })).toBeInTheDocument();
    const forgot = screen.getByRole('button', { name: 'Forgot password?' });
    expect(forgot).toHaveAttribute('aria-expanded', 'false');
    await user.click(forgot);
    expect(forgot).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('note')).toHaveTextContent('are reset by its admin');
  });

  it('links to Sign up and keeps the server and next', async () => {
    renderAt(<LoginPage />, '/login?server=https%3A%2F%2Fother.example.com&next=%2Ftasks');
    const link = screen.getByRole('link', { name: 'Create an account' });
    expect(link).toHaveAttribute(
      'href',
      '/signup?server=https%3A%2F%2Fother.example.com&next=%2Ftasks',
    );
  });

  it('mentions setup when the server has no accounts', async () => {
    fake.fns.probeServer.mockResolvedValue(fake.probeOk({ setupRequired: true }));
    renderAt(<LoginPage />, '/login');
    expect(await screen.findByText(/no accounts yet/)).toBeInTheDocument();
  });
});

describe('LoginPage after the session expired', () => {
  it('is pre-filled with the account, read-only, and returns to where the user was', async () => {
    const user = userEvent.setup();
    const { router } = renderAt(<LoginPage relogin={FAKE_ACCOUNT} />, '/login?next=%2Ftasks');
    const username = screen.getByLabelText('Username');
    expect(username).toHaveValue('arghya');
    expect(username).toHaveAttribute('readonly');
    expect(screen.getByTestId('server-name')).toHaveTextContent('Home server');
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Create an account' })).toBeNull();
    expect(screen.getByText(/Your session expired/)).toBeInTheDocument();
    expect(fake.fns.probeServer).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText('Password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(fake.fns.logIn).toHaveBeenCalledWith({
      serverUrl: FAKE_ACCOUNT.serverUrl,
      username: 'arghya',
      password: 'pw',
      remember: true,
    });
    await screen.findByText('TASKS PAGE');
    expect(router.state.location.pathname).toBe('/tasks');
  });

  it('"Not now" goes back to the app', async () => {
    const user = userEvent.setup();
    renderAt(<LoginPage relogin={FAKE_ACCOUNT} />, '/login?next=%2Ftasks');
    await user.click(screen.getByRole('link', { name: 'Not now' }));
    expect(await screen.findByText('TASKS PAGE')).toBeInTheDocument();
  });
});

describe('SignupPage', () => {
  async function fill(user: ReturnType<typeof userEvent.setup>, u: string, p: string) {
    await user.type(screen.getByLabelText('Username'), u);
    await user.type(screen.getByLabelText('Password'), p);
  }

  it('shows the helper text and the server row', async () => {
    renderAt(<SignupPage />, '/signup');
    expect(screen.getByText('Signing up on server')).toBeInTheDocument();
    expect(screen.getByLabelText('Username')).toHaveAccessibleDescription(
      'Letters, numbers, dots, dashes and underscores.',
    );
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription(
      'Use 12 or more characters. A short phrase works well.',
    );
    expect(screen.getByLabelText(/Name/, { selector: 'input' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('server-name')).toHaveTextContent('Home server'));
  });

  it('validates the username and password with the shared rules', async () => {
    const user = userEvent.setup();
    renderAt(<SignupPage />, '/signup');
    await fill(user, 'a', 'short');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByLabelText('Username')).toHaveAccessibleDescription(
      expect.stringContaining('Username must be 3 to 32 characters.'),
    );
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription(
      expect.stringContaining('Use 12 or more characters.'),
    );
    expect(fake.fns.signUp).not.toHaveBeenCalled();
  });

  it('rejects a password equal to the username', async () => {
    const user = userEvent.setup();
    renderAt(<SignupPage />, '/signup');
    await fill(user, 'abcdefghijklm', 'ABCDEFGHIJKLM');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(
      screen.getByText('The password must not be the same as the username.'),
    ).toBeInTheDocument();
  });

  it('signs up with the optional name and goes to the app', async () => {
    const user = userEvent.setup();
    renderAt(<SignupPage />, '/signup');
    await user.type(screen.getByLabelText(/Name/, { selector: 'input' }), ' Arghya ');
    await fill(user, 'Arghya', GOOD_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(fake.fns.signUp).toHaveBeenCalledWith({
      serverUrl: 'http://localhost:8787',
      username: 'arghya',
      password: GOOD_PASSWORD,
      remember: true,
      name: 'Arghya',
    });
    expect(await screen.findByText('HOME PAGE')).toBeInTheDocument();
  });

  it('omits the name when left blank', async () => {
    const user = userEvent.setup();
    renderAt(<SignupPage />, '/signup');
    await fill(user, 'arghya', GOOD_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(fake.fns.signUp.mock.calls[0]).toEqual([
      {
        serverUrl: 'http://localhost:8787',
        username: 'arghya',
        password: GOOD_PASSWORD,
        remember: true,
      },
    ]);
  });

  it('puts "username taken" on the username field', async () => {
    const user = userEvent.setup();
    fake.fns.signUp.mockRejectedValue(new AuthError('That username is taken.', 409, 'username'));
    renderAt(<SignupPage />, '/signup');
    await fill(user, 'arghya', GOOD_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    const field = screen.getByLabelText('Username');
    await waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'true'));
    expect(field).toHaveAccessibleDescription(expect.stringContaining('That username is taken.'));
    expect(field).toHaveFocus();
  });

  it('shows a summary for a form-level error and the retry copy for 429', async () => {
    const user = userEvent.setup();
    fake.fns.signUp.mockRejectedValueOnce(new AuthError('Server exploded', 500));
    fake.fns.signUp.mockRejectedValueOnce(new AuthError('slow', 429, null, 1));
    renderAt(<SignupPage />, '/signup');
    await fill(user, 'arghya', GOOD_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Server exploded')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(
      await screen.findByText('Too many attempts. Try again in 1 second.'),
    ).toBeInTheDocument();
  });

  it('is disabled while pending and while offline', async () => {
    const user = userEvent.setup();
    let finish: () => void = () => undefined;
    fake.fns.signUp.mockImplementation(
      () => new Promise((res) => (finish = () => res(FAKE_ACCOUNT))),
    );
    renderAt(<SignupPage />, '/signup');
    await fill(user, 'arghya', GOOD_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByRole('button', { name: 'Creating account…' })).toBeDisabled();
    await act(async () => finish());
  });

  it('shows the offline banner', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    renderAt(<SignupPage />, '/signup');
    expect(screen.getByRole('status')).toHaveTextContent("You're offline. Connect to sign in.");
    expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();
  });

  it('replaces the form when sign-ups are closed', async () => {
    fake.fns.probeServer.mockResolvedValue(fake.probeOk({ signups: 'closed' }));
    renderAt(<SignupPage />, '/signup?next=%2Ftasks');
    expect(
      await screen.findByText('Sign-ups are closed on Home server. Ask its admin for an account.'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Username')).toBeNull();
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute(
      'href',
      '/login?next=%2Ftasks',
    );
  });

  it('says so when the server has no accounts at all', async () => {
    fake.fns.probeServer.mockResolvedValue(
      fake.probeOk({ signups: 'closed', setupRequired: true }),
    );
    renderAt(<SignupPage />, '/signup');
    expect(await screen.findByText(/no accounts yet/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Username')).toBeNull();
  });

  it('links to Log in keeping the chosen server', () => {
    renderAt(<SignupPage />, '/signup?server=https%3A%2F%2Fother.example.com');
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute(
      'href',
      '/login?server=https%3A%2F%2Fother.example.com',
    );
  });
});

describe('server picker', () => {
  const other = 'https://other.example.com';
  const probeOther = () =>
    fake.fns.probeServer.mockImplementation(async (input: string) =>
      input.includes('other')
        ? fake.probeOk({ name: 'Other server', signups: 'closed' }, other)
        : fake.probeOk(),
    );

  it('opens an inline panel, focuses its input and returns focus on close', async () => {
    const user = userEvent.setup();
    renderAt(<LoginPage />, '/login');
    const change = screen.getByRole('button', { name: 'Change' });
    await user.click(change);
    const input = screen.getByLabelText('Server address');
    expect(input).toHaveFocus();
    expect(change).toHaveAttribute('aria-expanded', 'true');
    expect(change).toHaveAttribute('aria-controls', input.closest('form')!.id);
    expect(change).toHaveTextContent('Cancel');
    await user.click(change);
    expect(screen.queryByLabelText('Server address')).toBeNull();
    expect(change).toHaveFocus();
    expect(change).toHaveAttribute('aria-expanded', 'false');
  });

  it('applies a server that answers: name, signup state and ?server=', async () => {
    probeOther();
    const user = userEvent.setup();
    const { router } = renderAt(<SignupPage />, '/signup');
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await user.type(screen.getByLabelText('Server address'), 'other.example.com');
    await user.click(screen.getByRole('button', { name: 'Use this server' }));
    await waitFor(() =>
      expect(screen.getByTestId('server-name')).toHaveTextContent('Other server'),
    );
    expect(fake.fns.probeServer).toHaveBeenCalledWith('other.example.com');
    expect(router.state.location.search).toBe(`?server=${encodeURIComponent(other)}`);
    expect(screen.queryByLabelText('Server address')).toBeNull();
    expect(screen.getByRole('button', { name: 'Change' })).toHaveFocus();
    // its sign-ups are closed, so the form is replaced
    expect(screen.getByText(/Sign-ups are closed on Other server/)).toBeInTheDocument();
    // and the Log in link keeps the server
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute(
      'href',
      `/login?server=${encodeURIComponent(other)}`,
    );
  });

  it('shows a spinner while checking', async () => {
    const user = userEvent.setup();
    let finish: () => void = () => undefined;
    fake.fns.probeServer.mockImplementation(
      (input: string) =>
        new Promise((res) => {
          if (input === 'http://localhost:8787') res(fake.probeOk());
          else finish = () => res(fake.probeOk({ name: 'Slow' }, other));
        }),
    );
    renderAt(<LoginPage />, '/login');
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await user.type(screen.getByLabelText('Server address'), 'slow.example.com');
    await user.click(screen.getByRole('button', { name: 'Use this server' }));
    expect(screen.getByRole('button', { name: 'Checking…' })).toBeDisabled();
    await act(async () => finish());
    await waitFor(() => expect(screen.getByTestId('server-name')).toHaveTextContent('Slow'));
  });

  const copies: [ProbeFailure, RegExp | string][] = [
    ['invalid-url', /not a web address/],
    [
      'mixed-content',
      "This page is on https, so it can't reach an http:// server. Use the server's https address.",
    ],
    ['unreachable', /Can't reach nope\.example\.com/],
    ['not-kaam', /not a Kaam server/],
    ['incompatible', /version of Kaam this app can't talk to/],
  ];
  it.each(copies)('explains a %s failure', async (reason, copy) => {
    const user = userEvent.setup();
    fake.fns.probeServer.mockImplementation(async (input: string) =>
      input === 'http://localhost:8787'
        ? fake.probeOk()
        : { ok: false, serverUrl: 'https://nope.example.com', reason, message: 'raw' },
    );
    renderAt(<LoginPage />, '/login');
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await user.type(screen.getByLabelText('Server address'), 'nope.example.com');
    await user.click(screen.getByRole('button', { name: 'Use this server' }));
    const text = await screen.findByText(copy);
    expect(text.closest('[aria-live]')).not.toBeNull();
    // the panel stays open and the server did not change
    expect(screen.getByLabelText('Server address')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByTestId('server-name')).toHaveTextContent('Home server');
  });

  it('lists recent servers as quick picks', async () => {
    probeOther();
    fake.fns.recentServers.mockReturnValue([other, 'http://localhost:8787']);
    const user = userEvent.setup();
    const { router } = renderAt(<LoginPage />, '/login');
    await user.click(screen.getByRole('button', { name: 'Change' }));
    const list = screen.getByRole('list', { name: 'Recent servers' });
    // the server in use is not offered again
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    await user.click(within(list).getByRole('button', { name: 'other.example.com' }));
    await waitFor(() =>
      expect(screen.getByTestId('server-name')).toHaveTextContent('Other server'),
    );
    expect(router.state.location.search).toContain('server=');
  });

  it('goes back to the default server and drops ?server=', async () => {
    probeOther();
    const user = userEvent.setup();
    const { router } = renderAt(<LoginPage />, `/login?server=${encodeURIComponent(other)}`);
    await waitFor(() =>
      expect(screen.getByTestId('server-name')).toHaveTextContent('Other server'),
    );
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await user.click(screen.getByRole('button', { name: 'Back to Home server' }));
    await waitFor(() => expect(screen.getByTestId('server-name')).toHaveTextContent('Home server'));
    expect(router.state.location.search).toBe('');
  });

  it('uses the server from the URL for the request', async () => {
    probeOther();
    const user = userEvent.setup();
    renderAt(<LoginPage />, `/login?server=${encodeURIComponent(other)}`);
    await waitFor(() =>
      expect(screen.getByTestId('server-name')).toHaveTextContent('Other server'),
    );
    await user.type(screen.getByLabelText('Username'), 'arghya');
    await user.type(screen.getByLabelText('Password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(fake.fns.logIn).toHaveBeenCalledWith(expect.objectContaining({ serverUrl: other }));
  });

  it('warns when the server from the URL cannot be reached', async () => {
    fake.fns.probeServer.mockImplementation(async (input: string) =>
      input === 'http://localhost:8787'
        ? fake.probeOk()
        : { ok: false, serverUrl: other, reason: 'unreachable' as const, message: 'x' },
    );
    renderAt(<LoginPage />, `/login?server=${encodeURIComponent(other)}`);
    expect(
      await screen.findByText(/Can't reach other\.example\.com\. Check your connection/),
    ).toBeInTheDocument();
  });
});
