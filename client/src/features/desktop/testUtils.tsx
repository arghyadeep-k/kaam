import type { ReactNode } from 'react';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { ConfirmHost, ToastRegion } from '../../components';
import { DataProvider } from '../../data/DataProvider';
import { testStore } from '../../data/testkit';
import { DesktopProviders } from './DesktopProviders';

/**
 * Renders `ui` at `url` inside a data store, a memory router and the desktop providers (with the
 * toast region and the confirm host a screen's shell would bring).
 */
export async function renderDesktop(ui: ReactNode, url = '/tasks', providers = true) {
  const store = await testStore();
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: providers ? (
          <DesktopProviders>
            {ui}
            <ToastRegion placement="desktop" />
            <ConfirmHost />
          </DesktopProviders>
        ) : (
          ui
        ),
      },
    ],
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
