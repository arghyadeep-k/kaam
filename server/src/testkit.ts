import {
  createClock,
  makeOp,
  type AnyOp,
  type EntityMap,
  type EntityName,
  type HLClock,
  type PullResponse,
  type PushResponse,
} from '@kaam/shared';
import type { Hono } from 'hono';
import { createServer, type Server } from './app';
import type { Config } from './config';
import { openDb, type Db } from './db';

/** Test helpers: in-memory server, simulated devices and JSON request shortcuts. */
export const FIXED_NOW = () => new Date(2026, 11, 14, 12, 0, 0);

export function testConfig(over: Partial<Config> = {}): Config {
  return {
    port: 0,
    host: '127.0.0.1',
    dbPath: ':memory:',
    password: null,
    insecureNoAuth: true,
    allowedHosts: [],
    serverName: 'test-server',
    seed: false,
    staticDir: null,
    trustProxy: false,
    ...over,
  };
}

export interface TestServer extends Server {
  db: Db;
  config: Config;
}

export function makeServer(over: Partial<Config> = {}, now: () => Date = FIXED_NOW): TestServer {
  const db = openDb(':memory:');
  const config = testConfig(over);
  return { ...createServer({ db, config, now }), db, config };
}

/** A simulated client device with its own HLC; `at` pins the wall clock. */
export class Device {
  readonly clock: HLClock;
  constructor(
    readonly id: string,
    private wall: number = Date.UTC(2026, 11, 14, 12),
  ) {
    this.clock = createClock(id, { wallNow: () => this.wall });
  }
  at(ms: number): this {
    this.wall = ms;
    return this;
  }
  op<E extends EntityName>(
    entity: E,
    id: string,
    kind: 'create' | 'patch' | 'delete',
    fields?: Partial<Omit<EntityMap[E], 'id' | 'updatedAt' | 'deleted'>>,
  ): AnyOp {
    return makeOp(this.clock, entity, id, kind, fields as never) as AnyOp;
  }
}

export const json = (body: unknown, init: RequestInit = {}): RequestInit => ({
  method: 'POST',
  ...init,
  headers: { 'content-type': 'application/json', ...(init.headers as Record<string, string>) },
  body: JSON.stringify(body),
});

export async function push(app: Hono, ops: unknown[]): Promise<PushResponse> {
  const res = await app.request('/api/sync', json({ ops }));
  if (res.status !== 200) throw new Error(`push failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as PushResponse;
}

export async function pull(app: Hono, cursor = 0): Promise<PullResponse> {
  const res = await app.request(`/api/sync?cursor=${cursor}`);
  return (await res.json()) as PullResponse;
}

export function taskFields(over: Record<string, unknown> = {}) {
  return {
    title: 'Task',
    listId: 'list1',
    dueDate: null,
    dueTime: null,
    repeat: null,
    reminder: null,
    notes: '',
    done: false,
    doneAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    repeatOf: null,
    ...over,
  };
}
