import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Button } from '../components';
import { useSyncActions, useSyncStatus } from '../data';
import styles from './SignIn.module.css';

/**
 * Shown while the session is expired. It does not block the app: edits keep going to the local
 * database and sync after sign-in. "Not now" hides it; the status line reopens it.
 */
export function SignIn({ open, onClose }: { open: boolean; onClose: () => void }) {
  const status = useSyncStatus();
  const { login } = useSyncActions();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fieldId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const active = status.state === 'signedOut' && open;
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [active, onClose]);
  // Focus the field only when the card opens (never on a re-render), and never pull focus out of
  // something the user is typing in; hand focus back when it closes.
  useEffect(() => {
    if (!active) return;
    const prev = document.activeElement as HTMLElement | null;
    const typing = !!prev?.matches?.(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
    );
    if (!typing) inputRef.current?.focus();
    return () => {
      if (prev && prev !== document.body && document.contains(prev)) prev.focus();
    };
  }, [active]);
  if (!active) return null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(password);
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.wrap}>
      <form
        role="dialog"
        aria-labelledby={`${fieldId}-t`}
        aria-describedby={`${fieldId}-d`}
        className={styles.card}
        onSubmit={submit}
      >
        <h2 id={`${fieldId}-t`} className={styles.title}>
          Sign in to sync
        </h2>
        <p id={`${fieldId}-d`} className={styles.note}>
          Your session expired. Changes are kept on this device and will sync after you sign in.
        </p>
        <label htmlFor={fieldId} className={styles.label}>
          Password
        </label>
        <input
          id={fieldId}
          ref={inputRef}
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={styles.input}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${fieldId}-e` : undefined}
        />
        {error && (
          <p id={`${fieldId}-e`} role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <div className={styles.actions}>
          <Button variant="ghost" size="md" onClick={onClose}>
            Not now
          </Button>
          <Button variant="primary" size="md" type="submit" disabled={busy || password === ''}>
            {busy ? 'Signing in…' : 'Sign in'}
          </Button>
        </div>
      </form>
    </div>
  );
}

const SignInContext = createContext<{ reopen: () => void }>({ reopen: () => undefined });
export const useSignInControl = () => useContext(SignInContext);

/** Owns whether the sign-in card is showing: it opens whenever the session expires. */
export function SignInProvider({ children }: { children: ReactNode }) {
  const state = useSyncStatus().state;
  const [open, setOpen] = useState(true);
  const [prev, setPrev] = useState(state);
  if (prev !== state) {
    // Reopen whenever the session newly expires.
    setPrev(state);
    if (state === 'signedOut') setOpen(true);
  }
  const close = useCallback(() => setOpen(false), []);
  const value = useMemo(() => ({ reopen: () => setOpen(true) }), []);
  return (
    <SignInContext.Provider value={value}>
      {children}
      <SignIn open={open} onClose={close} />
    </SignInContext.Provider>
  );
}
