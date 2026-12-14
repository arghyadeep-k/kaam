import { useCallback, useEffect, useRef, useState } from 'react';

export interface Draft {
  value: string;
  onChange: (v: string) => void;
  /** Save now (blur, Enter). No-op when nothing changed. */
  flush: () => void;
}

/**
 * Local text for a field whose source of truth is the store. The user's edit is saved after `delay` ms
 * of quiet (and on blur / unmount) and is never overwritten by a remote change while it is unsaved;
 * a remote change to an untouched field is adopted.
 */
export function useDraft(
  remote: string,
  save: (v: string) => void | Promise<void>,
  delay = 600,
): Draft {
  const [value, setValue] = useState(remote);
  const dirty = useRef(false);
  const latest = useRef(remote);
  const saveRef = useRef(save);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    saveRef.current = save;
  });

  // A remote change is adopted only while the user has no unsaved edit in this field.
  useEffect(() => {
    if (!dirty.current) {
      latest.current = remote;
      setValue(remote);
    }
  }, [remote]);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (!dirty.current) return;
    dirty.current = false;
    void saveRef.current(latest.current);
  }, []);

  const onChange = useCallback(
    (v: string) => {
      latest.current = v;
      dirty.current = true;
      setValue(v);
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, delay);
    },
    [delay, flush],
  );

  // Don't lose a pending edit when the sheet closes.
  useEffect(() => flush, [flush]);

  return { value, onChange, flush };
}
