import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmHost, ToastRegion } from '../../components';
import { fake } from '../../test-stubs/fakeAccount';
import { AccountSection } from '../settings/AccountSection';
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

/**
 * Structure and ARIA rules. jsdom has no layout, so colour contrast is checked in the browser
 * (e2e/auth.a11y.spec.ts, light and dark).
 */
async function violations(container: HTMLElement) {
  const results = await axe.run(container, {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
  });
  return results.violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
}

describe('axe', () => {
  it('landing', async () => {
    const { container } = renderAt(<LandingPage />, '/', '/');
    await screen.findByText('Kaam on Home server');
    expect(await violations(container)).toEqual([]);
  });

  it('log in, with the picker, the forgot note and an error open', async () => {
    const user = userEvent.setup();
    fake.fns.recentServers.mockReturnValue(['https://other.example.com']);
    fake.fns.probeServer.mockImplementation(async (input: string) =>
      input === 'http://localhost:8787'
        ? fake.probeOk()
        : { ok: false, serverUrl: null, reason: 'invalid-url' as const, message: 'x' },
    );
    const { container } = renderAt(<LoginPage />, '/login');
    await screen.findByText('Home server', { selector: '[data-testid="server-name"]' });
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await user.type(screen.getByLabelText('Server address'), 'bad');
    await user.click(screen.getByRole('button', { name: 'Use this server' }));
    await screen.findByText(/not a web address/);
    await user.click(screen.getByRole('button', { name: 'Forgot password?' }));
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await violations(container)).toEqual([]);
  });

  it('sign up, with errors', async () => {
    const user = userEvent.setup();
    const { container } = renderAt(<SignupPage />, '/signup');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await violations(container)).toEqual([]);
  });

  it('sign up when closed', async () => {
    fake.fns.probeServer.mockResolvedValue(fake.probeOk({ signups: 'closed' }));
    const { container } = renderAt(<SignupPage />, '/signup');
    await screen.findByText(/Sign-ups are closed/);
    expect(await violations(container)).toEqual([]);
  });

  it('settings account section', async () => {
    fake.signedIn();
    fake.fns.listSessions.mockResolvedValue([
      {
        id: 'a',
        label: 'Chrome on Mac',
        createdAt: '',
        lastSeen: '2026-12-14T08:00:00.000Z',
        expiresAt: '',
        remember: true,
        current: true,
      },
      {
        id: 'b',
        label: 'Firefox',
        createdAt: '',
        lastSeen: '2026-12-13T08:00:00.000Z',
        expiresAt: '',
        remember: false,
        current: false,
      },
    ]);
    const router = createMemoryRouter(
      [
        {
          path: '*',
          element: (
            <main>
              <AccountSection />
              <ToastRegion placement="desktop" />
              <ConfirmHost />
            </main>
          ),
        },
      ],
      { initialEntries: ['/settings'] },
    );
    const { container } = render(<RouterProvider router={router} />);
    await screen.findByText('Firefox');
    await userEvent.click(screen.getByRole('button', { name: 'Delete account…' }));
    expect(await violations(container)).toEqual([]);
  });
});
