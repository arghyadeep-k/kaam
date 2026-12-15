import {
  INBOX_LIST_ID,
  TAG_PALETTE,
  localInstant,
  makeOp,
  nextOccurrenceOps,
  nextTagSort,
  normalizeTagName,
  parseQuickAdd,
  successorId,
  taskTagId,
  todayISO,
  ulid,
  validateOp,
  type AnyOp,
  type EntityMap,
  type EntityName,
  type HHMM,
  type ID,
  type ISODate,
  type List,
  type RepeatRule,
  type SmartList,
  type Subtask,
  type Tag,
  type Task,
  type TaskFilter,
  type TaskTag,
} from '@kaam/shared';
import type { ServerSettings } from './db';
import { getActiveCredentials } from './credentials';
import { getEngine, getStore } from './instance';
import { materializeRow, rowKey } from './materialize';
import type { DataStore, UndoGroup } from './store';

const UNDO_LIMIT = 20;

// ---------- op building ----------

/** Collects the ops of one user action; reads see the store plus the rows this action already created. */
class Draft {
  readonly ops: AnyOp[] = [];
  private overlay = new Map<string, unknown>();
  constructor(readonly store: DataStore) {}

  get ds() {
    return this.store.getDataset();
  }

  private current<T>(entity: EntityName, id: ID): T | undefined {
    const k = rowKey(entity, id);
    return (this.overlay.has(k) ? this.overlay.get(k) : this.store.row(entity, id)) as
      T | undefined;
  }

  /** A live row, or undefined. */
  get<E extends EntityName>(entity: E, id: ID): EntityMap[E] | undefined {
    const r = this.current<EntityMap[E]>(entity, id);
    return r && !r.deleted ? r : undefined;
  }

  add<E extends EntityName>(
    entity: E,
    id: ID,
    kind: AnyOp['kind'],
    fields?: Record<string, unknown>,
  ): void {
    this.push(makeOp(this.store.clock, entity, id, kind, fields as never) as AnyOp);
  }

  push(op: AnyOp): void {
    this.ops.push(op);
    const k = rowKey(op.entity, op.id);
    this.overlay.set(
      k,
      materializeRow(op.entity, op.id, this.current(op.entity, op.id) as never, [op]),
    );
  }

  private overlayDeleted(entity: EntityName, id: ID): boolean {
    const k = rowKey(entity, id);
    const o = this.overlay.get(k) as { deleted?: boolean } | undefined;
    return o?.deleted === true;
  }

  /** Live tags including ones created earlier in this action. */
  tags(): Tag[] {
    const out = new Map<ID, Tag>();
    for (const t of this.ds.tags) if (!this.overlayDeleted('tag', t.id)) out.set(t.id, t);
    for (const [k, v] of this.overlay) {
      if (!k.startsWith('tag\u0000')) continue;
      const t = v as Tag;
      if (!t.deleted) out.set(t.id, t);
    }
    return [...out.values()];
  }
  lists(): List[] {
    const out = new Map<ID, List>();
    for (const l of this.ds.lists) if (!this.overlayDeleted('list', l.id)) out.set(l.id, l);
    for (const [k, v] of this.overlay) {
      if (!k.startsWith('list\u0000')) continue;
      const l = v as List;
      if (!l.deleted) out.set(l.id, l);
    }
    return [...out.values()];
  }

  /** Id of the tag with this name, creating it (next palette colour) when it does not exist. */
  tagId(rawName: string, color?: string): ID {
    const name = normalizeTagName(rawName);
    const existing = this.tags().find((t) => t.name === name);
    if (existing) return existing.id;
    const id = ulid();
    this.add('tag', id, 'create', {
      name,
      color: color ?? TAG_PALETTE[this.tags().length % TAG_PALETTE.length],
      sort: nextTagSort(this.tags()),
    });
    return id;
  }

