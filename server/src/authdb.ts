import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { ulid } from '@kaam/shared';
import Database from 'better-sqlite3';
import type { Db } from './db';
import type { Hasher } from './passwords';

/** The auth database: users, sessions, feed token lookup and server metadata. */
export const AUTH_MIGRATIONS: { version: number; sql: string }[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL DEFAULT '',
        pw_hash TEXT NOT NULL,
        admin INTEGER NOT NULL DEFAULT 0,
        disabled INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        token_sha256 TEXT NOT NULL UNIQUE,
        user_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_seen INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        remember INTEGER NOT NULL DEFAULT 0,
        label TEXT NOT NULL DEFAULT '',
        revoked INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX sessions_user ON sessions(user_id);
      CREATE INDEX sessions_exp ON sessions(expires_at);
      CREATE TABLE feed_tokens (
        token_sha256 TEXT PRIMARY KEY,
        user_id TEXT NOT NULL
      );
      CREATE INDEX feed_tokens_user ON feed_tokens(user_id);
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `,
  },
];

export const sha256hex = (s: string): string => createHash('sha256').update(s).digest('hex');

/** A user id doubles as a file name, so it is validated before it ever reaches a path. */
export const USER_ID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export function userDbPath(usersDir: string, userId: string): string {
  if (!USER_ID_RE.test(userId)) throw new Error('invalid user id');
  return join(usersDir, `${userId}.db`);
}

/** Create or upgrade the auth schema. Safe to run on every start. */
export function applyAuthSchema(db: Db): void {
  db.exec(
    'CREATE TABLE IF NOT EXISTS auth_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)',
  );
  const done = new Set(
    (db.prepare('SELECT version FROM auth_migrations').all() as { version: number }[]).map(
      (r) => r.version,
    ),
  );
  for (const m of AUTH_MIGRATIONS) {
    if (done.has(m.version)) continue;
    db.transaction(() => {
      db.exec(m.sql);
      db.prepare('INSERT INTO auth_migrations (version, applied_at) VALUES (?, ?)').run(
        m.version,
        new Date().toISOString(),
      );
    })();
  }
}

function tableNames(db: Db): Set<string> {
  return new Set(
    (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
    ).map((r) => r.name),
  );
}

export function openAuthDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  const tables = tableNames(db);
  if (tables.has('tasks') && !tables.has('users')) {
    db.close();
    throw new Error(
      `${path} is a single-user Kaam database. Start the server once with KAAM_ADMIN_USERNAME and ` +
        'KAAM_ADMIN_PASSWORD set; it moves your tasks into that account.',
    );
  }
  applyAuthSchema(db);
  return db;
}

// ---------- migration from the single-user build ----------

const LEGACY_TABLES = [
  'tasks',
  'lists',
  'tags',
  'task_tags',
  'subtasks',
  'smart_lists',
  'applied_ops',
  'revoked_sessions',
  'migrations',
  'meta',
];

export interface BootstrapAdmin {
  username: string;
  password: string;
}

/** True when the file holds the old single-user schema and no accounts. */
export function isLegacyDb(path: string): boolean {
  if (path === ':memory:' || !existsSync(path)) return false;
  const db = new Database(path, { readonly: true });
  try {
    const t = tableNames(db);
    return t.has('tasks') && !t.has('users');
  } finally {
    db.close();
  }
}

function hasLegacyData(db: Db): boolean {
  for (const t of [
    'tasks',
    'lists',
    'tags',
    'task_tags',
    'subtasks',
    'smart_lists',
    'applied_ops',
  ]) {
    if (db.prepare(`SELECT 1 FROM ${t} LIMIT 1`).get()) return true;
  }
  const seq = db.prepare("SELECT value FROM meta WHERE key = 'seq'").get() as
    { value: string } | undefined;
  return Number(seq?.value ?? 0) > 0;
}

/** Remove a SQLite file and its sidecars. */
export function removeDbFiles(path: string): void {
  for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(path + suffix, { force: true });
}

export interface MigrationResult {
  migrated: boolean;
  userId: string | null;
  backupPath: string | null;
}

/**
 * Turns a single-user database into the auth database plus one per-user database.
 *
 * Crash safety: the legacy file is not modified until the very last step, a single transaction
 * that drops the old tables and creates the auth schema with the admin account (so "has a users
 * table" flips atomically). Everything before it only creates new files: a backup written to a
 * temp name and renamed, and a copy of the database under `users/` written to a temp name and
 * renamed. An interrupted run leaves, at worst, an orphan user file that the next run deletes
 * (no accounts exist yet, so every user file is such an orphan) before starting over.
 */
export async function migrateLegacyDb(
  path: string,
  usersDir: string,
  admin: BootstrapAdmin | null,
  hasher: Hasher,
  now: () => number = Date.now,
  /** Why `admin` is null although settings were given (shown to the operator). */
  whyNoAdmin?: string | null,
): Promise<MigrationResult> {
  const none: MigrationResult = { migrated: false, userId: null, backupPath: null };
  if (!isLegacyDb(path)) return none;

  const legacy = new Database(path);
  legacy.pragma('busy_timeout = 5000');
  try {
    const withData = hasLegacyData(legacy);
    if (withData && !admin) {
      throw new Error(
        `${path} holds tasks from the single-user version of Kaam. Set KAAM_ADMIN_USERNAME and ` +
          'KAAM_ADMIN_PASSWORD (12 or more characters); on this start your tasks move into that ' +
          `account. A backup is written first, next to the database, as ${basename(path)}.pre-accounts.bak.` +
          (whyNoAdmin ? ` Problem with the current settings: ${whyNoAdmin}` : ''),
      );
    }

    if (!withData) {
      // Nothing to preserve: just replace the old schema with the auth schema.
      dropLegacyAndInit(legacy, null);
      return none;
    }
    const adminAccount = admin as BootstrapAdmin;

    mkdirSync(usersDir, { recursive: true });
    // Orphans of an interrupted earlier run (no accounts exist yet, so none are real).
    for (const f of readdirSync(usersDir)) {
      if (/^[0-9A-HJKMNP-TV-Z]{26}\.db(-wal|-shm|-journal|\.partial)?$/.test(f)) {
        rmSync(join(usersDir, f), { force: true });
      }
    }

    // 1. Backup (online backup API, consistent while the file is in use).
    const backupPath = join(dirname(path), `${basename(path)}.pre-accounts.bak`);
    removeDbFiles(`${backupPath}.tmp`); // debris of an interrupted run
    await legacy.backup(`${backupPath}.tmp`);
    renameSync(`${backupPath}.tmp`, backupPath);

    // 2. The admin's own database: an identical copy, so instanceId, seq, per-field clocks,
    //    applied_ops and the feed token all carry over.
    const userId = ulid(now());
    const finalPath = userDbPath(usersDir, userId);
    await legacy.backup(`${finalPath}.partial`);
    renameSync(`${finalPath}.partial`, finalPath);

    // 3. Flip the auth database in one transaction.
    const feed = legacy.prepare("SELECT value FROM meta WHERE key = 'feed_token'").get() as
      { value: string } | undefined;
    const pwHash = await hasher.hash(adminAccount.password);
    dropLegacyAndInit(legacy, {
      id: userId,
      username: adminAccount.username,
      pwHash,
      feedToken: feed?.value ?? null,
      at: now(),
    });
    legacy.exec('VACUUM');
    return { migrated: true, userId, backupPath };
  } finally {
    legacy.close();
  }
}

function dropLegacyAndInit(
  db: Db,
  admin: {
    id: string;
    username: string;
    pwHash: string;
    feedToken: string | null;
    at: number;
  } | null,
): void {
  db.transaction(() => {
    for (const t of LEGACY_TABLES) db.exec(`DROP TABLE IF EXISTS ${t}`);
    applyAuthSchemaInTxn(db);
    if (admin) {
      db.prepare(
        `INSERT INTO users (id, username, name, pw_hash, admin, disabled, created_at, updated_at)
         VALUES (?, ?, '', ?, 1, 0, ?, ?)`,
      ).run(admin.id, admin.username, admin.pwHash, admin.at, admin.at);
      if (admin.feedToken) {
        db.prepare('INSERT INTO feed_tokens (token_sha256, user_id) VALUES (?, ?)').run(
          sha256hex(admin.feedToken),
          admin.id,
        );
      }
    }
  })();
}

/** Same as applyAuthSchema, without opening its own transaction. */
function applyAuthSchemaInTxn(db: Db): void {
  db.exec(
    'CREATE TABLE IF NOT EXISTS auth_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)',
  );
  for (const m of AUTH_MIGRATIONS) {
    db.exec(m.sql);
    db.prepare('INSERT INTO auth_migrations (version, applied_at) VALUES (?, ?)').run(
      m.version,
      new Date().toISOString(),
    );
  }
}
