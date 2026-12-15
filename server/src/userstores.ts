import { existsSync } from 'node:fs';
import { openDb, type Db } from './db';
import { removeDbFiles, userDbPath } from './authdb';
import { HttpError } from './http';
import { seedIfEmpty } from './seed';
import { Store } from './store';

export const MAX_OPEN_STORES = 64;

/** Open a user's database and bring it up to date. Seeding happens only for new accounts. */
export function prepareStore(db: Db, now: () => Date, seed = false): Store {
  const store = new Store(db, now);
  if (seed) seedIfEmpty(store);
  store.ensureInbox();
  store.migrateTagSort();
  store.prune();
  return store;
}

export interface UserStoresOptions {
  /** Directory of `<userId>.db` files, or null for in-memory databases (tests; never evicted). */
  dir: string | null;
  now?: () => Date;
  max?: number;
}

interface Entry {
  id: string;
  store: Store;
  /** Requests currently using the store (acquire/release). */
  refs: number;
}

const unauthorized = () => new HttpError(401, 'unauthorized');

/**
 * Opens each user's database on first use and keeps the most recently used ones open.
 *
 * Requests borrow a store with acquire/release (or `use`). A store that is evicted, or whose
 * account is deleted, is closed only once nobody is borrowing it, and there is never more than one
 * open instance per user: an evicted store that is still borrowed is simply handed out again.
 * A store is never (re)opened from a missing file, so a request racing a deletion cannot recreate
 * the files.
 */
export class UserStores {
  private readonly open = new Map<string, Entry>();
  /** Evicted but still borrowed. */
  private readonly retired = new Map<string, Entry>();
  /** Account deleted but still borrowed; files go when the last borrower is done. */
  private readonly removing = new Map<string, Entry>();
  private readonly now: () => Date;
  private readonly max: number;
  private readonly dir: string | null;

  constructor(opts: UserStoresOptions) {
    this.dir = opts.dir;
    this.now = opts.now ?? (() => new Date());
    this.max = opts.max ?? MAX_OPEN_STORES;
  }

  get size(): number {
    return this.open.size;
  }

  has(userId: string): boolean {
    return this.open.has(userId);
  }

  private path(userId: string): string {
    return userDbPath(this.dir as string, userId);
  }

  private close(db: Db): void {
    try {
      if (db.open) db.close();
    } catch {
      /* already gone */
    }
  }

  /** Close an entry nobody is borrowing any more, if it is no longer in the open set. */
  private settle(e: Entry): void {
    if (e.refs > 0) return;
    if (this.retired.get(e.id) === e) {
      this.retired.delete(e.id);
      this.close(e.store.db);
    } else if (this.removing.get(e.id) === e) {
      this.removing.delete(e.id);
      this.close(e.store.db);
      if (this.dir !== null) removeDbFiles(this.path(e.id));
    }
  }

  private admit(e: Entry): void {
    this.open.set(e.id, e);
    if (this.dir === null) return; // in-memory databases cannot be reopened, so never evict
    while (this.open.size > this.max) {
      const oldest = this.open.values().next().value as Entry;
      this.open.delete(oldest.id);
      this.retired.set(oldest.id, oldest);
      this.settle(oldest);
    }
  }

  /** The live entry for the id, if any (refreshing its place in the LRU order). */
  private find(userId: string): Entry | undefined {
    if (this.removing.has(userId)) throw unauthorized();
    const hit = this.open.get(userId);
    if (hit) {
      this.open.delete(userId); // re-insert: most recently used goes last
      this.open.set(userId, hit);
      return hit;
    }
    const back = this.retired.get(userId);
    if (back) {
      this.retired.delete(userId);
      this.admit(back);
      return back;
    }
    return undefined;
  }

  private entry(userId: string): Entry {
    const found = this.find(userId);
    if (found) return found;
    // Only an existing file is opened: a missing one means the account is gone.
    if (this.dir === null || !existsSync(this.path(userId))) throw unauthorized();
    const e: Entry = {
      id: userId,
      store: prepareStore(openDb(this.path(userId)), this.now),
      refs: 0,
    };
    this.admit(e);
    return e;
  }

  /** Borrow the user's store; pair with release(). Throws 401 for an unknown or deleted account. */
  acquire(userId: string): Store {
    const e = this.entry(userId);
    e.refs++;
    return e.store;
  }

  release(userId: string): void {
    const e = this.open.get(userId) ?? this.retired.get(userId) ?? this.removing.get(userId);
    if (!e) return;
    e.refs = Math.max(0, e.refs - 1);
    this.settle(e);
  }

  /** Run `fn` with the store borrowed. For async work, `fn` may return a promise. */
  use<T>(userId: string, fn: (store: Store) => T): T {
    const store = this.acquire(userId);
    let result: T;
    try {
      result = fn(store);
    } catch (e) {
      this.release(userId);
      throw e;
    }
    if (result instanceof Promise) {
      return result.finally(() => this.release(userId)) as T;
    }
    this.release(userId);
    return result;
  }

  /**
   * Stop caching the user's store (the account is gone): closed at once, or when its last
   * borrower is done. Never touches the files.
   */
  forget(userId: string): void {
    const e = this.open.get(userId);
    if (!e) return;
    this.open.delete(userId);
    this.retired.set(userId, e);
    this.settle(e);
  }

  /** The store without borrowing it (tests, CLI-style one-shot use). */
  get(userId: string): Store {
    return this.entry(userId).store;
  }

  /** Create the database of a brand-new account, seeded with the sample data when asked. */
  create(userId: string, seed: boolean): Store {
    if (this.dir !== null && existsSync(this.path(userId))) {
      throw new Error('user database already exists');
    }
    const store = prepareStore(
      this.dir === null ? openDb(':memory:') : openDb(this.path(userId)),
      this.now,
      seed,
    );
    this.admit({ id: userId, store, refs: 0 });
    return store;
  }

  /** Use an already-open database for the user (tests that restore a snapshot). */
  adopt(userId: string, db: Db): Store {
    const store = prepareStore(db, this.now);
    this.admit({ id: userId, store, refs: 0 });
    return store;
  }

  /**
   * Delete the account's database. If a request is still using it, the files go when that request
   * finishes; until then nobody new can borrow it.
   */
  remove(userId: string): void {
    const e = this.open.get(userId) ?? this.retired.get(userId);
    this.open.delete(userId);
    this.retired.delete(userId);
    if (!e) {
      if (this.dir !== null) removeDbFiles(this.path(userId));
      return;
    }
    this.removing.set(userId, e);
    this.settle(e);
  }

  /** Hourly housekeeping for every open store. */
  maintain(): void {
    for (const e of this.open.values()) e.store.prune();
  }

  closeAll(): void {
    for (const m of [this.open, this.retired, this.removing]) {
      for (const e of m.values()) this.close(e.store.db);
      m.clear();
    }
  }
}
