import { z } from 'zod';
import { INBOX_LIST_ID } from './builtins';
import { compareHLC, maxHLC, ZERO_HLC, type HLClock } from './hlc';
import { taskTagId, ulid } from './id';
import { isValidISODate } from './isoDate';
import type { AnyOp, EntityMap, EntityName, HLC, ID, Op } from './types';

/** Per-field timestamps; key '_deleted' holds the delete timestamp. */
export type FieldClock = Record<string, HLC>;
export interface Stored<E extends EntityName = EntityName> {
  row: EntityMap[E];
  clock: FieldClock;
}

export const ENTITY_NAMES: readonly EntityName[] = [
  'task',
  'list',
  'tag',
  'taskTag',
  'subtask',
  'smartList',
];

const DELETED = '_deleted';
const CREATED = '_created';
const EPOCH = '1970-01-01T00:00:00.000Z';
const RESERVED = ['id', 'updatedAt', 'deleted'] as const;

export function entityDefaults<E extends EntityName>(entity: E, id: ID): EntityMap[E] {
  const base = { id, updatedAt: ZERO_HLC, deleted: false };
  let row: unknown;
  switch (entity) {
    case 'task':
      row = {
        ...base,
        title: '',
        listId: '',
        dueDate: null,
        dueTime: null,
        repeat: null,
        reminder: null,
        notes: '',
        done: false,
        doneAt: null,
        createdAt: EPOCH,
        repeatOf: null,
      };
      break;
    case 'list':
      row = { ...base, name: '', sort: 0, createdAt: EPOCH };
      break;
    case 'tag':
      row = { ...base, name: '', color: '#000000', sort: 0 };
      break;
    case 'taskTag': {
      const i = id.indexOf(':');
      row = { ...base, taskId: i < 0 ? '' : id.slice(0, i), tagId: i < 0 ? '' : id.slice(i + 1) };
      break;
    }
    case 'subtask':
      row = { ...base, taskId: '', title: '', done: false, sort: 0 };
      break;
    case 'smartList':
      row = {
        ...base,
        name: '',
        filter: {
          view: 'all',
          tagIds: [],
          mode: 'any',
          listIds: [],
          due: 'any',
          showDone: false,
          search: '',
        },
        sort: 0,
      };
      break;
    default:
      throw new Error(`Unknown entity: ${String(entity)}`);
  }
  return row as EntityMap[E];
}

export function rowsEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b);
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((v, i) => rowsEqual(v, bb[i]));
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const ak = Object.keys(ao);
  if (ak.length !== Object.keys(bo).length) return false;
  return ak.every((k) => Object.prototype.hasOwnProperty.call(bo, k) && rowsEqual(ao[k], bo[k]));
}

function clone<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}

/**
 * Per-field last-write-wins merge. Commutative, associative and idempotent: any order of any
 * multiset of ops yields the same Stored.
 *
 * Liveness: a delete wins unless a strictly newer create exists (`_created`); patches never revive.
 * A `create` is a patch that also writes every default field (using the default value when the op
 * does not provide one), so creates converge regardless of whether other patches arrived first.
 */
export function applyOp<E extends EntityName>(
  current: Stored<E> | undefined,
  op: Op<E>,
): { next: Stored<E>; changed: boolean } {
  const defaults = entityDefaults(op.entity, op.id) as unknown as Record<string, unknown>;
  const row: Record<string, unknown> = current
    ? { ...(current.row as unknown as Record<string, unknown>) }
    : { ...defaults };
  const clock: FieldClock = { ...(current?.clock ?? {}) };
  if (!current) {
    for (const k of Object.keys(defaults)) {
      if (!(RESERVED as readonly string[]).includes(k)) clock[k] = ZERO_HLC;
    }
  }

  const write = (k: string, v: unknown) => {
    const prev = clock[k];
    if (prev === undefined || compareHLC(op.ts, prev) > 0) {
      row[k] = clone(v);
      clock[k] = op.ts;
    }
  };

  if (op.kind !== 'delete') {
    const fields = op.fields as Record<string, unknown>;
    const keys = new Set<string>(Object.keys(fields));
    if (op.kind === 'create') {
      for (const k of Object.keys(defaults)) keys.add(k);
      clock[CREATED] = maxHLC(clock[CREATED], op.ts) as HLC;
    }
    for (const k of keys) {
      if ((RESERVED as readonly string[]).includes(k) || !(k in defaults)) continue;
      const v = k in fields && fields[k] !== undefined ? fields[k] : defaults[k];
      write(k, v);
    }
  } else {
    clock[DELETED] = maxHLC(clock[DELETED], op.ts) as HLC;
  }

  // A delete wins unless a strictly newer create revives the row; patches never revive.
  const del = clock[DELETED];
  const cre = clock[CREATED];
  row.deleted = del !== undefined && (cre === undefined || compareHLC(del, cre) >= 0);
  row.updatedAt = maxHLC(...Object.values(clock)) ?? ZERO_HLC;

  const next = { row: row as unknown as EntityMap[E], clock };
  const changed =
    !current || !rowsEqual(current.row, next.row) || !rowsEqual(current.clock, next.clock);
  return { next: changed ? next : current, changed };
}

