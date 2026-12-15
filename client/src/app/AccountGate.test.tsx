import type { ReactNode } from 'react';
import { act, render, screen } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test-stubs/fakeAccount';
import { dismissToast, showToast } from '../components/Toast';
import { AccountGate, SignedInAuthRoute } from './AccountGate';

vi.mock('../data/account', async () =>
  (await import('../test-stubs/fakeAccount')).fakeAccountModule(),
);
// The data provider opens IndexedDB and starts sync; the gate only needs to render inside it.
vi.mock('../data/DataProvider', () => ({
  DataProvider: ({ children }: { children: ReactNode }) => (
    <div data-testid="data-provider">{children}</div>
  ),
}));
vi.mock('./StoreNotices', () => ({ StoreNotices: () => null }));

function Here({ label }: { label: string }) {
  const { pathname, search } = useLocation();
  return (
    <p data-testid="screen">
      {label} {pathname}
      {search}
    </p>
  );
}

function mount(url: string) {
  const router = createMemoryRouter(
    [
      {
        element: <AccountGate />,
        children: [
          { path: '/', element: <Here label="home" /> },
          { path: '/tasks', element: <Here label="tasks" /> },
          { path: '/settings', element: <Here label="settings" /> },
          { path: '/login', element: <SignedInAuthRoute page="login" /> },
          { path: '/signup', element: <SignedInAuthRoute page="signup" /> },
          { path: '*', element: <Outlet /> },
        ],
      },
    ],
    { initialEntries: [url] },
  );
  return { router, ...render(<RouterProvider router={router} />) };
}

beforeEach(() => fake.reset());

describe('AccountGate', () => {
  it('shows a skeleton while loading, never the landing page', () => {
    fake.loading();
    const { container } = mount('/');
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    expect(fake.fns.probeServer).not.toHaveBeenCalled();
  });

  it('signed out: / is the landing page, /login and /signup are the forms', async () => {
    fake.signedOut();
    mount('/');
    expect(
      screen.getByRole('heading', { level: 1, name: 'Your to-dos, on hardware you own.' }),
    ).toBeInTheDocument();
    await screen.findByText('Kaam on Home server');
  });

  it('signed out: a notice raised while signing out is shown (e.g. the server could not be told)', async () => {
    fake.signedOut();
    mount('/');
    act(() => showToast({ message: 'Signed out on this device.' }));
    expect(await screen.findByText('Signed out on this device.')).toBeInTheDocument();
    act(() => dismissToast());
  });

  it('signed out: /login shows Log in', () => {
    fake.signedOut();
    mount('/login');
    expect(screen.getByRole('heading', { level: 1, name: 'Welcome back' })).toBeInTheDocument();
  });

  it('signed out: /signup shows Sign up', () => {
    fake.signedOut();
    mount('/signup');
    expect(
      screen.getByRole('heading', { level: 1, name: 'Create your account' }),
    ).toBeInTheDocument();
  });

  it('signed out: any other path redirects to /login?next=', async () => {
    fake.signedOut();
    const { router } = mount('/tasks?view=today');
    await screen.findByRole('heading', { level: 1, name: 'Welcome back' });
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.search).toBe('?next=%2Ftasks%3Fview%3Dtoday');
  });

  it('signed in: the app runs inside the data provider', () => {
    fake.signedIn();
    mount('/tasks');
    expect(screen.getByTestId('data-provider')).toBeInTheDocument();
    expect(screen.getByTestId('screen')).toHaveTextContent('tasks /tasks');
  });

  it.each(['/login', '/signup'])('signed in: %s redirects to the default view', async (path) => {
    fake.signedIn();
    const { router } = mount(path);
    await screen.findByTestId('screen');
    expect(router.state.location.pathname).toBe('/');
  });

  it('signed in: /login?next= goes to next', async () => {
    fake.signedIn();
    const { router } = mount('/login?next=%2Fsettings');
    await screen.findByTestId('screen');
    expect(router.state.location.pathname).toBe('/settings');
  });

  it('signed in with an expired session: /login is Log in for that account', () => {
    fake.signedIn({}, false);
    mount('/login?next=%2Ftasks');
    expect(screen.getByLabelText('Username')).toHaveValue('arghya');
    expect(screen.getByLabelText('Username')).toHaveAttribute('readonly');
    // the app itself stays usable on its other routes
    expect(screen.getByTestId('data-provider')).toBeInTheDocument();
  });

  it('signed in with an expired session: other screens still open', () => {
    fake.signedIn({}, false);
    mount('/tasks');
    expect(screen.getByTestId('screen')).toHaveTextContent('tasks');
  });

  it('follows the account: logging in swaps the landing page for the app', async () => {
    fake.signedOut();
    const { router } = mount('/tasks');
    await screen.findByRole('heading', { name: 'Welcome back' });
    act(() => fake.signedIn());
    await router.navigate('/tasks');
    expect(await screen.findByTestId('screen')).toHaveTextContent('tasks');
  });
});
