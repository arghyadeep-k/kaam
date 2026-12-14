import { useId, useState, useSyncExternalStore } from 'react';
import { Button } from './Button';
import { Modal } from './Dialog';
import styles from './confirm.module.css';

export interface ConfirmOptions {
  title: string;
  body?: string;
  confirmLabel?: string;
  /** The confirm button is drawn in the danger colour. */
  danger?: boolean;
}

export interface PromptOptions {
  title: string;
  /** Label of the text field. */
  label: string;
  initial?: string;
  placeholder?: string;
  confirmLabel?: string;
  /**
   * Runs with the trimmed text before the dialog closes. Return a message (or throw) to keep the
   * dialog open with that error; return nothing to accept.
   */
  submit?: (value: string) => Promise<string | void> | string | void;
}

type Pending = { id: number } & (
  | { kind: 'confirm'; opts: ConfirmOptions; resolve: (ok: boolean) => void }
  | { kind: 'prompt'; opts: PromptOptions; resolve: (value: string | null) => void }
);
let nextId = 1;

let queue: Pending[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const snapshot = () => queue[0] ?? null;

function settle(p: Pending) {
  queue = queue.filter((x) => x !== p);
  emit();
}

/** Asks a yes/no question in a dialog. Resolves false on Cancel, Escape or a click outside. */
export function confirm(opts: ConfirmOptions): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    queue = [...queue, { id: nextId++, kind: 'confirm', opts, resolve }];
    emit();
  });
}

/** Asks for a line of text. Resolves with the trimmed text, or null when cancelled. */
export function prompt(opts: PromptOptions): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    queue = [...queue, { id: nextId++, kind: 'prompt', opts, resolve }];
    emit();
  });
}

function ConfirmDialog({ opts, done }: { opts: ConfirmOptions; done: (ok: boolean) => void }) {
  return (
    <Modal title={opts.title} onClose={() => done(false)}>
      {opts.body && <p className={styles.body}>{opts.body}</p>}
      <div className={styles.actions}>
        <Button variant="outlineSoft" size="md" data-autofocus onClick={() => done(false)}>
          Cancel
        </Button>
        <Button variant={opts.danger ? 'danger' : 'primary'} size="md" onClick={() => done(true)}>
          {opts.confirmLabel ?? 'Confirm'}
        </Button>
      </div>
    </Modal>
  );
}

function PromptDialog({
  opts,
  done,
}: {
  opts: PromptOptions;
  done: (value: string | null) => void;
}) {
  const [value, setValue] = useState(opts.initial ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const id = useId();
  const ok = value.trim().length > 0 && !busy;
  return (
    <Modal title={opts.title} onClose={() => done(null)}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!ok) return;
          setBusy(true);
          try {
            const text = value.trim();
            const err = await opts.submit?.(text);
            if (err) setError(err);
            else done(text);
          } catch (ex) {
            setError(ex instanceof Error ? ex.message : String(ex));
          } finally {
            setBusy(false);
          }
        }}
      >
        <label htmlFor={id} className={styles.label}>
          {opts.label}
        </label>
        <input
          id={id}
          data-autofocus
          className={styles.input}
          value={value}
          placeholder={opts.placeholder}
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
          <Button variant="ghost" size="md" onClick={() => done(null)}>
            Cancel
          </Button>
          <Button variant="primary" size="md" type="submit" disabled={!ok}>
            {opts.confirmLabel ?? 'OK'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Shows the open confirm/prompt dialog, if any. Mount it once in each shell. */
export function ConfirmHost() {
  const p = useSyncExternalStore(subscribe, snapshot, snapshot);
  if (!p) return null;
  if (p.kind === 'confirm') {
    return (
      <ConfirmDialog
        key={p.id}
        opts={p.opts}
        done={(ok) => {
          settle(p);
          p.resolve(ok);
        }}
      />
    );
  }
  return (
    <PromptDialog
      key={p.id}
      opts={p.opts}
      done={(v) => {
        settle(p);
        p.resolve(v);
      }}
    />
  );
}
