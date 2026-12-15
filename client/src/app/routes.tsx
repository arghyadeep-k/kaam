import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, useLocation, type RouteObject } from 'react-router';
import { AccountGate, SignedInAuthRoute } from './AccountGate';
import { layoutRedirect } from './layoutRedirect';
import { useIsPhone } from './useMediaQuery';
import { TasksPage } from '../features/desktop/TasksPage';
import { FilterScreen, ListsScreen, TagsScreen, TodayScreen } from '../features/phone';

// The calendar and settings screens are separate files, fetched on first use.
const loadCalendarPage = () => import('../features/desktop/CalendarPage');
const loadCalendarScreen = () => import('../features/phone/CalendarScreen');
const loadSettingsPage = () => import('../features/settings/SettingsPage');
const CalendarPage = lazy(() => loadCalendarPage().then((m) => ({ default: m.CalendarPage })));
const CalendarScreen = lazy(() =>
  loadCalendarScreen().then((m) => ({ default: m.CalendarScreen })),
);
const SettingsPage = lazy(() => loadSettingsPage().then((m) => ({ default: m.SettingsPage })));

/**
 * Fetches the lazy screens once the app is idle. The first visit has no service worker in control
 * yet, so without this, going offline right after loading would leave Calendar and Settings
 * unreachable until the next reload.
 */
export function preloadScreens(): void {
  const go = () => {
    for (const load of [loadCalendarPage, loadCalendarScreen, loadSettingsPage]) {
      load().catch(() => undefined);
    }
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(go, { timeout: 3000 });
  else setTimeout(go, 1500);
}

/** The data-layer debug page and the component gallery exist in dev and in the e2e build only. */
const devRoutes: RouteObject[] =
  import.meta.env.DEV || import.meta.env.VITE_KAAM_TEST === '1'
    ? [
        {
          path: '/dev/data',
          lazy: async () => ({ Component: (await import('./DevData')).DevData }),
        },
        {
          path: '/dev/components',
          lazy: async () => ({ Component: (await import('./ComponentGallery')).ComponentGallery }),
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
  return <Suspense fallback={null}>{isPhone ? phone : desktop}</Suspense>;
}

export const routes: RouteObject[] = [
  {
    element: <AccountGate />,
    children: [
      {
        path: '/',
        element: <Screen />,
      },
      { path: '/login', element: <SignedInAuthRoute page="login" /> },
      { path: '/signup', element: <SignedInAuthRoute page="signup" /> },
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
      {
        path: '/settings',
        element: (
          <Suspense fallback={null}>
            <SettingsPage />
          </Suspense>
        ),
      },
      ...devRoutes,
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
];

export const router = createBrowserRouter(routes);
