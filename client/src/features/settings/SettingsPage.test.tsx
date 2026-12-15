import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../../app/ThemeProvider';
import { createTask } from '../../data';
import { DataProvider } from '../../data/DataProvider';
import { testStore } from '../../data/testkit';
import { SettingsPage, backupJson } from './SettingsPage';

vi.mock('../../data/account', async () =>
  (await import('../../test-stubs/fakeAccount')).fakeAccountModule(),
);

describe('SettingsPage', () => {
  it('switches the theme and shows pending changes', async () => {
    const store = await testStore();
    const router = createMemoryRouter([{ path: '*', element: <SettingsPage /> }], {
      initialEntries: ['/settings'],
    });
    render(
      <DataProvider store={store}>
        <ThemeProvider>
          <RouterProvider router={router} />
        </ThemeProvider>
      </DataProvider>,
    );
    await act(async () => {
      await createTask({ title: 'x' });
    });
    expect(screen.getByTestId('pending-changes')).toHaveTextContent('1 change waiting to sync');
    await userEvent.click(screen.getByRole('button', { name: 'Dark' }));
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', '/');
    document.documentElement.removeAttribute('data-theme');
    localStorage.clear();
  });

  it('backs up live rows only', async () => {
    const store = await testStore();
    await createTask({ title: 'keep' });
    const json = JSON.parse(backupJson(store.getDataset(), new Date('2026-12-14T00:00:00Z')));
    expect(json.app).toBe('kaam');
    expect(json.tasks.map((t: { title: string }) => t.title)).toEqual(['keep']);
  });

  it('is one main landmark with a heading per section', async () => {
    const store = await testStore();
    const router = createMemoryRouter([{ path: '*', element: <SettingsPage /> }], {
      initialEntries: ['/settings'],
    });
    render(
      <DataProvider store={store}>
        <ThemeProvider>
          <RouterProvider router={router} />
        </ThemeProvider>
      </DataProvider>,
    );
    const main = screen.getByRole('main');
    expect(within(main).getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    for (const name of ['Appearance', 'Server', 'Calendar feed', 'Data', 'About']) {
      expect(within(main).getByRole('region', { name })).toBeInTheDocument();
    }
    document.documentElement.removeAttribute('data-theme');
    localStorage.clear();
  });

  it('has an Account section and shows the server and username under the title', async () => {
    const store = await testStore();
    const router = createMemoryRouter([{ path: '*', element: <SettingsPage /> }], {
      initialEntries: ['/settings'],
    });
    render(
      <DataProvider store={store}>
        <ThemeProvider>
          <RouterProvider router={router} />
        </ThemeProvider>
      </DataProvider>,
    );
    const main = screen.getByRole('main');
    expect(within(main).getByRole('region', { name: 'Account' })).toBeInTheDocument();
    expect(within(main).getByRole('region', { name: 'Delete account' })).toBeInTheDocument();
    expect(within(main).getByTestId('account-line')).toHaveTextContent('Home server · arghya');
    document.documentElement.removeAttribute('data-theme');
    localStorage.clear();
  });
});
