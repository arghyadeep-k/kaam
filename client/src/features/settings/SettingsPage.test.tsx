import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { ThemeProvider } from '../../app/ThemeProvider';
import { createTask } from '../../data';
import { DataProvider } from '../../data/DataProvider';
import { testStore } from '../../data/testkit';
import { SettingsPage, backupJson } from './SettingsPage';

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
});
