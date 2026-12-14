import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { AnyOp, EntityMap, EntityName, SyncIssue } from '@kaam/shared';

export interface BaseRecord<E extends EntityName = EntityName> {
  entity: E;
  id: string;
  row: EntityMap[E];
}

export interface OutboxRecord {
  /** Insertion order, assigned inside the write transaction (shared by every tab). */
  seq: number;
  op: AnyOp;
  state: 'pending' | 'sent';
  /** Server cursor right after the push that applied this op. */
  sentCursor?: number;
  /** Set (durably) BEFORE the op is first put on the wire: it may have reached the server, so it can
   * never be withdrawn by undo, only compensated by inverse ops. */
  attempted?: boolean;
}

export interface ServerSettings {
  serverName: string;
  feedToken: string;
  feedPath: string;
}

export interface MetaValues {
  deviceBase: string;
  cursor: number;
  instanceId: string;
  hlc: string;
  settings: ServerSettings;
  settingsAt: number;
  theme: 'system' | 'light' | 'dark';
  issues: SyncIssue[];
  lastSyncedAt: string;
  /** Last outbox seq handed out. */
  seq: number;
}

export interface KaamDB extends DBSchema {
  base: { key: [string, string]; value: BaseRecord };
  outbox: {
    key: string;
    value: OutboxRecord & { opId: string };
    indexes: { seq: number };
  };
  meta: { key: string; value: unknown };
}

export type KDB = IDBPDatabase<KaamDB>;

export const DB_VERSION = 1;

export interface OpenHooks {
  /** Another tab holds an older version open and blocks our upgrade. */
  onBlocked?: () => void;
  /** Another tab wants to upgrade/delete the database: we must close it. */
  onBlocking?: () => void;
}

export function openKaamDB(name = 'kaam', hooks: OpenHooks = {}): Promise<KDB> {
  return openDB<KaamDB>(name, DB_VERSION, {
    blocked: () => hooks.onBlocked?.(),
    blocking: () => hooks.onBlocking?.(),
    upgrade(db, oldVersion) {
      // Each step below is a migration from version N-1 to N.
      if (oldVersion < 1) {
        db.createObjectStore('base', { keyPath: ['entity', 'id'] });
        const ob = db.createObjectStore('outbox', { keyPath: 'opId' });
        ob.createIndex('seq', 'seq', { unique: true });
        db.createObjectStore('meta');
      }
    },
  });
}

export async function getMeta<K extends keyof MetaValues>(
  db: KDB,
  key: K,
): Promise<MetaValues[K] | undefined> {
  return (await db.get('meta', key)) as MetaValues[K] | undefined;
}

export function outboxToStored(r: OutboxRecord): OutboxRecord & { opId: string } {
  return { ...r, opId: r.op.opId };
}
