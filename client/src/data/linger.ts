import { useSyncExternalStore } from 'react';
import type { ID } from '@kaam/shared';

/**
 * Per-tab "linger" store. With "Show completed" off, a task the user completes in this tab stays in
 * its list, struck through, for LINGER_MS, then plays a short leaving animation (LEAVE_MS) and goes.
 * The list views include every id in here (see useTaskViews). Completions that arrive from sync or
 * another tab never enter the store, so they hide at once. Nothing here is persisted or synced.
 */
export const LINGER_MS = 2000;
export const LEAVE_MS = 200;

export type LingerPhase = 'lingering' | 'leaving';

interface Entry {
  phase: LingerPhase;
  timer: ReturnType<typeof setTimeout>;
}

const entries = new Map<ID, Entry>();
const listeners = new Set<() => void>();
const EMPTY: ReadonlySet<ID> = new Set();
let snapshot: ReadonlySet<ID> = EMPTY;

function changed(): void {
  snapshot = entries.size === 0 ? EMPTY : new Set(entries.keys());
  listeners.forEach((l) => l());
}

function reducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function end(id: ID): void {
  if (entries.delete(id)) changed();
}

/** Starts (or restarts) the linger for a task the user just completed. */
export function startLinger(id: ID): void {
  const old = entries.get(id);
  if (old) clearTimeout(old.timer);
  const timer = setTimeout(() => {
    if (reducedMotion()) return end(id);
    const e = entries.get(id);
    if (!e) return;
    e.phase = 'leaving';
    e.timer = setTimeout(() => end(id), LEAVE_MS);
    changed();
  }, LINGER_MS);
  entries.set(id, { phase: 'lingering', timer });
  changed();
}

/** Cancels a linger (the task was re-opened, or the action failed). */
export function cancelLinger(id: ID): void {
  const e = entries.get(id);
  if (!e) return;
  clearTimeout(e.timer);
  end(id);
}

/** Drops every linger and its timers. For tests and sign-out. */
export function clearLingers(): void {
  for (const e of entries.values()) clearTimeout(e.timer);
  if (entries.size > 0) {
    entries.clear();
    changed();
  }
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Ids currently lingering or leaving. The set keeps its identity until it changes. */
export function useLingerIds(): ReadonlySet<ID> {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => EMPTY,
  );
}

/** `leaving` while the row's exit animation plays, `lingering` before it, else undefined. */
export function useLingerPhase(id: ID): LingerPhase | undefined {
  return useSyncExternalStore(
    subscribe,
    () => entries.get(id)?.phase,
    () => undefined,
  );
}
