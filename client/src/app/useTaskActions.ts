import { useMemo } from 'react';
import type { ID } from '@kaam/shared';
import { confirm } from '../components/confirm';
import { showToast } from '../components/Toast';
import { SaveError, cancelLinger, deleteTask, setDone, startLinger, undo } from '../data';

/** Shows a failed save as a toast. */
export function report(e: unknown): void {
  showToast({
    message: e instanceof SaveError ? e.message : "Couldn't save that change.",
    tone: 'error',
  });
}

/** Awaits `p`; a failure is reported as a toast and the result is undefined. */
export function guard<T>(p: Promise<T>): Promise<T | undefined> {
  return p.catch((e: unknown): undefined => {
    report(e);
    return undefined;
  });
}

async function doUndo(): Promise<void> {
  try {
    if (await undo()) showToast({ message: 'Undone' });
  } catch (e) {
    report(e);
  }
}

async function removeNow(id: ID): Promise<boolean> {
  try {
    await deleteTask(id);
  } catch (e) {
    report(e);
    return false;
  }
  showToast({
    message: 'Task deleted',
    action: { label: 'Undo', onClick: () => void doUndo() },
    timeoutMs: 8000,
  });
  return true;
}

/**
 * Every local completion goes through here. Completing starts the task's linger (it stays listed a
 * moment even with "Show completed" off, see data/linger.ts); re-opening cancels it.
 */
async function toggleWithUndo(id: ID, done: boolean, toastNotDone = true): Promise<void> {
  if (done) startLinger(id);
  else cancelLinger(id);
  try {
    await setDone(id, done);
  } catch (e) {
    cancelLinger(id);
    report(e);
    return;
  }
  if (!done && !toastNotDone) return;
  showToast({
    message: done ? 'Task completed' : 'Marked not done',
    action: {
      label: 'Undo',
      onClick: () => {
        cancelLinger(id);
        void doUndo();
      },
    },
    timeoutMs: 8000,
  });
}

const actions = {
  guard,
  report,
  undo: doUndo,
  /**
   * Marks a task done or not done (checkboxes, shortcuts); a failure is reported. Completing it
   * lingers the row and offers Undo; re-opening it is silent.
   */
  toggle(id: ID, done: boolean): void {
    void toggleWithUndo(id, done, false);
  },
  /** Like toggle, but re-opening also says "Marked not done" with Undo (swipe gestures). */
  toggleWithUndo(id: ID, done: boolean): void {
    void toggleWithUndo(id, done);
  },
  /** Asks first, deletes, then offers Undo. Resolves true when the task was deleted. */
  async remove(id: ID, title: string): Promise<boolean> {
    const ok = await confirm({
      title: 'Delete this task?',
      body: `“${title}” will be deleted. You can undo it right after.`,
      confirmLabel: 'Delete',
      danger: true,
    });
    return ok ? removeNow(id) : false;
  },
  /** Deletes without asking (the caller already made the intent clear) and offers Undo. */
  removeNow,
};

/** Task actions that report failures and offer Undo. The object is the same on every render. */
export function useTaskActions() {
  return useMemo(() => actions, []);
}
