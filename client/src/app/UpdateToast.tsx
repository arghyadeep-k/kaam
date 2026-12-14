import { useEffect, useState } from 'react';
import styles from './UpdateToast.module.css';

const HOUR = 60 * 60 * 1000;

/** Checks for a new worker every 60 minutes and whenever the tab becomes visible again. */
function watchForUpdates(reg: ServiceWorkerRegistration): () => void {
  const check = () => {
    if (navigator.onLine !== false) reg.update().catch(() => undefined);
  };
  const timer = setInterval(check, HOUR);
  const onVisible = () => {
    if (document.visibilityState === 'visible') check();
  };
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

type UpdateFn = (reload?: boolean) => Promise<void>;

/**
 * Registers the service worker (production only) and, when a new version is waiting, offers
 * "New version available · Reload". It never reloads by itself, so offline edits are not interrupted.
 */
export function UpdateToast({ test }: { test?: { waiting: boolean; onReload: () => void } }) {
  const [waiting, setWaiting] = useState(test?.waiting ?? false);
  const [update, setUpdate] = useState<UpdateFn | null>(null);

  useEffect(() => {
    if (test || !import.meta.env.PROD || !('serviceWorker' in navigator)) return;
    let cancelled = false;
    let stopWatching: (() => void) | null = null;
    void import('virtual:pwa-register').then(({ registerSW }) => {
      if (cancelled) return;
      const fn = registerSW({
        onNeedRefresh: () => setWaiting(true),
        onRegisteredSW: (_url, reg) => {
          if (reg && !cancelled) stopWatching = watchForUpdates(reg);
        },
        onRegisterError: (e) => console.warn('[kaam] service worker registration failed', e),
      });
      setUpdate(() => fn);
    });
    return () => {
      cancelled = true;
      stopWatching?.();
    };
  }, [test]);

  if (!waiting) return null;
  return (
    <div role="status" className={styles.toast}>
      <span>New version available ·</span>{' '}
      <button
        type="button"
        className={styles.btn}
        onClick={() => (test ? test.onReload() : void update?.(true))}
      >
        Reload
      </button>
    </div>
  );
}
