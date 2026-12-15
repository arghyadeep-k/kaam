import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from 'react';
import { MemoryRouter, RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataProvider } from '../data/DataProvider';
import { createTask } from '../data/actions';
import { testStore } from '../data/testkit';
import { SyncStatus } from './SyncStatus';
import { ThemeProvider, useTheme } from './ThemeProvider';
import { UpdateToast } from './UpdateToast';

vi.mock('../data/account', async () =>
  (await import('../test-stubs/fakeAccount')).fakeAccountModule(),
);

afterEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

describe('SyncStatus', () => {
  it('shows each state with the plan text', async () => {
    const store = await testStore();
    render(
      <DataProvider store={store}>
        <MemoryRouter>
          <SyncStatus />
        </MemoryRouter>
      </DataProvider>,
    );
    expect(screen.getByText('Synced · offline ready')).toBeInTheDocument();
    await act(async () => {
      await createTask({ title: 'a' });
      await createTask({ title: 'b' });
      store.setSyncState('offline');
    });
    expect(screen.getByText('Offline · 2 changes saved locally')).toBeInTheDocument();
    act(() => store.setSyncState('syncing'));
    expect(screen.getByText('Syncing…')).toBeInTheDocument();
  });

  it('opens the issues list from "Sync issue" and dismisses an issue', async () => {
    const store = await testStore();
    await store.addIssue({
      opId: 'OP1',
      entity: 'task',
      id: 'abcdefghij',
      reason: 'bad date',
      at: '',
    });
    render(
      <DataProvider store={store}>
        <MemoryRouter>
          <SyncStatus />
        </MemoryRouter>
      </DataProvider>,
    );
    // the state text stays truthful; issues are their own button
    expect(screen.getByText('Synced · offline ready')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /1 issue/ }));
    const dialog = screen.getByRole('dialog', { name: 'Sync issues' });
    expect(dialog).toHaveTextContent('bad date');
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    // Dismiss writes to the store asynchronously; wait for the UI to follow.
    await waitFor(() => expect(screen.queryByText('bad date')).not.toBeInTheDocument());
    expect(store.getStatus().issues).toEqual([]);
  });
});

describe('SyncStatus error dialog', () => {
  it('shows the server message as plain text, and a generic line without one', async () => {
    const store = await testStore();
    render(
      <DataProvider store={store}>
        <MemoryRouter>
          <SyncStatus />
        </MemoryRouter>
      </DataProvider>,
    );
    act(() =>
      store.setSyncState('error', true, 'unknown host; add it to KAAM_ALLOWED_HOSTS <b>x</b>'),
    );
    await userEvent.click(screen.getByRole('button', { name: /Sync issue/ }));
    const dialog = screen.getByRole('dialog', { name: 'Sync issues' });
    expect(dialog).toHaveTextContent(
      'The server said: unknown host; add it to KAAM_ALLOWED_HOSTS <b>x</b>.',
    );
    expect(dialog.querySelector('b')).toBeNull();
    act(() => store.setSyncState('error', true, null));
    expect(dialog).toHaveTextContent('The server did not answer properly.');
  });
});

describe('signed-out status', () => {
  it('offers "Log in again", which opens Log in and returns to where the user was', async () => {
    const store = await testStore();
    const router = createMemoryRouter([{ path: '*', element: <SyncStatus /> }], {
      initialEntries: ['/tasks?view=today'],
    });
    render(
      <DataProvider store={store}>
        <RouterProvider router={router} />
      </DataProvider>,
    );
    expect(screen.queryByRole('link', { name: /Log in again/ })).toBeNull();
    act(() => store.setSyncState('signedOut'));
    expect(screen.getByText('Signed out · changes kept locally')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Log in again/ })).toHaveAttribute(
      'href',
      '/login?next=%2Ftasks%3Fview%3Dtoday',
    );
  });
});

describe('UpdateToast', () => {
  it('offers a reload and never reloads by itself', async () => {
    const onReload = vi.fn();
    render(<UpdateToast test={{ waiting: true, onReload }} />);
    expect(screen.getByRole('status')).toHaveTextContent('New version available · Reload');
    expect(onReload).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(onReload).toHaveBeenCalledTimes(1);
  });
  it('renders nothing while no update waits', () => {
    const { container } = render(
      <UpdateToast test={{ waiting: false, onReload: () => undefined }} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe('theme persistence', () => {
  function Probe() {
    const { setting, setSetting } = useTheme();
    return (
      <>
        <output>{setting}</output>
        <button type="button" onClick={() => setSetting('dark')}>
          dark
        </button>
      </>
    );
  }
  it('IndexedDB wins over localStorage on boot, and changes go to both', async () => {
    const store = await testStore();
    await store.setTheme('light');
    localStorage.setItem('kaam.theme', 'dark');
    render(
      <DataProvider store={store}>
        <ThemeProvider>
          <Probe />
        </ThemeProvider>
      </DataProvider>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('light');
    expect(localStorage.getItem('kaam.theme')).toBe('light');
    await userEvent.click(screen.getByRole('button', { name: 'dark' }));
    expect(store.getTheme()).toBe('dark');
    expect(localStorage.getItem('kaam.theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
  it('migrates a localStorage-only setting into IndexedDB', async () => {
    const store = await testStore();
    localStorage.setItem('kaam.theme', 'dark');
    render(
      <DataProvider store={store}>
        <ThemeProvider>
          <Probe />
        </ThemeProvider>
      </DataProvider>,
    );
    await vi.waitFor(() => expect(store.getTheme()).toBe('dark'));
  });
});
