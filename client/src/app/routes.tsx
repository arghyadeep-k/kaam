import type { ReactNode } from 'react';
import { createBrowserRouter, Navigate, Outlet, useLocation, type RouteObject } from 'react-router';
import { DesktopShell } from './DesktopShell';
import { Placeholder } from './Placeholder';
import { Sidebar } from './Sidebar';
import { layoutRedirect } from './layoutRedirect';
import { useIsPhone } from './useMediaQuery';
import { ComponentGallery } from './ComponentGallery';
import {
  CalendarScreen,
  FilterScreen,
  ListsScreen,
  TagsScreen,
  TodayScreen,
} from '../features/phone';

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
            phone={<CalendarScreen />}
          />
        ),
      },
      {
        path: '/today',
        element: <Screen phone={<TodayScreen />} />,
      },
      {
        path: '/lists',
        element: <Screen phone={<ListsScreen />} />,
      },
      {
        path: '/filter',
        element: <Screen phone={<FilterScreen />} />,
      },
      {
        path: '/tags',
        element: <Screen phone={<TagsScreen />} />,
      },
      { path: '/dev/components', element: <ComponentGallery /> },
      ...devRoutes,
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
];

export const router = createBrowserRouter(routes);
