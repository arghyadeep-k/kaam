import {
  entityDefaults,
  compareHLC,
  type AnyOp,
  type Dataset,
  type EntityMap,
  type EntityName,
} from '@kaam/shared';

export interface BaseRow<E extends EntityName = EntityName> {
  entity: E;
  id: string;
  row: EntityMap[E];
}

export const rowKey = (entity: EntityName, id: string): string => `${entity}\u0000${id}`;
export const splitKey = (k: string): [EntityName, string] => {
  const i = k.indexOf('\u0000');
  return [k.slice(0, i) as EntityName, k.slice(i + 1)];
};

const RESERVED = new Set(['id', 'updatedAt', 'deleted']);

/**
 * Overlays `ops` (in order) onto the server-confirmed row.
 *  - create: starts from the defaults when there is no base row, writes every field (missing ones get
 *    their default) and revives a deleted row.
 *  - patch: overlays its fields; it neither creates nor revives a row.
 *  - delete: marks the row deleted.
 * The server stays the only conflict resolver: no per-field clocks are compared here.
 * Returns undefined when no row exists.
 */
export function materializeRow<E extends EntityName>(
  entity: E,
  id: string,
  base: EntityMap[E] | undefined,
  ops: readonly AnyOp[],
): EntityMap[E] | undefined {
  let row: Record<string, unknown> | undefined = base
    ? { ...(base as unknown as Record<string, unknown>) }
    : undefined;
  for (const op of ops) {
    if (op.kind === 'create') {
      const defaults = entityDefaults(entity, id) as unknown as Record<string, unknown>;
      row ??= { ...defaults };
      const fields = op.fields as Record<string, unknown>;
      for (const k of Object.keys(defaults)) {
        if (RESERVED.has(k)) continue;
        row[k] = k in fields && fields[k] !== undefined ? fields[k] : (row[k] ?? defaults[k]);
      }
      // Fields outside the defaults are ignored, like the server does.
      row.deleted = false;
    } else if (op.kind === 'patch') {
      if (!row) continue;
      for (const [k, v] of Object.entries(op.fields as Record<string, unknown>)) {
        if (!RESERVED.has(k) && k in row) row[k] = v;
      }
    } else {
      if (!row) continue;
      row.deleted = true;
    }
    if (row) {
      const prev = row.updatedAt as string | undefined;
      row.updatedAt = prev !== undefined && compareHLC(prev, op.ts) >= 0 ? prev : op.ts;
    }
  }
  return row as EntityMap[E] | undefined;
}

/** Groups ops by the row they touch, keeping their order. */
export function groupOps(ops: readonly AnyOp[]): Map<string, AnyOp[]> {
  const m = new Map<string, AnyOp[]>();
  for (const op of ops) {
    const k = rowKey(op.entity, op.id);
    const a = m.get(k);
    if (a) a.push(op);
    else m.set(k, [op]);
  }
  return m;
}

export function emptyDataset(): Dataset {
  return { tasks: [], taskTags: [], lists: [], tags: [], subtasks: [], smartLists: [] };
}

export const DATASET_KEY: Record<EntityName, keyof Dataset> = {
  task: 'tasks',
  taskTag: 'taskTags',
  list: 'lists',
  tag: 'tags',
  subtask: 'subtasks',
  smartList: 'smartLists',
};

/** A row that should appear in the Dataset: not deleted, and not a task that never got its create. */
export function isLiveRow(entity: EntityName, row: { deleted: boolean }): boolean {
  if (row.deleted) return false;
  return !(entity === 'task' && (row as { title?: string }).title === '');
}

/**
 * The materialized view: the server-confirmed base with every outbox op (pending and sent but not yet
 * confirmed by a pull) replayed on top, in order. Tombstones are left out of the Dataset.
 */
export function materialize(base: Iterable<BaseRow>, outboxOps: readonly AnyOp[]): Dataset {
  const baseMap = new Map<string, BaseRow>();
  for (const b of base) baseMap.set(rowKey(b.entity, b.id), b);
  const grouped = groupOps(outboxOps);
  const keys = new Set<string>([...baseMap.keys(), ...grouped.keys()]);
  const ds = emptyDataset();
  for (const k of keys) {
    const [entity, id] = splitKey(k);
    const row = materializeRow(entity, id, baseMap.get(k)?.row, grouped.get(k) ?? []);
    if (row && isLiveRow(entity, row)) (ds[DATASET_KEY[entity]] as unknown[]).push(row);
  }
  return ds;
}
