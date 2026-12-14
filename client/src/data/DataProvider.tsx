import { useEffect, useState, type ReactNode } from 'react';
import { createApi } from './api';
import { DataContext, type DataContextValue } from './context';
import { setEngine, setStore } from './instance';
import { makeTabSuffix } from './ids';
import { DataStore, type StoreOptions } from './store';
import { SyncEngine } from './sync';

/** One suffix per page load, so React StrictMode's second mount keeps the same writer id. */
const PAGE_TAB_SUFFIX = makeTabSuffix();

export interface DataProviderProps {
  children: ReactNode;
  /** Use an already-open store (tests); no sync engine is started. */
  store?: DataStore;
  /** Engine to expose with `store` (tests that exercise sign-in). */
  engine?: SyncEngine;
  options?: StoreOptions;
}

async function persistStorage(): Promise<void> {
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* best effort */
  }
}

/** Opens IndexedDB, starts the sync loop, and renders `children` once the local data is ready. */
export function DataProvider({
  children,
  store: given,
  engine: givenEngine,
  options,
}: DataProviderProps) {
  const [value, setValue] = useState<DataContextValue | null>(
    given ? { store: given, engine: givenEngine ?? null } : null,
  );
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    if (given) {
      setStore(given);
      return;
    }
    let cancelled = false;
    let engine: SyncEngine | null = null;
    let opened: DataStore | null = null;
    DataStore.open({ tabSuffix: PAGE_TAB_SUFFIX, onBlocked: () => setBlocked(true), ...options })
      .then((store) => {
        opened = store;
        if (cancelled) {
          store.close();
          return;
        }
        setStore(store);
        engine = new SyncEngine(store, createApi());
        setEngine(engine);
        engine.start();
        void persistStorage();
        setValue({ store, engine });
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
      engine?.stop();
      opened?.close();
      setStore(null);
      setEngine(null);
    };
    // The store is opened once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [given]);

  if (error) {
    return (
      <div role="alert" style={{ padding: 24, color: 'var(--danger)' }}>
        Kaam could not open its local database: {error}
      </div>
    );
  }
  if (!value) {
    return (
      <div aria-busy="true" style={{ minHeight: '100vh', background: 'var(--bg)', padding: 24 }}>
        {blocked && (
          <p role="status">Kaam is updating. Close other Kaam tabs or windows to continue.</p>
        )}
      </div>
    );
  }
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}