  /** Id of the list with this name (case-insensitive; "inbox" is the Inbox), creating it when new. */
  listId(rawName: string): ID {
    const name = rawName.trim();
    if (name.toLowerCase() === 'inbox') return INBOX_LIST_ID;
    const existing = this.lists().find((l) => l.name.toLowerCase() === name.toLowerCase());
    if (existing) return existing.id;
    const id = ulid();
    const sort = this.lists().reduce((m, l) => Math.max(m, l.sort), 0) + 1;
    this.add('list', id, 'create', { name, sort, createdAt: localInstant() });
    return id;
  }

  taskTags(taskId: ID): TaskTag[] {
    const seen = new Map<ID, TaskTag>();
    for (const tt of this.ds.taskTags) if (tt.taskId === taskId) seen.set(tt.id, tt);
    for (const [k, v] of this.overlay) {
      if (!k.startsWith('taskTag\u0000')) continue;
      const tt = v as TaskTag;
      if (tt.taskId !== taskId) continue;
      if (tt.deleted) seen.delete(tt.id);
      else seen.set(tt.id, tt);
    }
    return [...seen.values()];
  }
}

function newTaskFields(input: CreateTaskInput, listId: ID): Record<string, unknown> {
  return {
    title: input.title.trim(),
    listId,
    dueDate: input.dueDate ?? null,
    dueTime: input.dueTime ?? null,
    repeat: input.repeat ?? null,
    reminder: input.reminder ?? null,
    notes: input.notes ?? '',
    done: false,
    doneAt: null,
    createdAt: localInstant(),
    repeatOf: null,
  };
}

// ---------- committing, validation, undo ----------

type InverseStep = UndoGroup['inverse'][number];

/**
 * Thrown by every mutating action when the local write fails (typically IndexedDB quota). Nothing was
 * saved and nothing changed on screen, so a caller such as the quick-add box should KEEP its input text
 * and may offer a retry. The store also raises `getSaveError()`, which the app shows as a toast.
 */
export class SaveError extends Error {
  constructor(cause: unknown) {
    super("Couldn't save. Storage may be full.");
    this.name = 'SaveError';
    this.cause = cause;
  }
}

async function saving<T>(store: DataStore, fn: () => Promise<T>): Promise<T> {
  try {
    const r = await fn();
    store.reportSaveError(null);
    return r;
  } catch (e) {
    const err = new SaveError(e);
    store.reportSaveError(err.message);
    throw err;
  }
}

function stripReserved(row: Record<string, unknown>): Record<string, unknown> {
  const out = { ...row };
  delete out.id;
  delete out.updatedAt;
  delete out.deleted;
  return out;
}

/** Ops that restore what `op` changed, computed against the row as it was just before `op`. */
function inverseOf(op: AnyOp, prev: Record<string, unknown> | undefined): InverseStep | null {
  const live = prev && prev.deleted !== true ? prev : undefined;
  switch (op.kind) {
    case 'create':
      return live
        ? {
            entity: op.entity,
            id: op.id,
            kind: 'create',
            fields: stripReserved(live),
            revive: true,
          }
        : { entity: op.entity, id: op.id, kind: 'delete', fields: {} };
    case 'patch': {
      if (!prev) return null;
      const fields: Record<string, unknown> = {};
      for (const k of Object.keys(op.fields)) fields[k] = prev[k];
      return { entity: op.entity, id: op.id, kind: 'patch', fields };
    }
    case 'delete':
      return live
        ? {
            entity: op.entity,
            id: op.id,
            kind: 'create',
            fields: stripReserved(live),
            revive: true,
          }
        : null;
  }
}

