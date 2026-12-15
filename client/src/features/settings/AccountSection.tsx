import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { DISPLAY_NAME_MAX, passwordProblem, type SessionInfo } from '@kaam/shared';
import { Button, confirm, showToast } from '../../components';
import {
  AuthError,
  changePassword,
  deleteAccount,
  listSessions,
  logOut,
  revokeOtherSessions,
  revokeSession,
  unsyncedChanges,
  updateDisplayName,
  useAccount,
  type Account,
} from '../../data/account';
import { PasswordField, Field, authErrorSummary } from '../auth';
import { Row, Section } from './parts';
import styles from './AccountSection.module.css';
import page from './SettingsPage.module.css';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Settings › Account. Renders nothing unless an account is signed in on this device. */
export function AccountSection() {
  const state = useAccount();
  if (state.status !== 'signed-in') return null;
  return <AccountBody account={state.account} />;
}

function AccountBody({ account }: { account: Account }) {
  const { hash } = useLocation();
  useEffect(() => {
    if (hash === '#account') document.getElementById('account')?.scrollIntoView?.();
  }, [hash]);
  return (
    <>
      <Section title="Account" id="account">
        <Rows account={account} />
        <PasswordForm account={account} />
        <Sessions />
        <LogOut />
      </Section>
      <DeleteAccount account={account} />
    </>
  );
}

