import { useEffect, useState } from 'react';
import { useSignInControl } from './SignIn';
import { SyncDot } from '../components';
import { describeStatus, useSettings, useSyncActions, useSyncStatus } from '../data';
import styles from './SyncStatus.module.css';

/** Server name from settings, falling back to the address the app was loaded from. */
export function useServerName(): string {
  const settings = useSettings();
  return settings?.serverName || (typeof location !== 'undefined' ? location.host : '');
}

/** Status line with its dot. A problem state becomes a button that opens the issues list or sign-in. */
export function SyncStatus() {
  const { reopen: onSignIn } = useSignInControl();
  const status = useSyncStatus();
  const { label, dot } = describeStatus(status);
  const [open, setOpen] = useState(false);
  const hasIssues = status.issues.length > 0 || status.state === 'error';
  const signedOut = status.state === 'signedOut';
  const inner = (
    <>
      <SyncDot status={dot} />
      <span data-testid="sync-status">{label}</span>
    </>
  );
  return (
    <>
      {hasIssues || signedOut ? (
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
      {open && <IssuesDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function IssuesDialog({ onClose }: { onClose: () => void }) {
  const status = useSyncStatus();
  const { dismissIssue, dismissAllIssues, syncNow } = useSyncActions();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className={styles.backdrop}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sync-issues-title"
        className={styles.dialog}
      >
        <h2 id="sync-issues-title" className={styles.title}>
          Sync issues
        </h2>
        {status.issues.length === 0 ? (
          <p className={styles.note}>
            {status.state === 'error'
              ? 'The server did not answer properly. Kaam will retry automatically.'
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
          <button
            type="button"
            className={styles.primary}
            onClick={onClose}
            ref={(el) => el?.focus()}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
