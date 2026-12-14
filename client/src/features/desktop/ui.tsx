import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Button } from '../../components';
import { Modal } from './Modal';
import styles from './ui.module.css';

export interface ToastOptions {
  message: string;
  action?: { label: string; onClick: () => void };
  /** Milliseconds before it goes away (default 4000). */
  timeoutMs?: number;
}

export interface ConfirmOptions {
  title: string;
  body?: string;
  confirmLabel?: string;
  danger?: boolean;
}

interface UiValue {
  toast: (t: ToastOptions) => void;
  confirm: (o: ConfirmOptions) => Promise<boolean>;
}

const UiContext = createContext<UiValue | null>(null);

export function useUi(): UiValue {
  const v = useContext(UiContext);
  if (!v) throw new Error('useUi must be used inside <UiProvider>');
  return v;
}

/** The one toast region (`role="status"`) and the confirm dialog host. */
export function UiProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<(ToastOptions & { key: number }) | null>(null);
  const [asking, setAsking] = useState<{
    opts: ConfirmOptions;
    resolve: (ok: boolean) => void;
  } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const counter = useRef(0);

  const show = useCallback((t: ToastOptions) => {
    clearTimeout(timer.current);
    counter.current += 1;
    setToast({ ...t, key: counter.current });
    timer.current = setTimeout(() => setToast(null), t.timeoutMs ?? 4000);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);

  const confirm = useCallback(
    (opts: ConfirmOptions) => new Promise<boolean>((resolve) => setAsking({ opts, resolve })),
    [],
  );
  const finish = (ok: boolean) => {
    asking?.resolve(ok);
    setAsking(null);
  };

  const value = useMemo(() => ({ toast: show, confirm }), [show, confirm]);
  return (
    <UiContext.Provider value={value}>
      {children}
      <div role="status" aria-live="polite" className={styles.region}>
        {toast && (
          <div key={toast.key} className={styles.toast}>
            <span>{toast.message}</span>
            {toast.action && (
              <button
                type="button"
                className={styles.action}
                onClick={() => {
                  toast.action?.onClick();
                  setToast(null);
                }}
              >
                {toast.action.label}
              </button>
            )}
          </div>
        )}
      </div>
      {asking && (
        <Modal title={asking.opts.title} onClose={() => finish(false)}>
          {asking.opts.body && <p className={styles.body}>{asking.opts.body}</p>}
          <div className={styles.actions}>
            <Button variant="outlineSoft" size="sm" onClick={() => finish(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              className={asking.opts.danger ? styles.danger : undefined}
              onClick={() => finish(true)}
            >
              {asking.opts.confirmLabel ?? 'Confirm'}
            </Button>
          </div>
        </Modal>
      )}
    </UiContext.Provider>
  );
}