function Rows({ account }: { account: Account }) {
  const [name, setName] = useState(account.user.name);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const editRef = useRef<HTMLSpanElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const was = useRef(false);
  const errId = useId();

  useEffect(() => {
    if (editing) inputRef.current?.focus();
    else if (was.current) editRef.current?.querySelector('button')?.focus();
    was.current = editing;
  }, [editing]);

  async function save(e: FormEvent) {
    e.preventDefault();
    const next = draft.trim();
    if (next.length > DISPLAY_NAME_MAX) {
      setError(`Use at most ${DISPLAY_NAME_MAX} characters.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const user = await updateDisplayName(next);
      setName(user.name);
      setEditing(false);
      showToast({ message: 'Display name updated' });
    } catch (err) {
      setError(authErrorSummary(err, account.serverName));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Row label="Username">
        <span data-testid="account-username">{account.user.username}</span>
      </Row>
      <Row label="Display name">
        {editing ? (
          <form className={styles.nameForm} onSubmit={save}>
            <input
              ref={inputRef}
              className={styles.nameInput}
              aria-label="Display name"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errId : undefined}
              value={draft}
              maxLength={DISPLAY_NAME_MAX + 16}
              autoComplete="name"
              onChange={(e) => setDraft(e.target.value)}
            />
            {error && (
              <p id={errId} className={styles.error}>
                {error}
              </p>
            )}
            <div className={page.actions}>
              <Button variant="primary" size="sm" type="submit" disabled={busy}>
                Save
              </Button>
              <Button
                variant="outlineSoft"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setEditing(false);
                  setError(null);
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <span ref={editRef} className={styles.inline}>
            <span data-testid="account-name">{name || 'Not set'}</span>
            <Button
              variant="outlineSoft"
              size="xs"
              onClick={() => {
                setDraft(name);
                setEditing(true);
              }}
              aria-label="Edit display name"
            >
              Edit
            </Button>
          </span>
        )}
      </Row>
      <Row label="Server">
        <span data-testid="account-server">
          {account.serverName} <span className={styles.muted}>{account.serverUrl}</span>
        </span>
      </Row>
    </>
  );
}

function PasswordForm({ account }: { account: Account }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [errors, setErrors] = useState<{ current?: string; next?: string }>({});
  const [summary, setSummary] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const currentRef = useRef<HTMLInputElement>(null);
  const nextRef = useRef<HTMLInputElement>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const errs: { current?: string; next?: string } = {};
    if (!current) errs.current = 'Enter your current password.';
    const problem = passwordProblem(next, account.user.username);
    if (problem) errs.next = problem;
    setErrors(errs);
    setSummary(null);
    if (errs.current || errs.next) {
      (errs.current ? currentRef : nextRef).current?.focus();
      return;
    }
    setBusy(true);
    try {
      await changePassword(current, next);
      setCurrent('');
      setNext('');
      showToast({ message: 'Password changed. Other devices were signed out.' });
    } catch (err) {
      if (err instanceof AuthError && err.status !== 429 && err.status !== 503) {
        if (err.field === 'current') {
          setErrors({ current: err.message });
          currentRef.current?.focus();
          return;
        }
        if (err.field === 'password') {
          setErrors({ next: err.message });
          nextRef.current?.focus();
          return;
        }
      }
      setSummary(authErrorSummary(err, account.serverName));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.sub} onSubmit={submit} noValidate aria-labelledby="pw-h">
      <h3 id="pw-h" className={styles.h3}>
        Change password
      </h3>
      <div className={styles.form}>
        <PasswordField
          label="Current password"
          autoComplete="current-password"
          inputRef={currentRef}
          value={current}
          error={errors.current}
          onChange={(e) => setCurrent(e.target.value)}
        />
        <PasswordField
          label="New password"
          autoComplete="new-password"
          help="Use 12 or more characters."
          inputRef={nextRef}
          value={next}
          error={errors.next}
          onChange={(e) => setNext(e.target.value)}
        />
        <div aria-live="polite">{summary && <p className={styles.error}>{summary}</p>}</div>
        <div className={page.actions}>
          <Button variant="outlineSoft" size="sm" type="submit" disabled={busy}>
            {busy ? 'Changing…' : 'Change password'}
          </Button>
        </div>
      </div>
    </form>
  );
}

function Sessions() {
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    let live = true;
    listSessions().then(
      (list) => {
        if (live) {
          setSessions([...list].sort((a, b) => Number(b.current) - Number(a.current)));
          setError(null);
        }
      },
      (err: unknown) => {
        if (live) setError(err instanceof Error ? err.message : "Couldn't load sessions.");
      },
    );
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => load(), [load]);

  async function revoke(s: SessionInfo) {
    setBusy(true);
    try {
      await revokeSession(s.id);
      setSessions((list) => list?.filter((x) => x.id !== s.id) ?? null);
      showToast({ message: 'Session revoked' });
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : "Couldn't revoke the session.",
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  }

  async function revokeOthers() {
    const ok = await confirm({
      title: 'Sign out everywhere else?',
      body: 'Every other device will need to log in again. This device stays signed in.',
      confirmLabel: 'Sign out others',
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await revokeOtherSessions();
      setSessions((list) => list?.filter((x) => x.current) ?? null);
      showToast({ message: 'Signed out everywhere else' });
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : "Couldn't sign out the other devices.",
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  }

  const others = sessions?.some((s) => !s.current) ?? false;
  return (
    <div className={styles.sub}>
      <h3 className={styles.h3}>Sessions</h3>
      {error && <p className={styles.error}>{error}</p>}
      {!sessions && !error && <p className={page.note}>Loading…</p>}
      {sessions && (
        <ul className={styles.sessions} aria-label="Sessions">
          {sessions.map((s) => (
            <li key={s.id} className={styles.session}>
              <div className={styles.sessionInfo}>
                <span className={styles.sessionLabel}>
                  {s.label || 'Unnamed device'}
                  {s.current && <span className={styles.badge}>This device</span>}
                </span>
                <span className={styles.sessionMeta}>
                  Last seen {new Date(s.lastSeen).toLocaleString()}
                </span>
              </div>
              {!s.current && (
                <Button
                  variant="outlineSoft"
                  size="sm"
                  disabled={busy}
                  aria-label={`Revoke ${s.label || 'unnamed device'}`}
                  onClick={() => void revoke(s)}
                >
                  Revoke
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className={page.actions}>
        <Button
          variant="outlineSoft"
          size="sm"
          disabled={busy || !others}
          onClick={() => void revokeOthers()}
        >
          Sign out everywhere else
        </Button>
      </div>
    </div>
  );
}

/**
 * `logOut` resolves `{ revoked }`: false when the server could not be told, so the session stays
 * valid there until it expires.
 */
function noteRevoked(result: unknown): void {
  if ((result as { revoked?: boolean } | undefined)?.revoked === false) {
    showToast({
      message:
        "Signed out on this device. The server couldn't be reached, so this session stays active until it expires — use Sign out everywhere from another device to end it now.",
      timeoutMs: 15000,
    });
  }
}

function LogOut() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    try {
      const n = await unsyncedChanges();
      if (n > 0) {
        const ok = await confirm({
          title: 'Log out and lose changes?',
          body: `${plural(n, "change hasn't", "changes haven't")} synced and will be lost.`,
          confirmLabel: 'Log out anyway',
          danger: true,
        });
        if (!ok) return;
        noteRevoked(await logOut({ discardUnsynced: true }));
      } else {
        try {
          noteRevoked(await logOut({ discardUnsynced: false }));
        } catch (err) {
          // Something changed while logging out: it did not sync, so ask before discarding.
          if (!(err instanceof AuthError && err.status === 409)) throw err;
          const left = await unsyncedChanges();
          const ok = await confirm({
            title: 'Log out and lose changes?',
            body: `${plural(Math.max(left, 1), "change hasn't", "changes haven't")} synced and will be lost.`,
            confirmLabel: 'Log out anyway',
            danger: true,
          });
          if (!ok) return;
          noteRevoked(await logOut({ discardUnsynced: true }));
        }
      }
      void navigate('/', { replace: true });
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : "Couldn't log out.",
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.sub}>
      <h3 className={styles.h3}>Log out</h3>
      <p className={page.p}>
        Kaam syncs first, then removes this account&apos;s data from this device.
      </p>
      <div className={page.actions}>
        <Button variant="outlineSoft" size="sm" disabled={busy} onClick={() => void run()}>
          Log out
        </Button>
      </div>
    </div>
  );
}

function DeleteAccount({ account }: { account: Account }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const panelId = useId();
  const username = account.user.username;
  const ready = password !== '' && typed.trim().toLowerCase() === username && !busy;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    setSummary(null);
    try {
      await deleteAccount(password);
      showToast({ message: 'Account deleted' });
      void navigate('/', { replace: true });
    } catch (err) {
      if (err instanceof AuthError && (err.field === 'password' || err.field === 'current')) {
        setError(err.message);
      } else setSummary(authErrorSummary(err, account.serverName));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title="Delete account">
      <p className={styles.dangerNote}>
        Deletes your account and all its tasks on {account.serverName}, and removes the data from
        this device. This can&apos;t be undone.
      </p>
      <div className={page.actions}>
        <Button
          variant="dangerText"
          size="sm"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? 'Cancel' : 'Delete account…'}
        </Button>
      </div>
      {open && (
        <form id={panelId} className={styles.form} onSubmit={submit} noValidate>
          <PasswordField
            label="Password"
            autoComplete="current-password"
            value={password}
            error={error}
            onChange={(e) => {
              setPassword(e.target.value);
              setError(null);
            }}
          />
          <Field
            label={`Type ${username} to confirm`}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          <div aria-live="polite">{summary && <p className={styles.error}>{summary}</p>}</div>
          <div className={page.actions}>
            <Button variant="danger" size="sm" type="submit" disabled={!ready}>
              {busy ? 'Deleting…' : 'Delete account'}
            </Button>
          </div>
        </form>
      )}
    </Section>
  );
}