async function commitDraft(d: Draft, opts: { undoable?: boolean } = {}): Promise<void> {
  const store = d.store;
  const good: AnyOp[] = [];
  const inverse: InverseStep[] = [];
  const sim = new Map<string, unknown>();
  for (const op of d.ops) {
    const v = validateOp(op);
    if (!v.ok) {
      if (store.strictValidation) throw new Error(`Invalid operation: ${v.reason}`);
      await store.addIssue({
        opId: op.opId,
        entity: op.entity,
        id: op.id,
        reason: v.reason,
        at: new Date().toISOString(),
      });
      continue;
    }
    const k = rowKey(op.entity, op.id);
    const prev = (sim.has(k) ? sim.get(k) : store.row(op.entity, op.id)) as
      Record<string, unknown> | undefined;
    const inv = inverseOf(op, prev);
    if (inv) inverse.unshift(inv);
    sim.set(k, materializeRow(op.entity, op.id, prev as never, [op]));
    good.push(op);
  }
  if (good.length === 0) return;
  await saving(store, () => store.commit(good));
  if (opts.undoable !== false) {
    store.undoStack.push({ opIds: good.map((o) => o.opId), inverse });
    if (store.undoStack.length > UNDO_LIMIT) store.undoStack.shift();
  }
}

async function act(fn: (d: Draft) => ID | void): Promise<ID | void> {
  const d = new Draft(getStore());
  const r = fn(d);
  await commitDraft(d);
  return r;
}

/** Undoes this tab's last action group. Still-pending ops are simply withdrawn; otherwise inverse ops are written. */
export async function undo(): Promise<boolean> {
  const store = getStore();
  const group = store.undoStack.pop();
  if (!group) return false;
  if (await saving(store, () => store.removePending(group.opIds))) return true;
  const d = new Draft(store);
  for (const s of group.inverse) {
    let fields = s.fields;
    if (s.revive) {
      // Re-create from the row as it is NOW (server's latest base + pending ops), not as it was when
      // the action ran, so another device's later edits survive the undo.
      const cur = store.row<Record<string, unknown>>(s.entity, s.id);
      if (cur) fields = stripReserved(cur);
    }
    d.add(s.entity, s.id, s.kind, fields);
  }
  await commitDraft(d, { undoable: false });
  return true;
}

// ---------- tasks ----------

export interface CreateTaskInput {
  title: string;
  listId?: ID;
  tagNames?: string[];
  dueDate?: ISODate | null;
  dueTime?: HHMM | null;
  repeat?: RepeatRule | null;
  notes?: string;
  reminder?: string | null;
}

function buildCreateTask(d: Draft, input: CreateTaskInput, listId: ID): ID {
  const id = ulid();
  d.add('task', id, 'create', newTaskFields(input, listId));
  for (const name of new Set((input.tagNames ?? []).map(normalizeTagName).filter(Boolean))) {
    const tagId = d.tagId(name);
    d.add('taskTag', taskTagId(id, tagId), 'create', { taskId: id, tagId });
  }
  return id;
}

export async function createTask(input: CreateTaskInput): Promise<ID> {
  return (await act((d) => buildCreateTask(d, input, input.listId ?? INBOX_LIST_ID))) as ID;
}

export async function quickAdd(text: string): Promise<ID | null> {
  const p = parseQuickAdd(text, todayISO());
  if (!p.title.trim()) return null;
  return (await act((d) =>
    buildCreateTask(
      d,
      {
        title: p.title,
        tagNames: p.tagNames,
        dueDate: p.dueDate,
        dueTime: p.dueTime,
        repeat: p.repeat,
      },
      p.listName ? d.listId(p.listName) : INBOX_LIST_ID,
    ),
  )) as ID;
}

type TaskPatch = Partial<
  Pick<Task, 'title' | 'listId' | 'dueDate' | 'dueTime' | 'repeat' | 'reminder' | 'notes'>
>;

function definedFields<T extends object>(patch: T): Record<string, unknown> {
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
}

function requireRow<E extends EntityName>(d: Draft, entity: E, id: ID): EntityMap[E] {
  const r = d.get(entity, id);
  if (!r) throw new Error(`${entity} ${id} not found`);
  return r;
}

export async function updateTask(id: ID, patch: TaskPatch): Promise<void> {
  await act((d) => {
    requireRow(d, 'task', id);
    const fields = definedFields(patch);
    if (typeof fields.title === 'string') fields.title = fields.title.trim();
    if (Object.keys(fields).length > 0) d.add('task', id, 'patch', fields);
  });
}