// ---------- validation ----------

const idRe = /^[0-9A-Za-z_-]{1,64}$/;
const hlcRe = /^\d{15}:\d{5}:[^:]+$/;
const ulidRe = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

const idS = z.string().regex(idRe, 'must be an id (1-64 chars of letters, digits, _ or -)');
const isoDateS = z.string().refine(isValidISODate, 'must be a valid date (YYYY-MM-DD)');
const instantS = z.iso.datetime({ offset: true });
const dueTimeS = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a 24h time (HH:mm)');
const reminderS = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/, 'must be YYYY-MM-DDTHH:mm')
  .refine((s) => isValidISODate(s.slice(0, 10)), 'must contain a valid date');

const repeatS = z.union([
  z.strictObject({
    kind: z.enum(['days', 'weeks']),
    every: z.number().int().min(1).max(999),
  }),
  z.strictObject({
    kind: z.literal('months'),
    every: z.number().int().min(1).max(999),
    anchorDay: z.number().int().min(1).max(31).optional(),
  }),
  z.strictObject({ kind: z.literal('monthlyOn'), day: z.number().int().min(1).max(31) }),
]);

const filterS = z.strictObject({
  view: z.union([
    z.enum(['all', 'today', 'upcoming']),
    z.strictObject({ list: idS }),
    z.strictObject({ smart: idS }),
  ]),
  tagIds: z.array(idS).max(500),
  mode: z.enum(['any', 'all']),
  listIds: z.array(idS).max(500),
  due: z.enum(['any', 'today', 'week', 'none']),
  showDone: z.boolean(),
  search: z.string().max(500),
});

const fieldSchemas = {
  task: z.strictObject({
    title: z.string().min(1).max(500),
    listId: idS,
    dueDate: isoDateS.nullable(),
    dueTime: dueTimeS.nullable(),
    repeat: repeatS.nullable(),
    reminder: reminderS.nullable(),
    notes: z.string().max(20000),
    done: z.boolean(),
    doneAt: instantS.nullable(),
    createdAt: instantS,
    repeatOf: idS.nullable(),
  }),
  list: z.strictObject({
    name: z.string().min(1).max(100),
    sort: z.number().finite(),
    createdAt: instantS,
  }),
  tag: z.strictObject({
    name: z
      .string()
      .regex(
        /^[a-z][a-z0-9_-]{0,39}$/,
        'must start with a lowercase letter, then letters, digits, _ or - (max 40)',
      ),
    color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'must be a #RRGGBB colour'),
    // Optional so ops from clients that predate tag order still validate; the server fills it in.
    sort: z.number().finite().optional(),
  }),
  taskTag: z.strictObject({ taskId: idS, tagId: idS }),
  subtask: z.strictObject({
    taskId: idS,
    title: z.string().min(1).max(500),
    done: z.boolean(),
    sort: z.number().finite(),
  }),
  smartList: z.strictObject({
    name: z.string().min(1).max(100),
    filter: filterS,
    sort: z.number().finite(),
  }),
} as const;

const partialSchemas = Object.fromEntries(
  ENTITY_NAMES.map((e) => [e, fieldSchemas[e].partial()]),
) as unknown as Record<EntityName, z.ZodType>;
/** Creates must carry every field (only optional ones such as repeat.anchorDay may be absent). */
const fullSchemas = fieldSchemas as unknown as Record<EntityName, z.ZodType>;

/**
 * Device ids that clients may not use (the server writes ops as these). A device id is reserved when,
 * lower-cased, it equals a prefix or starts with the prefix followed by '-' or '_'.
 *
 * Every client TAB must use its own deviceId (stable base + per-tab suffix); sharing one between
 * concurrent writers breaks the "equal HLC means the same op" invariant that merging relies on.
 */
export const RESERVED_DEVICE_PREFIXES = ['server', 'seed'] as const;
export function isReservedDeviceId(deviceId: string): boolean {
  const d = deviceId.toLowerCase();
  return RESERVED_DEVICE_PREFIXES.some(
    (p) => d === p || d.startsWith(p + '-') || d.startsWith(p + '_'),
  );
}

const deviceIdRe = /^[0-9A-Za-z_-]{1,40}$/;
const POISON = ['__proto__', 'constructor', 'prototype'];

/** Returns the path of the first prototype-pollution key found, if any. */
function findPoisonKey(v: unknown, path: string, depth = 0): string | undefined {
  if (typeof v !== 'object' || v === null || depth > 8) return undefined;
  for (const k of Object.keys(v)) {
    if (POISON.includes(k)) return path ? `${path}.${k}` : k;
    const hit = findPoisonKey(
      (v as Record<string, unknown>)[k],
      path ? `${path}.${k}` : k,
      depth + 1,
    );
    if (hit) return hit;
  }
  return undefined;
}

