import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import {
  DISPLAY_NAME_MAX,
  normalizeUsername,
  passwordProblem,
  usernameProblem,
} from '@kaam/shared';
import { Button } from '../../components';
import { AuthError, signUp } from '../../data/account';
import { AuthLayout } from './AuthLayout';
import { authErrorSummary } from './errors';
import { Field, PasswordField } from './Field';
import { authHref, safeNext } from './nav';
import { ServerRow } from './ServerRow';
import { useOnline } from './useOnline';
import { useServer } from './useServer';
import styles from './AuthPage.module.css';

interface FieldErrors {
  name?: string;
  username?: string;
  password?: string;
}

export function SignupPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const next = safeNext(params.get('next'));
  const server = useServer();
  const online = useOnline();
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [summary, setSummary] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const focusField = (k: 'name' | 'username' | 'password') =>
    ({ name: nameRef, username: usernameRef, password: passwordRef })[k].current?.focus();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending || !online || server.pending) return;
    const user = normalizeUsername(username);
    const errs: FieldErrors = {};
    if (!user) errs.username = 'Choose a username.';
    else {
      const p = usernameProblem(user);
      if (p) errs.username = p;
    }
    if (!password) errs.password = 'Choose a password.';
    else {
      const p = passwordProblem(password, user);
      if (p) errs.password = p;
    }
    if (name.trim().length > DISPLAY_NAME_MAX) {
      errs.name = `Use at most ${DISPLAY_NAME_MAX} characters.`;
    }
    setFieldErrors(errs);
    setSummary(null);
    const first = (['name', 'username', 'password'] as const).find((k) => errs[k]);
    if (first) {
      focusField(first);
      return;
    }
    setPending(true);
    try {
      await signUp({
        serverUrl: server.url,
        username: user,
        password,
        remember: true,
        ...(name.trim() ? { name: name.trim() } : {}),
      });
      void navigate(next ?? '/', { replace: true });
    } catch (err) {
      const f = err instanceof AuthError ? err.field : null;
      if (
        err instanceof AuthError &&
        err.status !== 429 &&
        err.status !== 503 &&
        (f === 'name' || f === 'username' || f === 'password')
      ) {
        setFieldErrors({ [f]: err.message });
        focusField(f);
        return;
      }
      setSummary(authErrorSummary(err, server.name));
    } finally {
      setPending(false);
    }
  }

  const serverParam = params.get('server');
  const loginHref = authHref('/login', { server: serverParam, next });
  const closed = server.signups === 'closed' || server.setupRequired;
  return (
    <AuthLayout serverName={server.name} foreignHost={server.foreign ? server.host : null}>
      <div className={styles.head}>
        <h1 className={styles.title}>Create your account</h1>
        <p className={styles.sub}>Pick a username and password for this server.</p>
      </div>

      <ServerRow server={server} caption="Signing up on server" />

      {closed ? (
        <div className={styles.closed}>
          <p>
            {server.setupRequired
              ? 'This server has no accounts yet — see the README.'
              : `Sign-ups are closed on ${server.name}. Ask its admin for an account.`}
          </p>
          <Link to={loginHref} className={styles.outlineLink}>
            Log in
          </Link>
        </div>
      ) : (
        <>
          {!online && (
            <p className={styles.banner} role="status">
              You&apos;re offline. Connect to sign in.
            </p>
          )}
          <form className={styles.form} onSubmit={submit} noValidate>
            <Field
              label="Name"
              optional
              placeholder="How should we greet you?"
              autoComplete="name"
              inputRef={nameRef}
              value={name}
              error={fieldErrors.name}
              onChange={(e) => setName(e.target.value)}
            />
            <Field
              label="Username"
              placeholder="e.g. arghya"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              help="Letters, numbers, dots, dashes and underscores."
              inputRef={usernameRef}
              value={username}
              error={fieldErrors.username}
              onChange={(e) => setUsername(e.target.value)}
            />
            <PasswordField
              label="Password"
              placeholder="At least 12 characters"
              autoComplete="new-password"
              help="Use 12 or more characters. A short phrase works well."
              inputRef={passwordRef}
              value={password}
              error={fieldErrors.password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <div aria-live="polite" className={styles.summary}>
              {summary && <p className={styles.summaryText}>{summary}</p>}
            </div>
            <Button
              variant="primary"
              type="submit"
              className={styles.submit}
              disabled={pending || !online || !!server.pending}
            >
              {pending ? 'Creating account…' : 'Create account'}
            </Button>
          </form>
          <p className={styles.cross}>
            Already have an account?{' '}
            <Link to={loginHref} className={styles.link}>
              Log in
            </Link>
          </p>
        </>
      )}
    </AuthLayout>
  );
}
