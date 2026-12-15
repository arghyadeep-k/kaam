import { existsSync } from 'node:fs';
import { openDb, type Db } from './db';
import { removeDbFiles, userDbPath } from './authdb';
import { seedIfEmpty } from './seed';
import { Store } from './store';

export const MAX_OPEN_STORES = 64;
/** An evicted database stays open this long, so a request that already holds it can finish. */
const CLOSE_GRACE_MS = 5000;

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

/** Opens each user's database on first use and keeps the most recently used ones open. */
export class UserStores {
  private readonly open = new Map<string, Store>();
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

  private dbFor(userId: string): Db {
    return openDb(this.dir === null ? ':memory:' : userDbPath(this.dir, userId));
  }

  private remember(userId: string, store: Store): void {
    this.open.set(userId, store);
    if (this.dir === null) return;
    while (this.open.size > this.max) {
      const oldest = this.open.keys().next().value as string;
      const evicted = this.open.get(oldest) as Store;
      this.open.delete(oldest);
      setTimeout(() => this.closeQuietly(evicted.db), CLOSE_GRACE_MS).unref();
    }
  }

  private closeQuietly(db: Db): void {
    try {
      if (db.open) db.close();
    } catch {
      /* already gone */
    }
  }

  /** The user's store, opened if needed. */
  get(userId: string): Store {
    const hit = this.open.get(userId);
    if (hit) {
      this.open.delete(userId); // re-insert: most recently used goes last
      this.open.set(userId, hit);
      return hit;
    }
    const store = prepareStore(this.dbFor(userId), this.now);
    this.remember(userId, store);
    return store;
  }

  /** Create the database of a brand-new account, seeded with the sample data when asked. */
  create(userId: string, seed: boolean): Store {
    if (this.dir !== null && existsSync(userDbPath(this.dir, userId))) {
      throw new Error('user database already exists');
    }
    const store = prepareStore(this.dbFor(userId), this.now, seed);
    this.remember(userId, store);
    return store;
  }

  /** Use an already-open database for the user (tests that restore a snapshot). */
  adopt(userId: string, db: Db): Store {
    const store = prepareStore(db, this.now);
    this.remember(userId, store);
    return store;
  }

  /** Close and delete the user's database file. */
  remove(userId: string): void {
    const store = this.open.get(userId);
    this.open.delete(userId);
    if (store) this.closeQuietly(store.db);
    if (this.dir !== null) removeDbFiles(userDbPath(this.dir, userId));
  }

  /** Hourly housekeeping for every open store. */
  maintain(): void {
    for (const s of this.open.values()) s.prune();
  }

  closeAll(): void {
    for (const s of this.open.values()) this.closeQuietly(s.db);
    this.open.clear();
  }
}
