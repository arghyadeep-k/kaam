import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import type { SessionInfo } from '@kaam/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmHost, ToastRegion } from '../../components';
import { AuthError } from '../../data/account';
import { FAKE_ACCOUNT, fake } from '../../test-stubs/fakeAccount';
import { AccountSection } from './AccountSection';

vi.mock('../../data/account', async () =>
  (await import('../../test-stubs/fakeAccount')).fakeAccountModule(),
);

function mount() {
  const router = createMemoryRouter(
    [
      {
        path: '/settings',
        element: (
          <>
            <AccountSection />
            <ToastRegion placement="desktop" />
            <ConfirmHost />
          </>
        ),
      },
      {
        path: '/',
        element: (
          <>
            <p>HOME PAGE</p>
            <ToastRegion placement="desktop" />
          </>
        ),
      },
    ],
    { initialEntries: ['/settings'] },
  );
  return { router, ...render(<RouterProvider router={router} />) };
}

const session = (over: Partial<SessionInfo>): SessionInfo => ({
  id: 's1',
  label: 'Firefox on Linux',
  createdAt: '2026-12-01T00:00:00.000Z',
  lastSeen: '2026-12-14T08:00:00.000Z',
  expiresAt: '2027-01-01T00:00:00.000Z',
  remember: true,
  current: false,
  ...over,
});

beforeEach(() => fake.reset());

