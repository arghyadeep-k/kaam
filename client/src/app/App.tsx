import { useEffect } from 'react';
import { RouterProvider } from 'react-router/dom';
import { DataProvider } from '../data';
import { StoreNotices } from './StoreNotices';
import { SignInProvider } from './SignIn';
import { ThemeProvider } from './ThemeProvider';
import { UpdateToast } from './UpdateToast';
import { preloadScreens, router } from './routes';

export function App() {
  useEffect(preloadScreens, []);
  return (
    <DataProvider>
      <ThemeProvider>
        <SignInProvider>
          <RouterProvider router={router} />
          <UpdateToast />
          <StoreNotices />
        </SignInProvider>
      </ThemeProvider>
    </DataProvider>
  );
}
