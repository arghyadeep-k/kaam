import { RouterProvider } from 'react-router/dom';
import { DataProvider } from '../data';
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
        </SignInProvider>
      </ThemeProvider>
    </DataProvider>
  );
}