export async function setDone(id: ID, done: boolean): Promise<void> {
  await act((d) => {
    const task = requireRow(d, 'task', id);
    if (task.done === done) return;
    const doneAt = done ? localInstant() : null;
    d.add('task', id, 'patch', { done, doneAt });
    if (!done || !task.repeat) return;
    const updated = requireRow(d, 'task', id);
    const tagIds = d
      .taskTags(id)
      .map((tt) => tt.tagId)
      .filter((tid) => d.tags().some((t) => t.id === tid));
    const subtasks = d.ds.subtasks.filter((s) => s.taskId === id);
    const ops = nextOccurrenceOps({
      task: updated,
      tagIds,
      subtasks,
      clock: d.store.clock,
      // Only a LIVE successor blocks a spawn: if it was deleted (or undone), completing again revives it.
      successorExists: d.get('task', successorId(id)) !== undefined,
    });
    for (const op of ops) d.push(op);
  });
}

export async function deleteTask(id: ID): Promise<void> {
  await act((d) => {
    requireRow(d, 'task', id);
    d.add('task', id, 'delete');
  });
}

// ---------- tags on tasks ----------

export async function setTaskTags(id: ID, tagNames: string[]): Promise<void> {
  await act((d) => {
    requireRow(d, 'task', id);
    const wanted = new Set<ID>();
    for (const n of tagNames.map(normalizeTagName).filter(Boolean)) wanted.add(d.tagId(n));
    const have = new Map(d.taskTags(id).map((tt) => [tt.tagId, tt]));
    for (const tagId of wanted) {
      if (!have.has(tagId)) d.add('taskTag', taskTagId(id, tagId), 'create', { taskId: id, tagId });
    }
    for (const [tagId] of have) {
      if (!wanted.has(tagId)) d.add('taskTag', taskTagId(id, tagId), 'delete');
    }
  });
}

export async function addTag(id: ID, name: string): Promise<void> {
  await act((d) => {
    requireRow(d, 'task', id);
    const tagId = d.tagId(name);
    if (!d.taskTags(id).some((tt) => tt.tagId === tagId)) {
      d.add('taskTag', taskTagId(id, tagId), 'create', { taskId: id, tagId });
    }
  });
}

export async function removeTag(id: ID, tagId: ID): Promise<void> {
  await act((d) => {
    if (d.taskTags(id).some((tt) => tt.tagId === tagId)) {
      d.add('taskTag', taskTagId(id, tagId), 'delete');
    }
  });
}

// ---------- subtasks ----------

export async function addSubtask(taskId: ID, title: string): Promise<ID> {
  return (await act((d) => {
    requireRow(d, 'task', taskId);
    const id = ulid();
    const sort = d.ds.subtasks
      .filter((s) => s.taskId === taskId)
      .reduce((m, s) => Math.max(m, s.sort), 0);
    d.add('subtask', id, 'create', { taskId, title: title.trim(), done: false, sort: sort + 1 });
    return id;
  })) as ID;
}

export async function updateSubtask(
  id: ID,
  patch: Partial<Pick<Subtask, 'title' | 'sort' | 'done'>>,
): Promise<void> {
  await act((d) => {
    requireRow(d, 'subtask', id);
    const fields = definedFields(patch);
    if (typeof fields.title === 'string') fields.title = fields.title.trim();
    if (Object.keys(fields).length > 0) d.add('subtask', id, 'patch', fields);
  });
}

export const setSubtaskDone = (id: ID, done: boolean): Promise<void> => updateSubtask(id, { done });

export async function deleteSubtask(id: ID): Promise<void> {
  await act((d) => {
    requireRow(d, 'subtask', id);
    d.add('subtask', id, 'delete');
  });
}

// ---------- lists ----------

