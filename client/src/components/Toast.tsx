import { useSyncExternalStore } from 'react';
import { cx } from './cx';
import styles from './Toast.module.css';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  message: string;
  action?: ToastAction;
  /** Milliseconds before it goes away. Default 4000 (7000 with an action). 0 keeps it until dismissed. */
  timeoutMs?: number;
  /** An error: drawn in the danger colour. */
  tone?: 'info' | 'error';
}

export interface Toast extends ToastOptions {
  id: number;
}

let current: Toast | null = null;
let nextId = 1;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Removes the toast with `id`, or whichever is showing when `id` is omitted. */
export function dismissToast(id?: number): void {
  if (!current || (id !== undefined && current.id !== id)) return;
  clearTimeout(timer);
  timer = undefined;
  current = null;
  emit();
}

/**
 * Shows a toast in the one toast region. The store lives at module level, so a toast survives a
 * route change (each screen mounts its own shell). One at a time: a new toast replaces the old.
 */
export function showToast(opts: ToastOptions): number {
  const id = nextId++;
  clearTimeout(timer);
  current = { ...opts, id };
  emit();
  const ms = opts.timeoutMs ?? (opts.action ? 7000 : 4000);
  if (ms > 0) timer = setTimeout(() => dismissToast(id), ms);
  return id;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
const snapshot = () => current;

export interface ToastRegionProps {
  /** desktop: bottom centre. phone: above the tab bar and the Add button. */
  placement: 'desktop' | 'phone';
  /** phone only: false when the screen has no tab bar, so the toast sits lower. */
  lift?: boolean;
}

/** The one toast region. `role="status"` is always mounted so screen readers announce what appears. */
export function ToastRegion({ placement, lift = true }: ToastRegionProps) {
  const t = useSyncExternalStore(subscribe, snapshot, snapshot);
  return (
    <div
      role="status"
      aria-live="polite"
      className={cx(
        placement === 'desktop' ? styles.desktop : lift ? styles.phone : styles.phoneLow,
      )}
    >
      {t && (
        <div key={t.id} className={cx(styles.toast, t.tone === 'error' && styles.error)}>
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
      )}
    </div>
  );
}
