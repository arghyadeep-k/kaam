import { useEffect } from 'react';
import { RouterProvider } from 'react-router/dom';
import { ThemeProvider } from './ThemeProvider';
import { UpdateToast } from './UpdateToast';
import { preloadScreens, router } from './routes';

/** The router decides what shows: the account gate (see AccountGate) wraps every route. */
export function App() {
  useEffect(preloadScreens, []);
  return (
    <ThemeProvider>
      <RouterProvider router={router} />
      <UpdateToast />
    </ThemeProvider>
  );
}
