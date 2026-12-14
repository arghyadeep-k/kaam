import { useSyncExternalStore } from 'react';
import styles from './Toasts.module.css';

export interface ToastAction {
  label: string;
  onClick: () => void;
}
export interface Toast {
  id: number;
  message: string;
  action?: ToastAction;
  tone: 'info' | 'error';
}

let toasts: Toast[] = [];
let nextId = 1;
const timers = new Map<number, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function dismissToast(id: number): void {
  const t = timers.get(id);
  if (t) clearTimeout(t);
  timers.delete(id);
  if (!toasts.some((x) => x.id === id)) return;
  toasts = toasts.filter((x) => x.id !== id);
  emit();
}

/**
 * Shows a toast in the phone toast region. Lives at module level so it survives tab changes (each
 * phone screen is its own route element). Undo toasts last 7 seconds, errors 8, others 4.
 */
export function showToast(
  message: string,
  opts: { action?: ToastAction; tone?: 'info' | 'error'; ms?: number } = {},
): number {
  const id = nextId++;
  const tone = opts.tone ?? 'info';
  const toast: Toast = { id, message, tone, ...(opts.action ? { action: opts.action } : {}) };
  // One at a time keeps the region from piling up over the tab bar.
  for (const old of toasts) dismissToast(old.id);
  toasts = [...toasts, toast];
  emit();
  const ms = opts.ms ?? (opts.action ? 7000 : tone === 'error' ? 8000 : 4000);
  timers.set(
    id,
    setTimeout(() => dismissToast(id), ms),
  );
  return id;
}

/** Test helper. */
export function clearToasts(): void {
  for (const t of [...toasts]) dismissToast(t.id);
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
const snapshot = () => toasts;

/** The one toast region. `role="status"` is always mounted so screen readers announce what appears in it. */
export function ToastRegion({ lift = true }: { lift?: boolean }) {
  const list = useSyncExternalStore(subscribe, snapshot, snapshot);
  return (
    <div role="status" aria-live="polite" className={lift ? styles.region : styles.regionLow}>
      {list.map((t) => (
        <div key={t.id} className={`${styles.toast} ${t.tone === 'error' ? styles.error : ''}`}>
          <span className={styles.msg}>{t.message}</span>
          {t.action && (
            <button
              type="button"
              className={styles.action}
              onClick={() => {
                const a = t.action;
                dismissToast(t.id);
                a?.onClick();
              }}
            >
              {t.action.label}
            </button>
          )}
          <button
            type="button"
            className={styles.close}
            aria-label="Dismiss"
            onClick={() => dismissToast(t.id)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
