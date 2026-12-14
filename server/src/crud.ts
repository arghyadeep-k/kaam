import {
  buildViews,
  DEFAULT_FILTER,
  INBOX_LIST_ID,
  localInstant,
  makeOp,
  nextOccurrenceOps,
  nextTagSort,
  normalizeTagName,
  sortTags,
  successorId,
  TAG_PALETTE,
  taskTagId,
  ulid,
  validateOp,
  type AnyOp,
  type HLClock,
  type ID,
  type List,
  type SmartList,
  type Tag,
  type Task,
  type TaskFilter,
  type TaskView,
} from '@kaam/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { body, HttpError } from './http';
import { createOp, type Store } from './store';

/** Run API-generated ops: validate everything first so a bad request changes nothing. */
function run(store: Store, ops: AnyOp[]): void {
  for (const o of ops) {
    const v = validateOp(o);
    if (!v.ok) throw new HttpError(400, v.reason);
  }
  const r = store.applyOps(ops, { internal: true });
  if (r.rejected[0]) throw new HttpError(400, r.rejected[0].reason);
}

/** Collects ops for one request, creating lists and tags by name when missing. */
class Plan {
  readonly ops: AnyOp[] = [];
  readonly lists: Pick<List, 'id' | 'name'>[];
  readonly tags: Pick<Tag, 'id' | 'name' | 'sort'>[];
  readonly clock: HLClock;

  constructor(private readonly store: Store) {
    this.clock = store.apiClock();
    this.lists = store.live('list');
    this.tags = store.live('tag');
  }

  nowISO(): string {
    return this.store.now().toISOString();
  }

  listId(name: string): ID {
    const lower = name.trim().toLowerCase();
    const inbox = this.store.get('list', INBOX_LIST_ID);
    const inboxName = inbox && !inbox.row.deleted ? inbox.row.name.toLowerCase() : null;
    // The built-in Inbox is addressed by its current name or "inbox"; never create a second one.
    if (lower === 'inbox' || lower === inboxName) return INBOX_LIST_ID;
    const found = this.lists.find((l) => l.name.toLowerCase() === name.trim().toLowerCase());
    if (found) return found.id;
    const id = ulid();
    this.ops.push(
      createOp(this.clock, 'list', id, {
        name: name.trim(),
        sort: this.lists.length,
        createdAt: this.nowISO(),
      }),
    );
    this.lists.push({ id, name: name.trim() });
    return id;
  }

  tagId(raw: string): ID {
    const name = normalizeTagName(raw);
    const found = this.tags.find((t) => t.name === name);
    if (found) return found.id;
    const id = ulid();
    const color = TAG_PALETTE[this.tags.length % TAG_PALETTE.length] as string;
    const sort = nextTagSort(this.tags);
    this.ops.push(createOp(this.clock, 'tag', id, { name, color, sort }));
    this.tags.push({ id, name, sort });
    return id;
  }

  add(op: AnyOp): void {
    this.ops.push(op);
  }

  /** Spawn the single successor of a just-completed repeating task (unless it already exists). */
  spawn(task: Task, tagIds: ID[]): void {
    // Only a LIVE successor blocks a spawn: after it was deleted, completing again revives it.
    const existing = this.store.get('task', successorId(task.id));
    const successorExists = existing !== undefined && !existing.row.deleted;
    const subtasks = this.store.liveByTask('subtask', task.id);
    for (const o of nextOccurrenceOps({
      task,
      tagIds,
      subtasks,
      clock: this.clock,
      successorExists,
    })) {
      this.ops.push(o);
    }
  }

  commit(): void {
    run(this.store, this.ops);
  }
}

/** Every live row of every table as task views (shared buildViews). */
export function loadViews(store: Store, tasks: Task[] = store.live('task')): TaskView[] {
  return buildViews({
    tasks,
    taskTags: store.live('taskTag'),
    lists: store.live('list'),
    tags: store.live('tag'),
    subtasks: store.live('subtask'),
    smartLists: store.live('smartList'),
  });
}

export function taskViews(store: Store, tasks: Task[]) {
  return loadViews(store, tasks).map((v) => ({
    id: v.task.id,
    title: v.task.title,
    listId: v.task.listId,
    list: v.list?.name ?? '',
    tags: v.tags.map((t) => t.name),
    dueDate: v.task.dueDate,
    dueTime: v.task.dueTime,
    repeat: v.task.repeat,
    reminder: v.task.reminder,
    notes: v.task.notes,
    done: v.task.done,
    doneAt: v.task.doneAt,
    createdAt: v.task.createdAt,
    updatedAt: v.task.updatedAt,
    repeatOf: v.task.repeatOf,
    subtasks: v.subtasks.map((s) => ({ id: s.id, title: s.title, done: s.done, sort: s.sort })),
  }));
}

