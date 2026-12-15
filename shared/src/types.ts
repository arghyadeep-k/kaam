/** ULID, client-generated. */
export type ID = string;
/** Hybrid logical clock "<15-digit wall ms>:<5-digit counter>:<deviceId>", lexicographically comparable. */
export type HLC = string;
/** "YYYY-MM-DD" (local calendar date, no tz). */
export type ISODate = string;
/** "09:00", 24h. */
export type HHMM = string;
export type RepeatRule =
  | { kind: 'days' | 'weeks'; every: number }
  | { kind: 'months'; every: number; anchorDay?: number }
  | { kind: 'monthlyOn'; day: number }; // 1..31, clamps to month end

interface Base {
  id: ID;
  updatedAt: HLC;
  deleted: boolean;
}
export interface List extends Base {
  name: string;
  sort: number;
  createdAt: string;
}
/** name is lowercase, no '#'. */
export interface Tag extends Base {
  name: string;
  color: string;
  /** Display order (ascending). Rows from before tags had an order lack it; they sort last, by name. */
  sort: number;
}
export interface Task extends Base {
  title: string;
  listId: ID;
  dueDate: ISODate | null;
  dueTime: HHMM | null;
  repeat: RepeatRule | null;
  /** Local ISO datetime "YYYY-MM-DDTHH:mm". */
  reminder: string | null;
  notes: string;
  done: boolean;
  doneAt: string | null;
  /** ISO instant. */
  createdAt: string;
  /** Task this was spawned from by recurrence. */
  repeatOf: ID | null;
}
/** id = `${taskId}:${tagId}` */
export interface TaskTag extends Base {
  taskId: ID;
  tagId: ID;
}
export interface Subtask extends Base {
  taskId: ID;
  title: string;
  done: boolean;
  sort: number;
}
export type DueFilter = 'any' | 'today' | 'week' | 'none';
export type ViewKey = 'all' | 'today' | 'upcoming' | { list: ID } | { smart: ID };
export interface TaskFilter {
  view: ViewKey;
  tagIds: ID[];
  mode: 'any' | 'all';
  listIds: ID[];
  due: DueFilter;
  showDone: boolean;
  search: string;
}
export interface SmartList extends Base {
  name: string;
  filter: TaskFilter;
  sort: number;
}
export type EntityName = 'task' | 'list' | 'tag' | 'taskTag' | 'subtask' | 'smartList';
export interface EntityMap {
  task: Task;
  list: List;
  tag: Tag;
  taskTag: TaskTag;
  subtask: Subtask;
  smartList: SmartList;
}
export interface Op<E extends EntityName = EntityName> {
  opId: ID;
  entity: E;
  id: ID;
  kind: 'create' | 'patch' | 'delete';
  fields: Partial<Omit<EntityMap[E], 'id' | 'updatedAt' | 'deleted'>>;
  ts: HLC;
  deviceId: string;
}
/** Distributive union: each op is typed against its own entity. */
export type AnyOp = { [E in EntityName]: Op<E> }[EntityName];
export interface PushRequest {
  ops: AnyOp[];
}
export interface PushResponse {
  applied: ID[];
  rejected: { opId: ID; reason: string }[];
  cursor: number;
}
export interface PullResponse {
  cursor: number;
  /** Random id created once per server database; a change means a different database. */
  instanceId: string;
  /**
   * The account this data belongs to; a client must stop syncing if it differs from its own.
   * Always sent by servers with accounts. Optional in the type only until the client checks it.
   */
  userId?: string;
  /** The client's cursor is ahead of the server (database restored): do a full resync. */
  reset?: boolean;
  /** More rows remain after `cursor`; pull again from it. */
  more?: boolean;
  changes: { [E in EntityName]: EntityMap[E][] };
}
export type SyncState = 'synced' | 'syncing' | 'offline' | 'error' | 'signedOut';
export interface SyncIssue {
  opId: ID;
  entity: EntityName;
  id: ID;
  reason: string;
  at: string;
}
export interface SyncStatus {
  state: SyncState;
  pending: number;
  issues: SyncIssue[];
  lastSyncedAt: string | null;
}
export const TAG_PALETTE = [
  '#2F4FD8',
  '#C2410C',
  '#0F766E',
  '#7C3AED',
  '#B91C1C',
  '#A16207',
] as const;
