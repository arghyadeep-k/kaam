import {
  entityDefaults,
  makeOp,
  TAG_PALETTE,
  taskTagId,
  ulid,
  validateOp,
  type AnyOp,
  type HLClock,
  type ID,
  type List,
  type SmartList,
  type Subtask,
  type Tag,
  type Task,
  type TaskFilter,
} from '@kaam/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { body, HttpError } from './http';
import type { Store } from './store';

/** Run API-generated ops: validate everything first so a bad request changes nothing. */
function run(store: Store, ops: AnyOp[]): void {
  for (const o of ops) {
    const v = validateOp(o);
    if (!v.ok) throw new HttpError(400, v.reason);
  }
  const r = store.applyOps(ops);
  if (r.rejected[0]) throw new HttpError(400, r.rejected[0].reason);
}

const normTag = (s: string) => s.trim().replace(/^#/, '').toLowerCase();

/** Collects ops for one request, creating lists and tags by name when missing. */
class Plan {
  readonly ops: AnyOp[] = [];
  readonly lists: Pick<List, 'id' | 'name'>[];
  readonly tags: Pick<Tag, 'id' | 'name'>[];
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
    const found = this.lists.find((l) => l.name.toLowerCase() === name.trim().toLowerCase());
    if (found) return found.id;
    const id = ulid();
    this.ops.push(
      makeOp(this.clock, 'list', id, 'create', {
        name: name.trim(),
        sort: this.lists.length,
        createdAt: this.nowISO(),
      }),
    );
    this.lists.push({ id, name: name.trim() });
    return id;
  }

  tagId(raw: string): ID {
    const name = normTag(raw);
    const found = this.tags.find((t) => t.name === name);
    if (found) return found.id;
    const id = ulid();
    const color = TAG_PALETTE[this.tags.length % TAG_PALETTE.length] as string;
    this.ops.push(makeOp(this.clock, 'tag', id, 'create', { name, color }));
    this.tags.push({ id, name });
    return id;
  }

  add(op: AnyOp): void {
    this.ops.push(op);
  }

  commit(): void {
    run(this.store, this.ops);
  }
}

export function taskViews(store: Store, tasks: Task[]) {
  const lists = new Map(store.live('list').map((l) => [l.id, l.name]));
  const tags = new Map(store.live('tag').map((t) => [t.id, t.name]));
  const tagsByTask = new Map<ID, string[]>();
  for (const tt of store.live('taskTag')) {
    const name = tags.get(tt.tagId);
    if (name) tagsByTask.set(tt.taskId, [...(tagsByTask.get(tt.taskId) ?? []), name]);
  }
  const subsByTask = new Map<ID, Subtask[]>();
  for (const s of store.live('subtask')) {
    subsByTask.set(s.taskId, [...(subsByTask.get(s.taskId) ?? []), s]);
  }
  return tasks.map((t) => ({
    id: t.id,
    title: t.title,
    listId: t.listId,
    list: lists.get(t.listId) ?? '',
    tags: (tagsByTask.get(t.id) ?? []).sort(),
    dueDate: t.dueDate,
    dueTime: t.dueTime,
    repeat: t.repeat,
    reminder: t.reminder,
    notes: t.notes,
    done: t.done,
    doneAt: t.doneAt,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    repeatOf: t.repeatOf,
    subtasks: (subsByTask.get(t.id) ?? [])
      .sort((a, b) => a.sort - b.sort)
      .map((s) => ({ id: s.id, title: s.title, done: s.done, sort: s.sort })),
  }));
}

export function liveTasks(store: Store): Task[] {
  // A row that only ever received a patch (no create yet) still has an empty title; skip it.
  return store.live('task').filter((t) => t.title !== '');
}

const nullableStr = z.string().nullable();
const repeatS = z.record(z.string(), z.unknown()).nullable();

const taskCreate = z.strictObject({
  title: z.string().min(1),
  list: z.string().min(1).optional(),
  tags: z.array(z.string()).optional(),
  dueDate: nullableStr.optional(),
  dueTime: nullableStr.optional(),
  repeat: repeatS.optional(),
  reminder: nullableStr.optional(),
  notes: z.string().optional(),
});

