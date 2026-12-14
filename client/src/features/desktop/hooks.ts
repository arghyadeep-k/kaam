import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ID, TaskView } from '@kaam/shared';
import { SaveError, allViews, deleteTask, setDone, undo, useData } from '../../data';
import { useUi } from './ui';

/** One task with its list, tags and subtasks. The object is stable until something it shows changes. */
export function useTaskView(id: ID | null | undefined): TaskView | undefined {
  const { store } = useData();
  const get = () => (id ? allViews(store.getDataset()).find((v) => v.task.id === id) : undefined);
  return useSyncExternalStore(store.subscribe, get, get);
}

/**
 * A text field that keeps what the user is typing while it has focus, so a remote update to the
 * same field cannot overwrite it. Outside focus it shows the stored value.
 *
 * - `commit` runs on blur when the user changed something (or on every change with `onChange`,
 *   or after `debounceMs` of quiet).
 */
export function useDraft(
  remote: string,
  commit: (value: string) => void | Promise<void>,
  opts: { commitOnChange?: boolean; debounceMs?: number } = {},
) {
  const [draft, setDraft] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const commitRef = useRef(commit);
  useEffect(() => {
    commitRef.current = commit;
  });

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    if (dirty.current && draftRef.current !== null) {
      dirty.current = false;
      return Promise.resolve(commitRef.current(draftRef.current));
    }
    return Promise.resolve();
  }, []);

  // Unsaved text is saved when the field goes away (e.g. the selection changes).
  useEffect(
    () => () => {
      void flush();
    },
    [flush],
  );

  return {
    value: draft ?? remote,
    focused: draft !== null,
    onFocus: () => {
      draftRef.current = remote;
      dirty.current = false;
      setDraft(remote);
    },
    onChange: (v: string) => {
      draftRef.current = v;
      dirty.current = true;
      setDraft(v);
      if (opts.commitOnChange) {
        dirty.current = false;
        void commitRef.current(v);
      } else if (opts.debounceMs) {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => void flush(), opts.debounceMs);
      }
    },
    onBlur: () => {
      void flush().finally(() => {
        draftRef.current = null;
        setDraft(null);
      });
    },
  };
}

/** Task actions that report failures and offer Undo, shared by the list, the details panel and shortcuts. */
export function useTaskActions() {
  const { toast, confirm } = useUi();

  const report = useCallback(
    (e: unknown) => {
      toast({ message: e instanceof SaveError ? e.message : "Couldn't save that change." });
    },
    [toast],
  );
  const guard = useCallback(
    <T>(p: Promise<T>): Promise<T | undefined> =>
      p.catch((e: unknown): undefined => {
        report(e);
        return undefined;
      }),
    [report],
  );

  const toggle = useCallback(
    (id: ID, done: boolean) => {
      void guard(setDone(id, done));
    },
    [guard],
  );

  const doUndo = useCallback(async () => {
    try {
      if (await undo()) toast({ message: 'Undone' });
    } catch (e) {
      report(e);
    }
  }, [toast, report]);

  /** Asks, deletes, then offers Undo. Resolves true when the task was deleted. */
  const remove = useCallback(
    async (id: ID, title: string): Promise<boolean> => {
      const ok = await confirm({
        title: 'Delete this task?',
        body: `“${title}” will be deleted. You can undo it right after.`,
        confirmLabel: 'Delete',
        danger: true,
      });
      if (!ok) return false;
      try {
        await deleteTask(id);
      } catch (e) {
        report(e);
        return false;
      }
      toast({
        message: 'Task deleted',
        action: { label: 'Undo', onClick: () => void doUndo() },
        timeoutMs: 8000,
      });
      return true;
    },
    [confirm, toast, report, doUndo],
  );

  return useMemo(
    () => ({ toggle, remove, undo: doUndo, guard, report }),
    [toggle, remove, doUndo, guard, report],
  );
}
