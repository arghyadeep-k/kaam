import { randomBytes, scryptSync } from 'node:crypto';
import {
  createClock,
  makeOp,
  ulid,
  type AnyOp,
  type EntityMap,
  type EntityName,
  type HLClock,
  type PullResponse,
  type PushResponse,
} from '@kaam/shared';
import type { Hono } from 'hono';
import { createServer, type Env, type Server } from './app';
import type { UserRow, Accounts } from './auth';
import { openAuthDb } from './authdb';
import type { Config } from './config';
import type { Db } from './db';
import { createHasher, type HashLimits, type Hasher } from './passwords';
import type { Store } from './store';
import { UserStores } from './userstores';

/** Test helpers: in-memory server, simulated devices and JSON request shortcuts. */
export const FIXED_NOW = () => new Date(2026, 11, 14, 12, 0, 0);

/** Cheap scrypt parameters so tests that sign in many times stay fast. */
export const TEST_PARAMS = { ln: 10, r: 8, p: 1 } as const;
export const TEST_PASSWORD = 'correct horse battery';

export function testConfig(over: Partial<Config> = {}): Config {
  return {
    port: 0,
    host: '127.0.0.1',
    dbPath: ':memory:',
    usersDir: '',
    adminUsername: null,
    adminPassword: null,
    adminUsernameVar: 'KAAM_ADMIN_USERNAME',
    adminPasswordVar: 'KAAM_ADMIN_PASSWORD',
    signups: 'closed',
    corsOrigins: [],
    serverName: 'test-server',
    seed: false,
    staticDir: null,
    trustProxy: false,
    warnings: [],
    ...over,
  };
}

/** Anything with Hono's `request`. */
export interface Requester {
  request(input: string, init?: RequestInit): Response | Promise<Response>;
}

export interface TestServer extends BareServer {
  /** Requests as the default user (bearer token), unless the request sets its own Authorization. */
  app: Requester;
  user: UserRow;
  token: string;
  /** The default user's database and store. */
  db: Db;
  store: Store;
  /** Add an account without the HTTP layer; returns its token and an authed requester. */
  addUser(
    username: string,
    opts?: { admin?: boolean; password?: string; remember?: boolean; adoptDb?: Db },
  ): { user: UserRow; token: string; app: Requester; store: Store };
}

/** Synchronous account creation for fixtures (the real path hashes asynchronously). */
function insertUser(
  accounts: Accounts,
  now: () => Date,
  seed: boolean,
  username: string,
  password: string,
  admin: boolean,
  adopt?: Db,
): UserRow {
  const id = ulid(now().getTime());
  const salt = randomBytes(16);
  const { ln, r, p } = TEST_PARAMS;
  const key = scryptSync(password.normalize('NFKC'), salt, 32, { N: 2 ** ln, r, p });
  const b64 = (b: Buffer) => b.toString('base64').replace(/=+$/, '');
  const hash = `$scrypt$ln=${ln},r=${r},p=${p}$${b64(salt)}$${b64(key)}`;
  const store = adopt ? accounts.stores.adopt(id, adopt) : accounts.stores.create(id, seed);
  const t = now().getTime();
  accounts.db
    .prepare(
      `INSERT INTO users (id, username, name, pw_hash, admin, disabled, created_at, updated_at)
       VALUES (?, ?, '', ?, ?, 0, ?, ?)`,
    )
    .run(id, username, hash, admin ? 1 : 0, t, t);
  accounts.setFeedToken(id, store.feedToken);
  return accounts.byId(id) as UserRow;
}

export interface BareServer extends Omit<Server, 'app'> {
  raw: Hono<Env>;
  authDb: Db;
  config: Config;
  hasher: Hasher;
  authed(token: string): Requester;
}

export interface ServerOptions {
  /** Real per-user database files in this directory instead of in-memory ones. */
  dir?: string;
  hasher?: Hasher;
  /** Use this database for the default user (a restored snapshot). */
  adoptDb?: Db;
  hashLimits?: HashLimits;
}

/** A server with no accounts at all. */
export function makeBareServer(
  over: Partial<Config> = {},
  now: () => Date = FIXED_NOW,
  opts: ServerOptions = {},
): BareServer {
  const authDb = openAuthDb(':memory:');
  const config = testConfig(over);
  if (opts.dir) config.usersDir = opts.dir;
  const hasher = opts.hasher ?? createHasher(TEST_PARAMS);
  const stores = new UserStores({ dir: opts.dir ?? null, now });
  const server = createServer({ authDb, config, now, stores, hasher, hashLimits: opts.hashLimits });
  const authed = (token: string): Requester => ({
    request: (input, init) => {
      const headers = new Headers(init?.headers);
      if (!headers.has('authorization')) headers.set('authorization', `Bearer ${token}`);
      return server.app.request(input, { ...init, headers });
    },
  });
  return { ...server, raw: server.app, authDb, config, hasher, authed };
}

/** A server with one admin account, `tester`, signed in. */
export function makeServer(
  over: Partial<Config> = {},
  now: () => Date = FIXED_NOW,
  opts: ServerOptions = {},
): TestServer {
  const bare = makeBareServer(over, now, opts);
  const addUser: TestServer['addUser'] = (username, o = {}) => {
    const user = insertUser(
      bare.accounts,
      now,
      bare.config.seed,
      username,
      o.password ?? TEST_PASSWORD,
      o.admin ?? false,
      o.adoptDb,
    );
    const { token } = bare.accounts.startSession(user.id, o.remember ?? false, 'test');
    return { user, token, app: bare.authed(token), store: bare.stores.get(user.id) };
  };
  const first = addUser('tester', { admin: true, adoptDb: opts.adoptDb });
  return {
    ...bare,
    app: first.app,
    user: first.user,
    token: first.token,
    db: first.store.db,
    store: first.store,
    addUser,
  };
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

export async function push(app: Requester, ops: unknown[]): Promise<PushResponse> {
  const res = await app.request('/api/sync', json({ ops }));
  if (res.status !== 200) throw new Error(`push failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as PushResponse;
}

export async function pull(app: Requester, cursor = 0): Promise<PullResponse> {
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