describe('Account section', () => {
  it('renders nothing unless signed in', () => {
    fake.signedOut();
    mount();
    expect(screen.queryByRole('region', { name: 'Account' })).toBeNull();
  });

  it('shows the username, display name and server', () => {
    mount();
    const region = screen.getByRole('region', { name: 'Account' });
    expect(within(region).getByTestId('account-username')).toHaveTextContent('arghya');
    expect(within(region).getByTestId('account-name')).toHaveTextContent('Arghya');
    expect(within(region).getByTestId('account-server')).toHaveTextContent(
      'Home server http://localhost:8787',
    );
  });

  describe('display name', () => {
    it('renames inline', async () => {
      const user = userEvent.setup();
      mount();
      await user.click(screen.getByRole('button', { name: 'Edit display name' }));
      const input = screen.getByRole('textbox', { name: 'Display name' });
      expect(input).toHaveFocus();
      await user.clear(input);
      await user.type(input, '  A. Person ');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(fake.fns.updateDisplayName).toHaveBeenCalledWith('A. Person');
      await waitFor(() =>
        expect(screen.getByTestId('account-name')).toHaveTextContent('A. Person'),
      );
      expect(screen.getByRole('status')).toHaveTextContent('Display name updated');
      expect(screen.getByRole('button', { name: 'Edit display name' })).toHaveFocus();
    });

    it('shows a server error and keeps editing', async () => {
      const user = userEvent.setup();
      fake.fns.updateDisplayName.mockRejectedValue(
        new AuthError('Name is not allowed.', 422, 'name'),
      );
      mount();
      await user.click(screen.getByRole('button', { name: 'Edit display name' }));
      await user.click(screen.getByRole('button', { name: 'Save' }));
      const input = screen.getByRole('textbox', { name: 'Display name' });
      await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'));
      expect(input).toHaveAccessibleDescription('Name is not allowed.');
    });

    it('cancel leaves the name alone', async () => {
      const user = userEvent.setup();
      mount();
      await user.click(screen.getByRole('button', { name: 'Edit display name' }));
      await user.type(screen.getByRole('textbox', { name: 'Display name' }), 'zzz');
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(fake.fns.updateDisplayName).not.toHaveBeenCalled();
      expect(screen.getByTestId('account-name')).toHaveTextContent('Arghya');
    });
  });

  describe('change password', () => {
    const fillForm = async (
      user: ReturnType<typeof userEvent.setup>,
      current: string,
      next: string,
    ) => {
      if (current) await user.type(screen.getByLabelText('Current password'), current);
      if (next) await user.type(screen.getByLabelText('New password'), next);
      await user.click(screen.getByRole('button', { name: 'Change password' }));
    };

    it('checks the rules before sending', async () => {
      const user = userEvent.setup();
      mount();
      await fillForm(user, '', '');
      expect(screen.getByText('Enter your current password.')).toBeInTheDocument();
      await fillForm(user, 'oldpassword', 'short');
      expect(screen.getByLabelText('New password')).toHaveAccessibleDescription(
        expect.stringContaining('Use 12 or more characters.'),
      );
      expect(fake.fns.changePassword).not.toHaveBeenCalled();
    });

    it('puts a wrong current password on its field', async () => {
      const user = userEvent.setup();
      fake.fns.changePassword.mockRejectedValue(
        new AuthError('Current password is wrong.', 403, 'current'),
      );
      mount();
      await fillForm(user, 'oldpassword', 'a brand new password');
      const field = screen.getByLabelText('Current password');
      await waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'true'));
      expect(field).toHaveAccessibleDescription('Current password is wrong.');
      expect(field).toHaveFocus();
    });

    it('shows other errors as a summary', async () => {
      const user = userEvent.setup();
      fake.fns.changePassword.mockRejectedValue(new AuthError('slow', 429, null, 12));
      mount();
      await fillForm(user, 'oldpassword', 'a brand new password');
      expect(
        await screen.findByText('Too many attempts. Try again in 12 seconds.'),
      ).toBeInTheDocument();
    });

    it('changes the password, clears the form and confirms', async () => {
      const user = userEvent.setup();
      mount();
      await fillForm(user, 'oldpassword', 'a brand new password');
      expect(fake.fns.changePassword).toHaveBeenCalledWith('oldpassword', 'a brand new password');
      await waitFor(() => expect(screen.getByLabelText('Current password')).toHaveValue(''));
      expect(screen.getByLabelText('New password')).toHaveValue('');
      expect(screen.getByRole('status')).toHaveTextContent('Password changed');
    });
  });

  describe('sessions', () => {
    const list = [
      session({ id: 'other', label: 'Firefox on Linux' }),
      session({ id: 'me', label: 'Chrome on Mac', current: true }),
    ];

    it('lists them with the current one first and marked', async () => {
      fake.fns.listSessions.mockResolvedValue(list);
      mount();
      const ul = await screen.findByRole('list', { name: 'Sessions' });
      const items = within(ul).getAllByRole('listitem');
      expect(items[0]).toHaveTextContent('Chrome on Mac');
      expect(items[0]).toHaveTextContent('This device');
      expect(within(items[0]!).queryByRole('button')).toBeNull();
      expect(items[1]).toHaveTextContent('Firefox on Linux');
      expect(items[1]).toHaveTextContent(/Last seen/);
      expect(items[1]).not.toHaveTextContent('This device');
    });

    it('revokes one session', async () => {
      const user = userEvent.setup();
      fake.fns.listSessions.mockResolvedValue(list);
      mount();
      await user.click(await screen.findByRole('button', { name: 'Revoke Firefox on Linux' }));
      expect(fake.fns.revokeSession).toHaveBeenCalledWith('other');
      await waitFor(() => expect(screen.queryByText('Firefox on Linux')).toBeNull());
      expect(screen.getByText('Chrome on Mac')).toBeInTheDocument();
    });

    it('signs out everywhere else after a confirmation', async () => {
      const user = userEvent.setup();
      fake.fns.listSessions.mockResolvedValue(list);
      mount();
      await screen.findByText('Firefox on Linux');
      await user.click(screen.getByRole('button', { name: 'Sign out everywhere else' }));
      await user.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign out others' }),
      );
      expect(fake.fns.revokeOtherSessions).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.queryByText('Firefox on Linux')).toBeNull());
    });

    it('does nothing when the confirmation is cancelled', async () => {
      const user = userEvent.setup();
      fake.fns.listSessions.mockResolvedValue(list);
      mount();
      await screen.findByText('Firefox on Linux');
      await user.click(screen.getByRole('button', { name: 'Sign out everywhere else' }));
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
      expect(fake.fns.revokeOtherSessions).not.toHaveBeenCalled();
    });

    it('disables "everywhere else" when this is the only session', async () => {
      fake.fns.listSessions.mockResolvedValue([list[1]!]);
      mount();
      await screen.findByText('Chrome on Mac');
      expect(screen.getByRole('button', { name: 'Sign out everywhere else' })).toBeDisabled();
    });

    it('says when the list cannot be loaded', async () => {
      fake.fns.listSessions.mockRejectedValue(new AuthError("Can't reach Home server", 0));
      mount();
      expect(await screen.findByText("Can't reach Home server")).toBeInTheDocument();
    });
  });

  describe('log out', () => {
    it('logs out straight away with nothing unsynced', async () => {
      const user = userEvent.setup();
      const { router } = mount();
      await user.click(screen.getByRole('button', { name: 'Log out' }));
      await waitFor(() => expect(fake.fns.logOut).toHaveBeenCalledWith({ discardUnsynced: false }));
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    });

    it('asks first when changes have not synced, then discards them', async () => {
      const user = userEvent.setup();
      fake.fns.unsyncedChanges.mockResolvedValue(3);
      mount();
      await user.click(screen.getByRole('button', { name: 'Log out' }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent("3 changes haven't synced and will be lost.");
      expect(fake.fns.logOut).not.toHaveBeenCalled();
      await user.click(within(dialog).getByRole('button', { name: 'Log out anyway' }));
      await waitFor(() => expect(fake.fns.logOut).toHaveBeenCalledWith({ discardUnsynced: true }));
    });

    it('says "1 change hasn\'t synced" for one', async () => {
      const user = userEvent.setup();
      fake.fns.unsyncedChanges.mockResolvedValue(1);
      mount();
      await user.click(screen.getByRole('button', { name: 'Log out' }));
      expect(await screen.findByRole('dialog')).toHaveTextContent(
        "1 change hasn't synced and will be lost.",
      );
    });

    it('stays signed in when the confirmation is cancelled', async () => {
      const user = userEvent.setup();
      fake.fns.unsyncedChanges.mockResolvedValue(2);
      mount();
      await user.click(screen.getByRole('button', { name: 'Log out' }));
      await user.click(
        within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }),
      );
      expect(fake.fns.logOut).not.toHaveBeenCalled();
    });

    it('asks when logging out reports unsynced changes after all (409)', async () => {
      const user = userEvent.setup();
      fake.fns.logOut.mockRejectedValueOnce(new AuthError('Unsynced changes', 409));
      fake.fns.unsyncedChanges.mockResolvedValueOnce(0).mockResolvedValueOnce(2);
      mount();
      await user.click(screen.getByRole('button', { name: 'Log out' }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent("2 changes haven't synced and will be lost.");
      await user.click(within(dialog).getByRole('button', { name: 'Log out anyway' }));
      await waitFor(() =>
        expect(fake.fns.logOut).toHaveBeenLastCalledWith({ discardUnsynced: true }),
      );
    });

    it('explains when the server could not be told (revoked: false)', async () => {
      const user = userEvent.setup();
      fake.fns.logOut.mockResolvedValue({ revoked: false });
      mount();
      await user.click(screen.getByRole('button', { name: 'Log out' }));
      expect(await screen.findByRole('status')).toHaveTextContent(
        "Signed out on this device. The server couldn't be reached, so this session stays active until it expires",
      );
    });

    it('shows an error toast when logging out fails', async () => {
      const user = userEvent.setup();
      fake.fns.logOut.mockRejectedValue(new Error('disk is full'));
      mount();
      await user.click(screen.getByRole('button', { name: 'Log out' }));
      expect(await screen.findByText('disk is full')).toBeInTheDocument();
    });
  });

  describe('delete account', () => {
    async function openPanel(user: ReturnType<typeof userEvent.setup>) {
      await user.click(screen.getByRole('button', { name: 'Delete account…' }));
    }

    it('is hidden until asked for, and the button needs password and username', async () => {
      const user = userEvent.setup();
      mount();
      const toggle = screen.getByRole('button', { name: 'Delete account…' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByLabelText('Password')).toBeNull();
      await openPanel(user);
      const go = screen.getByRole('button', { name: 'Delete account' });
      expect(go).toBeDisabled();
      await user.type(screen.getByLabelText('Password'), 'my password here');
      expect(go).toBeDisabled();
      await user.type(screen.getByLabelText('Type arghya to confirm'), 'arghy');
      expect(go).toBeDisabled();
      await user.type(screen.getByLabelText('Type arghya to confirm'), 'a');
      expect(go).toBeEnabled();
      expect(fake.fns.deleteAccount).not.toHaveBeenCalled();
    });

    it('deletes with the password and goes home', async () => {
      const user = userEvent.setup();
      const { router } = mount();
      await openPanel(user);
      await user.type(screen.getByLabelText('Password'), 'my password here');
      await user.type(screen.getByLabelText('Type arghya to confirm'), 'arghya');
      await user.click(screen.getByRole('button', { name: 'Delete account' }));
      expect(fake.fns.deleteAccount).toHaveBeenCalledWith('my password here');
      await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    });

    it('shows a wrong password on the password field', async () => {
      const user = userEvent.setup();
      fake.fns.deleteAccount.mockRejectedValue(new AuthError('Wrong password.', 403, 'password'));
      mount();
      await openPanel(user);
      await user.type(screen.getByLabelText('Password'), 'nope');
      await user.type(screen.getByLabelText('Type arghya to confirm'), 'arghya');
      await user.click(screen.getByRole('button', { name: 'Delete account' }));
      const field = screen.getByLabelText('Password');
      await waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'true'));
      expect(field).toHaveAccessibleDescription('Wrong password.');
    });
  });

  it('uses the account the fake exposes', () => {
    expect(FAKE_ACCOUNT.user.username).toBe('arghya');
  });
});