function fmtIssue(prefix: string, i: z.core.$ZodIssue): string {
  const path = i.path.length ? ` ${i.path.join('.')}` : '';
  if (i.code === 'unrecognized_keys') {
    const where = i.path.length ? `${i.path.join('.')}.` : '';
    return `${prefix}: unknown field ${(i as { keys: string[] }).keys.map((k) => `'${where}${k}'`).join(', ')}`;
  }
  return `${prefix}:${path} ${i.message}`;
}

export function validateOp(op: unknown): { ok: true; op: AnyOp } | { ok: false; reason: string } {
  const fail = (reason: string) => ({ ok: false as const, reason });
  if (typeof op !== 'object' || op === null || Array.isArray(op))
    return fail('Operation must be an object');
  const o = op as Record<string, unknown>;
  const allowed = ['opId', 'entity', 'id', 'kind', 'fields', 'ts', 'deviceId'];
  const extra = Object.keys(o).filter((k) => !allowed.includes(k));
  if (extra.length)
    return fail(`Operation has unknown key ${extra.map((k) => `'${k}'`).join(', ')}`);

  if (typeof o.opId !== 'string' || !ulidRe.test(o.opId))
    return fail('opId must be a 26-character ULID');
  if (typeof o.entity !== 'string' || !(ENTITY_NAMES as readonly string[]).includes(o.entity)) {
    return fail(`Unknown entity '${String(o.entity)}'`);
  }
  const entity = o.entity as EntityName;
  if (o.kind !== 'create' && o.kind !== 'patch' && o.kind !== 'delete') {
    return fail(`kind must be create, patch or delete (got '${String(o.kind)}')`);
  }
  if (typeof o.id !== 'string' || o.id.length === 0 || o.id.length > 200) {
    return fail(`${entity}: id must be a non-empty string up to 200 characters`);
  }
  if (entity === 'taskTag') {
    const m = /^([^:]+):([^:]+)$/.exec(o.id);
    if (!m || !idRe.test(m[1] as string) || !idRe.test(m[2] as string)) {
      return fail("taskTag: id must be '<taskId>:<tagId>'");
    }
  } else if (!idRe.test(o.id)) {
    return fail(`${entity}: id must be 1-64 characters of letters, digits, _ or -`);
  }
  if (typeof o.deviceId !== 'string' || !deviceIdRe.test(o.deviceId)) {
    return fail('deviceId must be 1-40 characters of letters, digits, _ or -');
  }
  if (typeof o.ts !== 'string' || !hlcRe.test(o.ts))
    return fail('ts is not a valid hybrid logical clock value');
  if (o.ts.slice(22) !== o.deviceId) return fail('ts device does not match deviceId');

  if (typeof o.fields !== 'object' || o.fields === null || Array.isArray(o.fields)) {
    return fail(`${entity}: fields must be an object`);
  }
  const fields = o.fields as Record<string, unknown>;
  for (const r of RESERVED) {
    if (r in fields) return fail(`${entity}: field '${r}' cannot be set by an operation`);
  }
  if (o.kind === 'delete') {
    if (entity === 'list' && o.id === INBOX_LIST_ID) return fail("The Inbox can't be deleted");
    if (Object.keys(fields).length > 0) return fail(`${entity}: a delete must not carry fields`);
    return { ok: true, op: o as unknown as AnyOp };
  }
  const poison = findPoisonKey(fields, '');
  if (poison) return fail(`${entity}: field '${poison}' is not allowed`);
  if (entity === 'taskTag' && o.kind === 'patch') {
    for (const k of ['taskId', 'tagId']) {
      if (k in fields) return fail(`taskTag: '${k}' cannot be changed by a patch`);
    }
  }
  const parsed = (o.kind === 'create' ? fullSchemas : partialSchemas)[entity].safeParse(fields);
  if (!parsed.success) {
    const i = parsed.error.issues[0] as z.core.$ZodIssue;
    return fail(fmtIssue(`${entity} ${o.kind}`, i));
  }
  if (entity === 'taskTag' && o.kind === 'create') {
    const f = fields as { taskId?: string; tagId?: string };
    if (f.taskId === undefined || f.tagId === undefined || o.id !== taskTagId(f.taskId, f.tagId)) {
      return fail("taskTag: id must equal '<taskId>:<tagId>'");
    }
  }
  return { ok: true, op: o as unknown as AnyOp };
}

export function makeOp<E extends EntityName>(
  clock: HLClock,
  entity: E,
  id: ID,
  kind: Op['kind'],
  fields?: Op<E>['fields'],
): Op<E> {
  return {
    opId: ulid(),
    entity,
    id,
    kind,
    fields: kind === 'delete' ? ({} as Op<E>['fields']) : (fields ?? ({} as Op<E>['fields'])),
    ts: clock.now(),
    deviceId: clock.deviceId,
  };
}
