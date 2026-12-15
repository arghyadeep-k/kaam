import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataProvider } from '../data/DataProvider';
import { createTask } from '../data/actions';
import { SyncEngine } from '../data/sync';
import { FakeServer, fakeEnv, testStore } from '../data/testkit';
import { SignInProvider } from './SignIn';
import { SyncStatus } from './SyncStatus';
import { ThemeProvider, useTheme } from './ThemeProvider';
import { UpdateToast } from './UpdateToast';

afterEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

describe('SyncStatus', () => {
  it('shows each state with the plan text', async () => {
    const store = await testStore();
    render(
      <DataProvider store={store}>
        <SignInProvider>
          <SyncStatus />
        </SignInProvider>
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
        <SignInProvider>
          <SyncStatus />
        </SignInProvider>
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
        <SignInProvider>
          <SyncStatus />
        </SignInProvider>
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

describe('sign-in', () => {
  it('appears when signed out, is labelled, and signs in then resumes sync', async () => {
    const store = await testStore();
    const server = new FakeServer();
    server.authed = false;
    server.authRequired = true;
    const engine = new SyncEngine(store, server.api(), fakeEnv(), { reauth: server.reauth });
    const user = userEvent.setup();
    await createTask({ title: 'queued' });
    render(
      <DataProvider store={store} engine={engine}>
        <SignInProvider>
          <SyncStatus />
        </SignInProvider>
      </DataProvider>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await act(async () => engine.syncNow());
    expect(screen.getByText('Signed out · changes kept locally')).toBeInTheDocument();
    const field = screen.getByLabelText('Password');
    expect(field).toHaveFocus();
    await user.type(field, 'nope{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong password');
    await user.clear(field);
    await user.type(field, 'pw{Enter}');
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await vi.waitFor(() => expect(server.rows.size).toBe(1));
    await vi.waitFor(() => expect(screen.getByText('Synced · offline ready')).toBeInTheDocument());
  });
});

describe('sign-in focus', () => {
  it('does not steal focus from an input the user is typing in, and focuses nothing on re-render', async () => {
    const store = await testStore();
    render(
      <DataProvider store={store}>
        <SignInProvider>
          <input aria-label="Quick add" />
          <SyncStatus />
        </SignInProvider>
      </DataProvider>,
    );
    const box = screen.getByLabelText('Quick add');
    box.focus();
    act(() => store.setSyncState('signedOut'));
    expect(screen.getByRole('dialog', { name: 'Sign in to sync' })).toBeInTheDocument();
    expect(box).toHaveFocus();
    // a background re-render (e.g. another status broadcast) must not move focus either
    act(() => store.setSyncState('signedOut'));
    expect(box).toHaveFocus();
  });
  it('focuses the password field when the card opens with nothing being edited', async () => {
    const store = await testStore();
    render(
      <DataProvider store={store}>
        <SignInProvider>
          <SyncStatus />
        </SignInProvider>
      </DataProvider>,
    );
    act(() => store.setSyncState('signedOut'));
    expect(screen.getByLabelText('Password')).toHaveFocus();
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
