import { Navigate, Outlet, useLocation } from 'react-router';
import { ToastRegion } from '../components/Toast';
import { useAccount } from '../data/account';
import { DataProvider } from '../data/DataProvider';
import { LandingPage, LoginPage, SignupPage, safeNext } from '../features/auth';
import { StoreNotices } from './StoreNotices';
import { ThemeProvider } from './ThemeProvider';
import { PHONE_QUERY, useMediaQuery } from './useMediaQuery';

/** The app-shell placeholder shown while the account state is being read (no flash of the landing page). */
export function AppSkeleton() {
  return <div aria-busy="true" style={{ minHeight: '100vh', background: 'var(--bg)' }} />;
}

/** What a signed-out visitor can reach: the landing page, Log in and Sign up. Everything else asks to log in. */
function SignedOut() {
  const { pathname, search } = useLocation();
  if (pathname === '/') return <LandingPage />;
  if (pathname === '/login') return <LoginPage />;
  if (pathname === '/signup') return <SignupPage />;
  const next = encodeURIComponent(pathname + search);
  return <Navigate to={`/login?next=${next}`} replace />;
}

/**
 * Root route: decides by account state what the router shows. Signed in, the app's screens run
 * inside the data provider (one provider per account, so another account never sees this one's
 * data); signed out, only the public pages exist.
 */
export function AccountGate() {
  const account = useAccount();
  const phone = useMediaQuery(PHONE_QUERY);
  if (account.status === 'loading') return <AppSkeleton />;
  if (account.status === 'signed-out') {
    return (
      <ThemeProvider>
        <SignedOut />
        {/* Notices raised while signing out (e.g. "the server couldn't be told") land here. */}
        <ToastRegion placement={phone ? 'phone' : 'desktop'} lift={false} />
      </ThemeProvider>
    );
  }
  const { serverUrl, user } = account.account;
  return (
    <DataProvider key={`${serverUrl}|${user.id}`}>
      {/* Inside the data provider: the theme is saved in this account's database. */}
      <ThemeProvider>
        <StoreNotices />
        <Outlet />
      </ThemeProvider>
    </DataProvider>
  );
}

/**
 * `/login` and `/signup` while signed in. An expired session (`sessionValid: false`) shows Log in
 * for that account; otherwise there is nothing to do here, so go on to the app.
 */
export function SignedInAuthRoute({ page }: { page: 'login' | 'signup' }) {
  const account = useAccount();
  const { search } = useLocation();
  if (account.status !== 'signed-in') return null;
  if (page === 'login' && !account.sessionValid) return <LoginPage relogin={account.account} />;
  const next = safeNext(new URLSearchParams(search).get('next'));
  return <Navigate to={next ?? '/'} replace />;
}