export function liveTasks(store: Store): Task[] {
  // A row that only ever received a patch (no create yet) still has an empty title; skip it.
  return store.live('task').filter((t) => t.title !== '');
}

const nullableStr = z.string().nullable();
const repeatS = z.record(z.string(), z.unknown()).nullable();
const nonBlank = z.string().trim().min(1);

const taskCreate = z.strictObject({
  title: nonBlank,
  list: nonBlank.optional(),
  tags: z.array(z.string()).optional(),
  dueDate: nullableStr.optional(),
  dueTime: nullableStr.optional(),
  repeat: repeatS.optional(),
  reminder: nullableStr.optional(),
  notes: z.string().optional(),
  done: z.boolean().optional(),
});

const taskPatch = z.strictObject({
  title: nonBlank.optional(),
  list: nonBlank.optional(),
  tags: z.array(z.string()).optional(),
  dueDate: nullableStr.optional(),
  dueTime: nullableStr.optional(),
  repeat: repeatS.optional(),
  reminder: nullableStr.optional(),
  notes: z.string().optional(),
  done: z.boolean().optional(),
});

export function crudRoutes(store: Store): Hono {
  const r = new Hono();

  // ---------- tasks ----------
  r.get('/tasks', (c) => {
    const includeDone = ['1', 'true'].includes(c.req.query('includeDone') ?? '');
    const tasks = liveTasks(store)
      .filter((t) => includeDone || !t.done)
      .sort(
        (a, b) =>
          (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') ||
          (a.dueTime ?? '').localeCompare(b.dueTime ?? '') ||
          a.createdAt.localeCompare(b.createdAt),
      );
    return c.json(taskViews(store, tasks));
  });

  r.post('/tasks', async (c) => {
    const b = await body(c, taskCreate);
    const plan = new Plan(store);
    const id = ulid();
    const listId = b.list === undefined ? INBOX_LIST_ID : plan.listId(b.list);
    const done = b.done ?? false;
    const createdAt = plan.nowISO();
    const taskOp = createOp(plan.clock, 'task', id, {
      title: b.title,
      listId,
      dueDate: b.dueDate ?? null,
      dueTime: b.dueTime ?? null,
      repeat: (b.repeat ?? null) as Task['repeat'],
      reminder: b.reminder ?? null,
      notes: b.notes ?? '',
      done,
      doneAt: done ? localInstant(store.now()) : null,
      createdAt,
    });
    const check = validateOp(taskOp);
    if (!check.ok) throw new HttpError(400, check.reason);
    plan.add(taskOp);
    const tagIds: ID[] = [];
    for (const name of new Set((b.tags ?? []).map(normalizeTagName))) {
      const tagId = plan.tagId(name);
      tagIds.push(tagId);
      plan.add(createOp(plan.clock, 'taskTag', taskTagId(id, tagId), { taskId: id, tagId }));
    }
    if (done) {
      plan.spawn({ ...(check.op.fields as object), id, deleted: false } as Task, tagIds);
    }
    plan.commit();
    const t = store.get('task', id)?.row as Task;
    return c.json(taskViews(store, [t])[0], 201);
  });

  r.patch('/tasks/:id', async (c) => {
    const id = c.req.param('id');
    const existing = store.get('task', id);
    if (!existing || existing.row.deleted) throw new HttpError(404, 'task not found');
    const b = await body(c, taskPatch);
    const plan = new Plan(store);
    const fields: Partial<Task> = {};
    if (b.title !== undefined) fields.title = b.title;
    if (b.list !== undefined) fields.listId = plan.listId(b.list);
    if (b.dueDate !== undefined) fields.dueDate = b.dueDate;
    if (b.dueTime !== undefined) fields.dueTime = b.dueTime;
    if (b.repeat !== undefined) fields.repeat = b.repeat as Task['repeat'];
    if (b.reminder !== undefined) fields.reminder = b.reminder;
    if (b.notes !== undefined) fields.notes = b.notes;
    if (b.done !== undefined && b.done !== existing.row.done) {
      fields.done = b.done;
      fields.doneAt = b.done ? localInstant(store.now()) : null;
    }
    if (Object.keys(fields).length > 0) {
      plan.add(makeOp(plan.clock, 'task', id, 'patch', fields));
    }
    const have = new Set(
      store
        .live('taskTag')
        .filter((tt) => tt.taskId === id)
        .map((tt) => tt.tagId),
    );
    let finalTags = [...have];
    if (b.tags !== undefined) {
      const want = new Set(b.tags.map((n) => plan.tagId(n)));
      for (const tagId of want) {
        if (!have.has(tagId)) {
          plan.add(createOp(plan.clock, 'taskTag', taskTagId(id, tagId), { taskId: id, tagId }));
        }
      }
      for (const tagId of have) {
        if (!want.has(tagId)) {
          plan.add(makeOp(plan.clock, 'taskTag', taskTagId(id, tagId), 'delete'));
        }
      }
      finalTags = [...want];
    }
    if (b.done === true) {
      // Validate the patch first so a bad repeat rule is a 400, not a crash while spawning.
      for (const o of plan.ops) {
        const v = validateOp(o);
        if (!v.ok) throw new HttpError(400, v.reason);
      }
      plan.spawn({ ...existing.row, ...fields }, finalTags);
    }
    plan.commit();
    const t = store.get('task', id)?.row as Task;
    return c.json(taskViews(store, [t])[0]);
  });

  r.delete('/tasks/:id', (c) => {
    const id = c.req.param('id');
    const existing = store.get('task', id);
    if (!existing || existing.row.deleted) throw new HttpError(404, 'task not found');
    run(store, [makeOp(store.apiClock(), 'task', id, 'delete')]);
    return c.json({ ok: true, id });
  });

  // ---------- lists ----------
  const listCreate = z.strictObject({ name: nonBlank, sort: z.number().optional() });
  const listPatch = z.strictObject({
    name: nonBlank.optional(),
    sort: z.number().optional(),
  });
  const listNameTaken = (name: string, exceptId?: ID) =>
    (exceptId !== INBOX_LIST_ID && name.trim().toLowerCase() === 'inbox') ||
    store
      .live('list')
      .some((l) => l.id !== exceptId && l.name.toLowerCase() === name.trim().toLowerCase());
  r.get('/lists', (c) => c.json(store.live('list').sort((a, b) => a.sort - b.sort)));
  r.post('/lists', async (c) => {
    const b = await body(c, listCreate);
    if (listNameTaken(b.name)) throw new HttpError(409, 'a list with that name already exists');
    const id = ulid();
    run(store, [
      createOp(store.apiClock(), 'list', id, {
        name: b.name,
        sort: b.sort ?? store.live('list').length,
        createdAt: store.now().toISOString(),
      }),
    ]);
    return c.json(store.get('list', id)?.row, 201);
  });
  r.patch('/lists/:id', async (c) => {
    const id = c.req.param('id');
    const ex = store.get('list', id);
    if (!ex || ex.row.deleted) throw new HttpError(404, 'list not found');
    const b = await body(c, listPatch);
    const fields: Partial<List> = {};
    if (b.name !== undefined) {
      if (listNameTaken(b.name, id)) {
        throw new HttpError(409, 'a list with that name already exists');
      }
      fields.name = b.name;
    }
    if (b.sort !== undefined) fields.sort = b.sort;
    run(store, [makeOp(store.apiClock(), 'list', id, 'patch', fields)]);
    return c.json(store.get('list', id)?.row);
  });
  r.delete('/lists/:id', (c) => {
    const id = c.req.param('id');
    if (id === INBOX_LIST_ID) throw new HttpError(409, 'the Inbox cannot be deleted');
    const ex = store.get('list', id);
    if (!ex || ex.row.deleted) throw new HttpError(404, 'list not found');
    const clock = store.apiClock();
    const ops: AnyOp[] = [];
    // Tasks in the deleted list move to the Inbox; smart lists stop filtering on it.
    for (const t of store.live('task')) {
      if (t.listId === id) {
        ops.push(makeOp(clock, 'task', t.id, 'patch', { listId: INBOX_LIST_ID }));
      }
    }
    for (const s of store.live('smartList')) {
      const viewHit =
        typeof s.filter.view === 'object' && 'list' in s.filter.view && s.filter.view.list === id;
      if (s.filter.listIds.includes(id) || viewHit) {
        const filter: TaskFilter = {
          ...s.filter,
          listIds: s.filter.listIds.filter((x) => x !== id),
          view: viewHit ? { list: INBOX_LIST_ID } : s.filter.view,
        };
        ops.push(makeOp(clock, 'smartList', s.id, 'patch', { filter }));
      }
    }
    ops.push(makeOp(clock, 'list', id, 'delete'));
    run(store, ops);
    return c.json({ ok: true, id });
  });

  // ---------- tags ----------
  const tagCreate = z.strictObject({ name: nonBlank, color: z.string().optional() });
  const tagPatch = z.strictObject({
    name: nonBlank.optional(),
    color: z.string().optional(),
  });
  const tagNameTaken = (name: string, exceptId?: ID) =>
    store.live('tag').some((t) => t.id !== exceptId && t.name === name);
  r.get('/tags', (c) => c.json(sortTags(store.live('tag'))));
  r.post('/tags', async (c) => {
    const b = await body(c, tagCreate);
    const tags = store.live('tag');
    const name = normalizeTagName(b.name);
    if (name === '') throw new HttpError(400, 'name must not be blank');
    if (tagNameTaken(name)) throw new HttpError(409, 'tag already exists');
    const id = ulid();
    run(store, [
      createOp(store.apiClock(), 'tag', id, {
        name,
        color: b.color ?? (TAG_PALETTE[tags.length % TAG_PALETTE.length] as string),
        sort: nextTagSort(tags),
      }),
    ]);
    return c.json(store.get('tag', id)?.row, 201);
  });
  r.patch('/tags/:id', async (c) => {
    const id = c.req.param('id');
    const ex = store.get('tag', id);
    if (!ex || ex.row.deleted) throw new HttpError(404, 'tag not found');
    const b = await body(c, tagPatch);
    const fields: Partial<Tag> = {};
    if (b.name !== undefined) {
      const name = normalizeTagName(b.name);
      if (name === '') throw new HttpError(400, 'name must not be blank');
      if (tagNameTaken(name, id)) throw new HttpError(409, 'tag already exists');
      fields.name = name;
    }
    if (b.color !== undefined) fields.color = b.color;
    run(store, [makeOp(store.apiClock(), 'tag', id, 'patch', fields)]);
    return c.json(store.get('tag', id)?.row);
  });
  r.delete('/tags/:id', (c) => {
    const id = c.req.param('id');
    const ex = store.get('tag', id);
    if (!ex || ex.row.deleted) throw new HttpError(404, 'tag not found');
    run(store, [makeOp(store.apiClock(), 'tag', id, 'delete')]);
    return c.json({ ok: true, id });
  });

  // ---------- smart lists ----------
  const filterS = z.record(z.string(), z.unknown());
  const smartCreate = z.strictObject({
    name: nonBlank,
    filter: filterS.optional(),
    sort: z.number().optional(),
  });
  const smartPatch = z.strictObject({
    name: nonBlank.optional(),
    filter: filterS.optional(),
    sort: z.number().optional(),
  });
  r.get('/smart-lists', (c) => c.json(store.live('smartList').sort((a, b) => a.sort - b.sort)));
  r.post('/smart-lists', async (c) => {
    const b = await body(c, smartCreate);
    const id = ulid();
    run(store, [
      createOp(store.apiClock(), 'smartList', id, {
        name: b.name,
        filter: { ...DEFAULT_FILTER, ...b.filter } as TaskFilter,
        sort: b.sort ?? store.live('smartList').length,
      }),
    ]);
    return c.json(store.get('smartList', id)?.row, 201);
  });
  r.patch('/smart-lists/:id', async (c) => {
    const id = c.req.param('id');
    const ex = store.get('smartList', id);
    if (!ex || ex.row.deleted) throw new HttpError(404, 'smart list not found');
    const b = await body(c, smartPatch);
    const fields: Partial<SmartList> = {};
    if (b.name !== undefined) fields.name = b.name;
    if (b.sort !== undefined) fields.sort = b.sort;
    // Merge into the stored filter instead of replacing it.
    if (b.filter !== undefined) fields.filter = { ...ex.row.filter, ...b.filter } as TaskFilter;
    run(store, [makeOp(store.apiClock(), 'smartList', id, 'patch', fields)]);
    return c.json(store.get('smartList', id)?.row);
  });
  r.delete('/smart-lists/:id', (c) => {
    const id = c.req.param('id');
    const ex = store.get('smartList', id);
    if (!ex || ex.row.deleted) throw new HttpError(404, 'smart list not found');
    run(store, [makeOp(store.apiClock(), 'smartList', id, 'delete')]);
    return c.json({ ok: true, id });
  });

  return r;
}
