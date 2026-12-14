import { useId, useRef, useState, type ReactNode } from 'react';
import { Button } from '../../components';
import { useModalDialog } from './Sheet';
import styles from './Dialogs.module.css';

interface BaseProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

function ModalDialog({ title, onClose, children }: BaseProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useModalDialog(ref, '[data-autofocus]');
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={styles.dialog}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <h2 id={titleId} className={styles.title}>
        {title}
      </h2>
      {children}
    </dialog>
  );
}

export interface PromptDialogProps {
  title: string;
  label: string;
  initial?: string;
  confirmLabel: string;
  placeholder?: string;
  /** Return an error string to keep the dialog open, or nothing to close it. */
  onSubmit: (value: string) => Promise<string | void> | string | void;
  onClose: () => void;
}

/** A small "type a name" dialog (new list, rename, save as list). */
export function PromptDialog({
  title,
  label,
  initial = '',
  confirmLabel,
  placeholder,
  onSubmit,
  onClose,
}: PromptDialogProps) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const id = useId();
  const ok = value.trim().length > 0 && !busy;
  return (
    <ModalDialog title={title} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!ok) return;
          setBusy(true);
          try {
            const err = await onSubmit(value.trim());
            if (err) setError(err);
            else onClose();
          } catch (ex) {
            setError(ex instanceof Error ? ex.message : String(ex));
          } finally {
            setBusy(false);
          }
        }}
      >
        <label htmlFor={id} className={styles.label}>
          {label}
        </label>
        <input
          id={id}
          data-autofocus
          className={styles.input}
          value={value}
          placeholder={placeholder}
          autoComplete="off"
          enterKeyHint="done"
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
        />
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <div className={styles.actions}>
          <Button size="lg" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button size="lg" variant="primary" type="submit" disabled={!ok}>
            {confirmLabel}
          </Button>
        </div>
      </form>
    </ModalDialog>
  );
}

export interface ConfirmDialogProps {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
}

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  danger,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  return (
    <ModalDialog title={title} onClose={onClose}>
      <p className={styles.body}>{body}</p>
      <div className={styles.actions}>
        <Button size="lg" variant="ghost" onClick={onClose} data-autofocus>
          Cancel
        </Button>
        <Button
          size="lg"
          variant="primary"
          className={danger ? styles.danger : undefined}
          onClick={async () => {
            await onConfirm();
            onClose();
          }}
        >
          {confirmLabel}
        </Button>
      </div>
    </ModalDialog>
  );
}
