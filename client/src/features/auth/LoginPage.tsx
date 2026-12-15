import { useId, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { normalizeUsername, usernameProblem } from '@kaam/shared';
import { Button } from '../../components';
import { AuthError, logIn, reLogin, type Account } from '../../data/account';
import { AuthLayout } from './AuthLayout';
import { authErrorSummary } from './errors';
import { Field, PasswordField } from './Field';
import { authHref, safeNext } from './nav';
import { ServerRow } from './ServerRow';
import { useOnline } from './useOnline';
import { useServer } from './useServer';
import styles from './AuthPage.module.css';

interface FieldErrors {
  username?: string;
  password?: string;
}

/**
 * Log in. With `relogin`, the session of this device's account expired: the server and username
 * are fixed to that account and the app stays usable behind this page.
 */
export function LoginPage({ relogin }: { relogin?: Account }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const next = safeNext(params.get('next'));
  const server = useServer(relogin && { url: relogin.serverUrl, name: relogin.serverName });
  const online = useOnline();
  const [username, setUsername] = useState(relogin?.user.username ?? '');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [summary, setSummary] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [forgot, setForgot] = useState(false);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const forgotId = useId();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending || !online || server.pending) return;
    const name = normalizeUsername(username);
    const errs: FieldErrors = {};
    if (!name) errs.username = 'Enter your username.';
    else {
      const p = usernameProblem(name);
      if (p) errs.username = p;
    }
    if (!password) errs.password = 'Enter your password.';
    setFieldErrors(errs);
    setSummary(null);
    if (errs.username || errs.password) {
      (errs.username ? usernameRef : passwordRef).current?.focus();
      return;
    }
    setPending(true);
    try {
      if (relogin)
        await (reLogin as (p: string, remember?: boolean) => Promise<void>)(password, remember);
      else await logIn({ serverUrl: server.url, username: name, password, remember });
      void navigate(next ?? '/', { replace: true });
    } catch (err) {
      if (err instanceof AuthError && err.status !== 429 && err.status !== 503) {
        if (err.field === 'username') {
          setFieldErrors({ username: err.message });
          usernameRef.current?.focus();
          return;
        }
        if (err.field === 'password') {
          setFieldErrors({ password: err.message });
          passwordRef.current?.focus();
          return;
        }
      }
      setSummary(authErrorSummary(err, server.name));
    } finally {
      setPending(false);
    }
  }

  const serverParam = params.get('server');
  return (
    <AuthLayout serverName={server.name} foreignHost={server.foreign ? server.host : null}>
      <div className={styles.head}>
        <h1 className={styles.title}>Welcome back</h1>
        <p className={styles.sub}>
          {relogin
            ? 'Your session expired. Changes are kept on this device and sync after you log in.'
            : 'Log in to pick up where you left off.'}
        </p>
      </div>

      <ServerRow server={server} caption="Logging in on server" locked={!!relogin} />

      {server.setupRequired && (
        <p className={styles.banner}>This server has no accounts yet — see the README.</p>
      )}
      {!online && (
        <p className={styles.banner} role="status">
          You&apos;re offline. Connect to sign in.
        </p>
      )}

      <form className={styles.form} onSubmit={submit} noValidate>
        <Field
          label="Username"
          placeholder="e.g. arghya"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          inputRef={usernameRef}
          value={username}
          readOnly={!!relogin}
          error={fieldErrors.username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <PasswordField
          label="Password"
          placeholder="Your password"
          autoComplete="current-password"
          inputRef={passwordRef}
          value={password}
          error={fieldErrors.password}
          describedBy={forgot ? forgotId : undefined}
          onChange={(e) => setPassword(e.target.value)}
          labelAction={
            <button
              type="button"
              className={styles.textButton}
              aria-expanded={forgot}
              aria-controls={forgotId}
              onClick={() => setForgot((f) => !f)}
            >
              Forgot password?
            </button>
          }
        />
        {forgot && (
          <p id={forgotId} role="note" className={styles.note}>
            Passwords on {server.name} are reset by its admin. Ask them to reset yours, then log in
            with the new one.
          </p>
        )}
        <label className={styles.remember}>
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
          />
          <span>Keep me signed in on this device</span>
        </label>
        <div aria-live="polite" className={styles.summary}>
          {summary && <p className={styles.summaryText}>{summary}</p>}
        </div>
        <Button
          variant="primary"
          type="submit"
          className={styles.submit}
          disabled={pending || !online || !!server.pending}
        >
          {pending ? 'Logging in…' : 'Log in'}
        </Button>
      </form>

      {relogin ? (
        <p className={styles.cross}>
          <Link to={next ?? '/'} replace className={styles.link}>
            Not now
          </Link>
        </p>
      ) : (
        <p className={styles.cross}>
          New here?{' '}
          <Link to={authHref('/signup', { server: serverParam, next })} className={styles.link}>
            Create an account
          </Link>
        </p>
      )}
    </AuthLayout>
  );
}
