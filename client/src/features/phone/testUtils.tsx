import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { DataProvider } from '../../data/DataProvider';
import { testStore } from '../../data/testkit';
import type { DataStore } from '../../data/store';
import { ConfirmHost, ToastRegion } from '../../components';

export function LocationProbe() {
  const l = useLocation();
  return <output data-testid="location">{l.pathname + l.search}</output>;
}

/** Renders `ui` inside a fresh in-memory store and a MemoryRouter at `route`. */
export async function renderPhone<T = void>(
  ui: ReactNode | ((seeded: T) => ReactNode),
  route = '/today',
  seed?: (store: DataStore) => Promise<T>,
  /** Add the toast region and confirm host (screens get them from their shell). */
  hosts = false,
) {
  const store = await testStore();
  const seeded = (seed ? await seed(store) : undefined) as T;
  const view = render(
    <DataProvider store={store}>
      <MemoryRouter initialEntries={[route]}>
        {typeof ui === 'function' ? ui(seeded) : ui}
        {hosts && (
          <>
            <ToastRegion placement="phone" />
            <ConfirmHost />
          </>
        )}
        <LocationProbe />
      </MemoryRouter>
    </DataProvider>,
  );
  return { store, seeded, ...view };
}
