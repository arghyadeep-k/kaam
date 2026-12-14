import { RouterProvider } from 'react-router/dom';
import { DataProvider } from '../data';
import { StoreNotices } from './StoreNotices';
import { SignInProvider } from './SignIn';
import { ThemeProvider } from './ThemeProvider';
import { UpdateToast } from './UpdateToast';
import { router } from './routes';

export function App() {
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
