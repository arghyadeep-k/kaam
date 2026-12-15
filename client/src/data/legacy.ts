import type { AnyOp } from '@kaam/shared';
import { createApi } from './api';
import { openKaamDB } from './db';

/** The IndexedDB name the pre-accounts client used (one database, cookie auth). */
export const LEGACY_DB = 'kaam';

/**
 * Deletes a database. Other tabs holding it open are asked to close (they do, on `versionchange`);
 * if one does not within `waitMs` we stop waiting (the delete still completes when it closes).
 */
export function deleteDatabase(name: string, waitMs = 3000): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        resolve();
      }
    };
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = finish;
      req.onerror = finish;
      setTimeout(finish, waitMs);
    } catch {
      finish();
    }
  });
}

async function legacyExists(): Promise<boolean> {
  try {
    if (typeof indexedDB.databases === 'function') {
      return (await indexedDB.databases()).some((d) => d.name === LEGACY_DB);
    }
  } catch {
    /* fall through */
  }
  // No databases(): open without a version. A brand-new database upgrades from 0, so abort that.
  return new Promise((resolve) => {
    let existed = true;
    const req = indexedDB.open(LEGACY_DB);
    req.onupgradeneeded = () => {
      existed = false;
      req.transaction?.abort();
    };
    req.onsuccess = () => {
      req.result.close();
      resolve(existed);
    };
    req.onerror = () => resolve(false);
  });
}

const BATCH = 200;

/**
 * Moves the pre-accounts local data onto the signed-in account. The server already migrated its
 * single-user database into the admin's account, so only the changes the old client had not
 * delivered need to go up; ops are idempotent by id, so sending already-applied ones is harmless.
 *
 * Call it only for an admin signing in to the server that served this app. It never throws: on any
 * failure the legacy database stays and the next sign-in retries. Returns how many ops were sent.
 */
export async function adoptLegacyData(opts: { baseUrl: string; token: string }): Promise<number> {
  try {
    if (!(await legacyExists())) return 0;
    const db = await openKaamDB(LEGACY_DB);
    let ops: AnyOp[];
    try {
      const recs = db.objectStoreNames.contains('outbox') ? await db.getAll('outbox') : [];
      ops = recs.sort((a, b) => a.seq - b.seq).map((r) => r.op);
    } finally {
      db.close();
    }
    const api = createApi({ baseUrl: opts.baseUrl, token: opts.token });
    for (let i = 0; i < ops.length; i += BATCH) {
      const batch = ops.slice(i, i + BATCH);
      const res = await api.push(batch);
      // Rejected ops are final (the server will never take them): they do not block deletion.
      if (res.applied.length + res.rejected.length === 0) return 0;
    }
    await deleteDatabase(LEGACY_DB);
    return ops.length;
  } catch {
    return 0;
  }
}
