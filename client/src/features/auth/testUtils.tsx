import type { ReactNode } from 'react';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';

/**
 * Renders `ui` at `url` in a memory router. `/tasks` and `/` are stub pages, so a navigation after
 * success can be seen; `router.state.location` is the current URL.
 */
export function renderAt(ui: ReactNode, url: string, path = '*') {
  const router = createMemoryRouter(
    [
      { path, element: ui },
      { path: '/tasks', element: <p>TASKS PAGE</p> },
      ...(path === '/' ? [] : [{ path: '/', element: <p>HOME PAGE</p> }]),
    ],
    { initialEntries: [url] },
  );
  return { router, ...render(<RouterProvider router={router} />) };
}
