import { openDB } from 'idb';
import type { AuthUser } from '@kaam/shared';
import { sha256Hex } from './sha256';

/**
 * The account registry: a small IndexedDB database `kaam-accounts` with one object store `kv`.
 * Key `active` holds the single signed-in account of this browser (or is absent).
 *
 * The e2e fixtures write this exact shape (e2e/fixtures.ts duplicates `REGISTRY_*` and the entry).
 */
export const REGISTRY_DB = 'kaam-accounts';
export const REGISTRY_STORE = 'kv';
export const REGISTRY_KEY = 'active';
/** BroadcastChannel on which tabs announce registry changes (the message is `{type:'changed'}`). */
export const REGISTRY_CHANNEL = 'kaam-accounts';

export interface StoredAccount {
  /** Format version of this entry. */
  v: 1;
  /** Normalised server origin. */
  serverUrl: string;
  serverName: string;
  user: AuthUser;
  /** The bearer token. */
  token: string;
  /** Epoch ms when the session ends if unused (slides on the server). */
  expiresAt: number;
  /** Name of this account's data database, see `accountDbName`. */
  dbName: string;
}

/** `kaam:<first 16 hex of sha256(serverUrl)>:<userId>`: two servers or users never share data. */
export function accountDbName(serverUrl: string, userId: string): string {
  return `kaam:${sha256Hex(serverUrl).slice(0, 16)}:${userId}`;
}

function open() {
  return openDB(REGISTRY_DB, 1, {
    upgrade(db) {
      db.createObjectStore(REGISTRY_STORE);
    },
  });
}

export async function readRegistry(): Promise<StoredAccount | null> {
  const db = await open();
  try {
    const v = (await db.get(REGISTRY_STORE, REGISTRY_KEY)) as StoredAccount | undefined;
    return v && v.v === 1 && typeof v.token === 'string' && typeof v.dbName === 'string' ? v : null;
  } finally {
    db.close();
  }
}

export async function writeRegistry(entry: StoredAccount | null): Promise<void> {
  const db = await open();
  try {
    if (entry) await db.put(REGISTRY_STORE, entry, REGISTRY_KEY);
    else await db.delete(REGISTRY_STORE, REGISTRY_KEY);
  } finally {
    db.close();
  }
}