const taskPatch = z.strictObject({
  title: z.string().min(1).optional(),
  list: z.string().min(1).optional(),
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
    const listId = plan.listId(b.list ?? 'Inbox');
    plan.add(
      makeOp(plan.clock, 'task', id, 'create', {
        title: b.title,
        listId,
        dueDate: b.dueDate ?? null,
        dueTime: b.dueTime ?? null,
        repeat: (b.repeat ?? null) as Task['repeat'],
        reminder: b.reminder ?? null,
        notes: b.notes ?? '',
        done: false,
        doneAt: null,
        createdAt: plan.nowISO(),
        repeatOf: null,
      }),
    );
    for (const name of new Set(b.tags ?? [])) {
      const tagId = plan.tagId(name);
      plan.add(
        makeOp(plan.clock, 'taskTag', taskTagId(id, tagId), 'create', { taskId: id, tagId }),
      );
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
    if (b.done !== undefined) {
      fields.done = b.done;
      fields.doneAt = b.done ? plan.nowISO() : null;
    }
    if (Object.keys(fields).length > 0) {
      plan.add(makeOp(plan.clock, 'task', id, 'patch', fields));
    }
    if (b.tags !== undefined) {
      const want = new Set(b.tags.map((n) => plan.tagId(n)));
      const have = new Set(
        store
          .live('taskTag')
          .filter((tt) => tt.taskId === id)
          .map((tt) => tt.tagId),
      );
      for (const tagId of want) {
        if (!have.has(tagId)) {
          plan.add(
            makeOp(plan.clock, 'taskTag', taskTagId(id, tagId), 'create', { taskId: id, tagId }),
          );
        }
      }
      for (const tagId of have) {
        if (!want.has(tagId)) {
          plan.add(makeOp(plan.clock, 'taskTag', taskTagId(id, tagId), 'delete'));
        }
      }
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
  const listCreate = z.strictObject({ name: z.string().min(1), sort: z.number().optional() });
  const listPatch = z.strictObject({
    name: z.string().min(1).optional(),
    sort: z.number().optional(),
  });
  r.get('/lists', (c) => c.json(store.live('list').sort((a, b) => a.sort - b.sort)));
  r.post('/lists', async (c) => {
    const b = await body(c, listCreate);
    const lists = store.live('list');
    if (lists.some((l) => l.name.toLowerCase() === b.name.trim().toLowerCase())) {
      throw new HttpError(409, 'a list with that name already exists');
    }
    const id = ulid();
    run(store, [
      makeOp(store.apiClock(), 'list', id, 'create', {
        name: b.name.trim(),
        sort: b.sort ?? lists.length,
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
    if (b.name !== undefined) fields.name = b.name.trim();
    if (b.sort !== undefined) fields.sort = b.sort;
    run(store, [makeOp(store.apiClock(), 'list', id, 'patch', fields)]);
    return c.json(store.get('list', id)?.row);
  });
  r.delete('/lists/:id', (c) => {
    const id = c.req.param('id');
    const ex = store.get('list', id);
    if (!ex || ex.row.deleted) throw new HttpError(404, 'list not found');
    run(store, [makeOp(store.apiClock(), 'list', id, 'delete')]);
    return c.json({ ok: true, id });
  });

  // ---------- tags ----------
  const tagCreate = z.strictObject({ name: z.string().min(1), color: z.string().optional() });
  const tagPatch = z.strictObject({
    name: z.string().min(1).optional(),
    color: z.string().optional(),
  });
  r.get('/tags', (c) => c.json(store.live('tag').sort((a, b) => a.name.localeCompare(b.name))));
  r.post('/tags', async (c) => {
    const b = await body(c, tagCreate);
    const tags = store.live('tag');
    const name = normTag(b.name);
    if (tags.some((t) => t.name === name)) throw new HttpError(409, 'tag already exists');
    const id = ulid();
    run(store, [
      makeOp(store.apiClock(), 'tag', id, 'create', {
        name,
        color: b.color ?? (TAG_PALETTE[tags.length % TAG_PALETTE.length] as string),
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
    if (b.name !== undefined) fields.name = normTag(b.name);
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
    name: z.string().min(1),
    filter: filterS.optional(),
    sort: z.number().optional(),
  });
  const smartPatch = z.strictObject({
    name: z.string().min(1).optional(),
    filter: filterS.optional(),
    sort: z.number().optional(),
  });
  const baseFilter = () => entityDefaults('smartList', 'x').filter;
  r.get('/smart-lists', (c) => c.json(store.live('smartList').sort((a, b) => a.sort - b.sort)));
  r.post('/smart-lists', async (c) => {
    const b = await body(c, smartCreate);
    const id = ulid();
    run(store, [
      makeOp(store.apiClock(), 'smartList', id, 'create', {
        name: b.name.trim(),
        filter: { ...baseFilter(), ...b.filter } as TaskFilter,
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
    if (b.name !== undefined) fields.name = b.name.trim();
    if (b.sort !== undefined) fields.sort = b.sort;
    if (b.filter !== undefined) fields.filter = { ...baseFilter(), ...b.filter } as TaskFilter;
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
