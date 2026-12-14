import type { ReactNode } from 'react';
import { createBrowserRouter, Navigate, Outlet, useLocation, type RouteObject } from 'react-router';
import { layoutRedirect } from './layoutRedirect';
import { useIsPhone } from './useMediaQuery';
import { ComponentGallery } from './ComponentGallery';
import { CalendarPage } from '../features/desktop/CalendarPage';
import { SettingsPage } from '../features/settings/SettingsPage';
import { TasksPage } from '../features/desktop/TasksPage';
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
        element: <Screen desktop={<TasksPage />} />,
      },
      {
        path: '/calendar',
        element: <Screen desktop={<CalendarPage />} phone={<CalendarScreen />} />,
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
      { path: '/settings', element: <SettingsPage /> },
      { path: '/dev/components', element: <ComponentGallery /> },
      ...devRoutes,
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
];

export const router = createBrowserRouter(routes);
