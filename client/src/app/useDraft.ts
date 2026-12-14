import { useCallback, useEffect, useRef, useState } from 'react';

export interface DraftOptions {
  /** Save on every change instead of on blur. */
  commitOnChange?: boolean;
  /** Save after this many milliseconds without typing (and on blur and unmount). */
  debounceMs?: number;
}

export interface Draft {
  value: string;
  onChange: (value: string) => void;
  onFocus: () => void;
  onBlur: () => void;
  /** Save now. Resolves once the save has finished; no-op when nothing changed. */
  flush: () => Promise<void>;
}

/**
 * Local text for a field whose source of truth is the store.
 *
 * While the field has focus, what the user typed is shown and a remote change never replaces it,
 * even when the field has not been edited yet. Without focus the stored value is shown.
 * Unsaved text is saved on blur, after `debounceMs` of quiet, or when the field goes away.
 */
export function useDraft(
  remote: string,
  commit: (value: string) => void | Promise<void>,
  opts: DraftOptions = {},
): Draft {
  const { commitOnChange, debounceMs } = opts;
  const [draft, setDraft] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const dirty = useRef(false);
  const focused = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const commitRef = useRef(commit);
  useEffect(() => {
    commitRef.current = commit;
  });

  // Back to showing the stored value, unless the user is still in the field.
  const release = useCallback(() => {
    if (focused.current) return;
    draftRef.current = null;
    setDraft(null);
  }, []);

  const flush = useCallback((): Promise<void> => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (!dirty.current || draftRef.current === null) return Promise.resolve();
    dirty.current = false;
    return Promise.resolve(commitRef.current(draftRef.current)).finally(release);
  }, [release]);

  useEffect(
    () => () => {
      void flush();
    },
    [flush],
  );

  const onFocus = useCallback(() => {
    focused.current = true;
    if (draftRef.current === null) {
      draftRef.current = remote;
      dirty.current = false;
      setDraft(remote);
    }
  }, [remote]);

  const onChange = useCallback(
    (v: string) => {
      draftRef.current = v;
      setDraft(v);
      if (commitOnChange) {
        dirty.current = false;
        void Promise.resolve(commitRef.current(v)).finally(release);
        return;
      }
      dirty.current = true;
      if (debounceMs) {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => void flush(), debounceMs);
      }
    },
    [commitOnChange, debounceMs, flush, release],
  );

  const onBlur = useCallback(() => {
    focused.current = false;
    void flush().then(release);
  }, [flush, release]);

  return { value: draft ?? remote, onChange, onFocus, onBlur, flush };
}
