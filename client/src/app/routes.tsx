import type { ReactNode } from 'react';
import { createBrowserRouter, Navigate, Outlet, useLocation, type RouteObject } from 'react-router';
import { Fab } from '../components';
import { DesktopShell } from './DesktopShell';
import { PhoneShell } from './PhoneShell';
import { Placeholder } from './Placeholder';
import { Sidebar } from './Sidebar';
import { layoutRedirect } from './layoutRedirect';
import { useIsPhone } from './useMediaQuery';
import { ComponentGallery } from './ComponentGallery';

/** The data-layer debug page exists in dev and in the e2e build only. */
const devRoutes: RouteObject[] =
  import.meta.env.DEV || import.meta.env.VITE_KAAM_TEST === '1'
    ? [
        {
          path: '/dev/data',
          lazy: async () => ({ Component: (await import('./DevData')).DevData }),
        },
      ]
    : [];

interface ScreenProps {
  desktop?: ReactNode;
  phone?: ReactNode;
}

/** Picks the desktop or phone screen for the viewport; redirects (keeping URL state) when the route doesn't fit. */
function Screen({ desktop, phone }: ScreenProps) {
  const isPhone = useIsPhone();
  const { pathname, search } = useLocation();
  const target = layoutRedirect(isPhone ? 'phone' : 'desktop', pathname, search);
  if (target) return <Navigate to={target} replace />;
  return isPhone ? phone : desktop;
}

function DesktopPlaceholder({
  title,
  note,
  aside,
}: {
  title: string;
  note: string;
  aside?: string;
}) {
  return (
    <DesktopShell
      sidebar={<Sidebar />}
      aside={aside ? <Placeholder title={aside} note="Right panel goes here." /> : undefined}
    >
      <Placeholder title={title} note={note} />
    </DesktopShell>
  );
}

function PhonePlaceholder({ title, note, fab }: { title: string; note: string; fab?: boolean }) {
  return (
    <PhoneShell fab={fab ? <Fab aria-label="Add task" /> : undefined}>
      <Placeholder title={title} note={note} />
    </PhoneShell>
  );
}

export const routes: RouteObject[] = [
  {
    element: <Outlet />,
    children: [
      {
        path: '/',
        element: <Screen />,
      },
      {
        path: '/tasks',
        element: (
          <Screen
            desktop={
              <DesktopPlaceholder
                title="Tasks"
                note="Desktop Tasks screen goes here (Phase 4)."
                aside="Task details"
              />
            }
          />
        ),
      },
      {
        path: '/calendar',
        element: (
          <Screen
            desktop={
              <DesktopPlaceholder
                title="Calendar"
                note="Desktop Calendar screen goes here (Phase 4)."
                aside="Unscheduled"
              />
            }
            phone={
              <PhonePlaceholder
                title="Calendar"
                note="Phone Calendar screen goes here (Phase 4)."
              />
            }
          />
        ),
      },
      {
        path: '/today',
        element: (
          <Screen
            phone={
              <PhonePlaceholder title="Today" note="Phone Today screen goes here (Phase 4)." fab />
            }
          />
        ),
      },
      {
        path: '/lists',
        element: (
          <Screen
            phone={
              <PhonePlaceholder title="Lists" note="Phone Lists screen goes here (Phase 4)." />
            }
          />
        ),
      },
      {
        path: '/filter',
        element: (
          <Screen
            phone={
              <PhonePlaceholder title="Filter" note="Phone Filter sheet goes here (Phase 4)." />
            }
          />
        ),
      },
      {
        path: '/tags',
        element: (
          <Screen
            phone={<PhonePlaceholder title="Tags" note="Phone Tags screen goes here (Phase 4)." />}
          />
        ),
      },
      { path: '/dev/components', element: <ComponentGallery /> },
      ...devRoutes,
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
];

export const router = createBrowserRouter(routes);