export async function createList(name: string): Promise<ID> {
  return (await act((d) => d.listId(name))) as ID;
}

export async function renameList(id: ID, name: string): Promise<void> {
  await act((d) => {
    if (id === INBOX_LIST_ID) throw new Error('The Inbox cannot be renamed');
    requireRow(d, 'list', id);
    d.add('list', id, 'patch', { name: name.trim() });
  });
}

export async function deleteList(id: ID): Promise<void> {
  await act((d) => {
    if (id === INBOX_LIST_ID) throw new Error('The Inbox cannot be deleted');
    requireRow(d, 'list', id);
    for (const t of d.ds.tasks) {
      if (t.listId === id) d.add('task', t.id, 'patch', { listId: INBOX_LIST_ID });
    }
    for (const s of d.ds.smartLists) {
      const view = s.filter.view;
      const viewHit = typeof view === 'object' && 'list' in view && view.list === id;
      if (s.filter.listIds.includes(id) || viewHit) {
        const filter: TaskFilter = {
          ...s.filter,
          listIds: s.filter.listIds.filter((x) => x !== id),
          view: viewHit ? { list: INBOX_LIST_ID } : s.filter.view,
        };
        d.add('smartList', s.id, 'patch', { filter });
      }
    }
    d.add('list', id, 'delete');
  });
}

// ---------- tags ----------

export async function createTag(name: string, color?: string): Promise<ID> {
  return (await act((d) => d.tagId(name, color))) as ID;
}

export async function updateTag(
  id: ID,
  patch: Partial<Pick<Tag, 'name' | 'color'>>,
): Promise<void> {
  await act((d) => {
    requireRow(d, 'tag', id);
    const fields = definedFields(patch);
    if (typeof fields.name === 'string') fields.name = normalizeTagName(fields.name);
    if (Object.keys(fields).length > 0) d.add('tag', id, 'patch', fields);
  });
}

export async function deleteTag(id: ID): Promise<void> {
  await act((d) => {
    requireRow(d, 'tag', id);
    d.add('tag', id, 'delete');
  });
}

// ---------- smart lists ----------

export async function saveSmartList(name: string, filter: TaskFilter): Promise<ID> {
  return (await act((d) => {
    const id = ulid();
    const sort = d.ds.smartLists.reduce((m, s) => Math.max(m, s.sort), 0) + 1;
    d.add('smartList', id, 'create', { name: name.trim(), filter, sort });
    return id;
  })) as ID;
}

export async function updateSmartList(
  id: ID,
  patch: Partial<Pick<SmartList, 'name' | 'filter' | 'sort'>>,
): Promise<void> {
  await act((d) => {
    requireRow(d, 'smartList', id);
    const fields = definedFields(patch);
    if (typeof fields.name === 'string') fields.name = fields.name.trim();
    if (Object.keys(fields).length > 0) d.add('smartList', id, 'patch', fields);
  });
}

export async function deleteSmartList(id: ID): Promise<void> {
  await act((d) => {
    requireRow(d, 'smartList', id);
    d.add('smartList', id, 'delete');
  });
}

/** Signs out (the outbox is kept and syncs after the next sign-in). */
export async function logout(): Promise<void> {
  await getEngine()?.logout();
}

/** Replaces the calendar-feed token on the server (old feed links stop working) and keeps the new one. */
export async function rotateFeedToken(): Promise<void> {
  let res: Response;
  const cred = getActiveCredentials();
  try {
    res = await fetch(`${cred?.baseUrl ?? ''}/api/settings/feed-token/rotate`, {
      method: 'POST',
      headers: cred ? { Authorization: `Bearer ${cred.token}` } : {},
      credentials: 'omit',
    });
  } catch {
    throw new Error('Offline. Try again when this device is online.');
  }
  if (res.status === 401) throw new Error('Sign in again to change the feed token.');
  if (!res.ok) throw new Error(`The server refused (HTTP ${res.status}).`);
  await getStore().setSettings((await res.json()) as ServerSettings);
}
