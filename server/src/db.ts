import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';

export type Db = Database.Database;

const ENTITY_TABLE_SQL = (name: string) => `
  CREATE TABLE ${name} (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    clock TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    seq INTEGER NOT NULL
  );
  CREATE INDEX ${name}_seq ON ${name}(seq);`;

/** Forward-only migrations. Never edit a shipped one; append a new entry. */
export const MIGRATIONS: { version: number; sql: string }[] = [
  {
    version: 1,
    sql: `
      ${['tasks', 'lists', 'tags', 'task_tags', 'subtasks', 'smart_lists'].map(ENTITY_TABLE_SQL).join('\n')}
      CREATE INDEX task_tags_task ON task_tags(json_extract(data, '$.taskId'));
      CREATE INDEX subtasks_task ON subtasks(json_extract(data, '$.taskId'));
      CREATE TABLE applied_ops (
        op_id TEXT PRIMARY KEY,
        seq INTEGER NOT NULL,
        applied_at TEXT NOT NULL
      );
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `,
  },
  {
    version: 2,
    sql: `
      CREATE TABLE revoked_sessions (
        sid TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX revoked_sessions_exp ON revoked_sessions(expires_at);
    `,
  },
];

export function migrate(db: Db): number {
  db.exec(
    'CREATE TABLE IF NOT EXISTS migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)',
  );
  const done = new Set(
    (db.prepare('SELECT version FROM migrations').all() as { version: number }[]).map(
      (r) => r.version,
    ),
  );
  for (const m of MIGRATIONS) {
    if (done.has(m.version)) continue;
    db.transaction(() => {
      db.exec(m.sql);
      db.prepare('INSERT INTO migrations (version, applied_at) VALUES (?, ?)').run(
        m.version,
        new Date().toISOString(),
      );
    })();
  }
  return MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0;
}

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  // Sync tolerates out-of-order ops (a taskTag can arrive before its task).
  db.pragma('foreign_keys = OFF');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  migrate(db);
  return db;
}
