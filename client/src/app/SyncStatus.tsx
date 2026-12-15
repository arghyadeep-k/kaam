import { useEffect, useRef, useState } from 'react';
import { SyncDot } from '../components';
import { describeStatus, useSettings, useSyncActions, useSyncStatus } from '../data';
import { useSignInControl } from './SignIn';
import styles from './SyncStatus.module.css';

/** Server name from settings, falling back to the address the app was loaded from. */
export function useServerName(): string {
  const settings = useSettings();
  return settings?.serverName || (typeof location !== 'undefined' ? location.host : '');
}

/**
 * Status line with its dot. The state text is always the real state; sync issues are a separate
 * "· N issues" button that opens the issues list. A failing server or an expired session turn the
 * state text itself into a button.
 */
export function SyncStatus() {
  const { reopen: onSignIn } = useSignInControl();
  const status = useSyncStatus();
  const { label, dot, issues } = describeStatus(status);
  const [open, setOpen] = useState(false);
  const signedOut = status.state === 'signedOut';
  const failing = status.state === 'error';
  const inner = (
    <>
      <SyncDot status={dot} />
      <span data-testid="sync-status">{label}</span>
    </>
  );
  return (
    <>
      <span className={styles.line}>
        {failing || signedOut ? (
          <button
            type="button"
            className={`${styles.status} ${styles.button}`}
            onClick={() => (signedOut ? onSignIn() : setOpen(true))}
            aria-haspopup="dialog"
          >
            {inner}
          </button>
        ) : (
          <span className={styles.status} role="status">
            {inner}
          </span>
        )}
        {issues > 0 && (
          <button
            type="button"
            className={`${styles.status} ${styles.button} ${styles.issues}`}
            data-testid="sync-issues"
            onClick={() => setOpen(true)}
            aria-haspopup="dialog"
          >
            · {issues} {issues === 1 ? 'issue' : 'issues'}
          </button>
        )}
      </span>
      {open && <IssuesDialog onClose={() => setOpen(false)} />}
    </>
  );
}

/** A native modal <dialog>: the browser traps focus, handles Escape, and restores focus on close. */
function IssuesDialog({ onClose }: { onClose: () => void }) {
  const status = useSyncStatus();
  const { dismissIssue, dismissAllIssues, syncNow } = useSyncActions();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const opener = document.activeElement as HTMLElement | null;
    if (typeof d.showModal === 'function') d.showModal();
    else d.setAttribute('open', '');
    return () => {
      if (typeof d.close === 'function') d.close();
      else d.removeAttribute('open');
      if (opener && document.contains(opener)) opener.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="sync-issues-title"
      className={styles.dialog}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <h2 id="sync-issues-title" className={styles.title}>
        Sync issues
      </h2>
      {status.issues.length === 0 ? (
        <p className={styles.note}>
          {status.state === 'error'
            ? `${status.errorMessage ? `The server said: ${status.errorMessage}. ` : 'The server did not answer properly. '}Kaam will retry automatically.`
            : 'No issues.'}
        </p>
      ) : (
        <ul className={styles.list}>
          {status.issues.map((i) => (
            <li key={i.opId} className={styles.item}>
              <span>
                <strong>
                  {i.entity} {i.id.slice(0, 8)}
                </strong>
                <br />
                {i.reason}
              </span>
              <button
                type="button"
                className={styles.link}
                onClick={() => void dismissIssue(i.opId)}
              >
                Dismiss
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className={styles.actions}>
        {status.issues.length > 1 && (
          <button type="button" className={styles.link} onClick={() => void dismissAllIssues()}>
            Dismiss all
          </button>
        )}
        {status.state === 'error' && (
          <button type="button" className={styles.link} onClick={() => void syncNow()}>
            Retry now
          </button>
        )}
        <button type="button" className={styles.primary} onClick={onClose}>
          Close
        </button>
      </div>
    </dialog>
  );
}
