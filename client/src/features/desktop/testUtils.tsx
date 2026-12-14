import type { ReactNode } from 'react';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { DataProvider } from '../../data/DataProvider';
import { testStore } from '../../data/testkit';
import { DesktopProviders } from './DesktopProviders';

/** Renders `ui` at `url` inside a data store, a memory router and the desktop providers. */
export async function renderDesktop(ui: ReactNode, url = '/tasks', providers = true) {
  const store = await testStore();
  const router = createMemoryRouter(
    [{ path: '*', element: providers ? <DesktopProviders>{ui}</DesktopProviders> : ui }],
    {
      initialEntries: [url],
    },
  );
  const result = render(
    <DataProvider store={store}>
      <RouterProvider router={router} />
    </DataProvider>,
  );
  return { store, router, ...result };
}
