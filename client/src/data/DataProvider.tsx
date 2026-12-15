import { useEffect, useRef, useState, type ReactNode } from 'react';
import { markSessionInvalid, markSessionValid, reLogin, useAccountIf } from './account';
import { createApi } from './api';
import { DataContext, type DataContextValue } from './context';
import { setEngine, setStore } from './instance';
import { makeTabSuffix } from './ids';
import { accountDbName } from './registry';
import { DataStore, type StoreOptions } from './store';
import { browserEnv, SyncEngine } from './sync';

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

/**
 * Opens the signed-in account's local data, starts its sync loop, and renders `children` once the
 * data is ready. It reads the account itself: it re-opens when the account changes, closes on
 * sign-out, and while signed out renders `children` WITHOUT a data context (the signed-out
 * screens). `store` (tests) bypasses all of that.
 */
export function DataProvider({
  children,
  store: given,
  engine: givenEngine,
  options,
}: DataProviderProps) {
  const account = useAccountIf(!given);
  // The opened data is tagged with the account it belongs to, so a change of account never shows
  // the previous account's store for even one render.
  const [opened, setValue] = useState<(DataContextValue & { key: string | null }) | null>(
    given ? { store: given, engine: givenEngine ?? null, key: null } : null,
  );
  const [failed, setError] = useState<{ key: string | null; message: string } | null>(null);
  const [blocked, setBlocked] = useState(false);

  const signedIn = account.status === 'signed-in' ? account.account : null;
  const key = signedIn ? `${signedIn.serverUrl}|${signedIn.user.id}` : null;
  const value = opened && opened.key === key ? opened : null;
  const error = failed && failed.key === key ? failed.message : null;
  const engineRef = useRef<SyncEngine | null>(null);
  const storeRef = useRef<DataStore | null>(null);

  useEffect(() => {
    if (given) {
      setStore(given);
      return;
    }
    if (!signedIn) return;
    const dbName = accountDbName(signedIn.serverUrl, signedIn.user.id);
    let cancelled = false;
    let engine: SyncEngine | null = null;
    let opened: DataStore | null = null;
    DataStore.open({
      dbName,
      channelName: `kaam-ch:${dbName}`,
      tabSuffix: PAGE_TAB_SUFFIX,
      onBlocked: () => setBlocked(true),
      ...options,
    })
      .then((store) => {
        opened = store;
        if (cancelled) {
          store.close();
          return;
        }
        setStore(store);
        engine = new SyncEngine(
          store,
          createApi({ baseUrl: signedIn.serverUrl }),
          browserEnv(`kaam-sync:${dbName}`),
          {
            userId: signedIn.user.id,
            onUnauthorized: markSessionInvalid,
            onAuthorized: markSessionValid,
            reauth: reLogin,
          },
        );
        engineRef.current = engine;
        storeRef.current = store;
        setEngine(engine);
        engine.start();
        void persistStorage();
        setValue({ store, engine, key });
      })
      .catch((e: unknown) => {
        if (!cancelled) setError({ key, message: e instanceof Error ? e.message : String(e) });
      });
    return () => {
      cancelled = true;
      engine?.stop();
      opened?.close();
      engineRef.current = null;
      storeRef.current = null;
      setStore(null);
      setEngine(null);
    };
    // The data is opened once per account (server + user), not per token.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [given, key]);

  // A 401 anywhere (sync or an account call) marks the session invalid: show "Signed out" and keep
  // the outbox. A new token (re-login here or in another tab) resumes syncing.
  const sessionValid = account.status === 'signed-in' ? account.sessionValid : null;
  const wasValid = useRef<boolean | null>(null);
  useEffect(() => {
    const store = storeRef.current;
    const engine = engineRef.current;
    if (!value || !store) return;
    if (sessionValid === false && store.syncState !== 'signedOut') {
      store.setSyncState('signedOut');
    } else if (sessionValid === true && wasValid.current === false) {
      void engine?.resume();
    }
    wasValid.current = sessionValid;
  }, [sessionValid, value]);

  if (error) {
    return (
      <div role="alert" style={{ padding: 24, color: 'var(--danger)' }}>
        Kaam could not open its local database: {error}
      </div>
    );
  }
  if (!given && account.status === 'signed-out') return <>{children}</>;
  if (!value || (!given && account.status === 'loading')) {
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
