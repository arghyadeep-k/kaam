// Verifier harness: real DataStore/SyncEngine on fake-indexeddb against the REAL server (in-process Hono app).
// Copied into <worktree>/client/src/data/ to run under the client vitest project.
import { ENTITY_NAMES, type EntityName, type PullResponse } from '@kaam/shared';
import { createApi, NetworkError, UnauthorizedError, type Api } from '../api';
import { setStore } from '../instance';
import { DataStore, type ChannelLike } from '../store';
import { SyncEngine, type SyncEnv } from '../sync';
import { isLiveRow } from '../materialize';
import { makeServer, testConfig, type TestServer } from '../../../../server/src/testkit';
import { createServer } from '../../../../server/src/app';
import Database from 'better-sqlite3';

export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  const next = () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0x100000000;
  };
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    pick: <T>(a: readonly T[]): T | undefined =>
      a.length ? a[Math.floor(next() * a.length)] : undefined,
    chance: (p: number) => next() < p,
  };
}
export type Rng = ReturnType<typeof rng>;

/** In-memory BroadcastChannel hub; delivery is async (macrotask) like the real thing. */
export class Hub {
  members = new Set<ChannelLike>();
  delivered = 0;
  make(): ChannelLike {
    const ch: ChannelLike = {
      onmessage: null,
      postMessage: (msg: unknown) => {
        const data = structuredClone(msg);
        for (const m of this.members) {
          if (m === ch) continue;
          setTimeout(() => {
            this.delivered++;
            m.onmessage?.({ data });
          }, 0);
        }
      },
      close: () => {
        this.members.delete(ch);
      },
    };
    this.members.add(ch);
    return ch;
  }
}

/** A Web Lock substitute shared by the tabs of one device. */
export class Lock {
  private held: Promise<void> | null = null;
  async run(wait: boolean, fn: () => Promise<void>): Promise<boolean> {
    if (this.held && !wait) return false;
    while (this.held) await this.held;
    let release!: () => void;
    this.held = new Promise((r) => (release = r));
    try {
      await fn();
    } finally {
      this.held = null;
      release();
    }
    return true;
  }
}

export interface Faults {
  offline: boolean;
  sessionExpired: boolean;
  /** probabilities per request */
  dropResponse: number;
  duplicate: number;
  maxDelayMs: number;
}

export class ServerBox {
  srv: TestServer;
  cookie = '';
  constructor(password: string | null = null) {
    this.srv = makeServer({ password }, () => new Date());
  }
  snapshot(): Buffer {
    return this.srv.db.serialize();
  }
  /** Restore an older copy of the same database (same instanceId, lower seq). */
  restore(buf: Buffer) {
    const db = new Database(buf);
    const config = testConfig({ password: null });
    this.srv = { ...createServer({ db, config, now: () => new Date() }), db, config };
  }
  /** A brand-new database (new instanceId). */
  fresh() {
    this.srv = makeServer({ password: null }, () => new Date());
  }
  get app() {
    return this.srv.app;
  }
  async full(): Promise<PullResponse> {
    const r = await this.app.request('/api/sync?cursor=0', { headers: { cookie: this.cookie } });
    return (await r.json()) as PullResponse;
  }
  appliedOpIds(): string[] {
    return (this.srv.db.prepare('SELECT op_id FROM applied_ops').all() as { op_id: string }[]).map(
      (r) => r.op_id,
    );
  }
}

/** Api against the real server with injectable faults. */
export function faultyApi(box: ServerBox, faults: Faults, r: Rng, log: string[]): Api {
  let cookie = '';
  const fetchFn = (async (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (cookie) headers.set('cookie', cookie);
    const res = await box.app.request(path, { ...init, headers, signal: undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0]!;
    return res;
  }) as unknown as typeof fetch;
  const real = createApi(fetchFn);
  const delay = async () => {
    if (faults.maxDelayMs > 0)
      await new Promise((res) => setTimeout(res, r.int(faults.maxDelayMs + 1)));
  };
  const gate = () => {
    if (faults.offline) throw new NetworkError('offline');
    if (faults.sessionExpired) throw new UnauthorizedError();
  };
  return {
    async push(ops) {
      await delay();
      gate();
      let res = await real.push(ops);
      if (r.chance(faults.duplicate)) {
        log.push('dup-push');
        res = await real.push(ops);
      }
      await delay();
      if (r.chance(faults.dropResponse)) {
        log.push('drop-push');
        throw new NetworkError('dropped');
      }
      return res;
    },
    async pull(c) {
      await delay();
      gate();
      const res = await real.pull(c);
      await delay();
      if (r.chance(faults.dropResponse / 2)) {
        log.push('drop-pull');
        throw new NetworkError('dropped');
      }
      return res;
    },
    async settings() {
      gate();
      return real.settings();
    },
    async me() {
      if (faults.offline) throw new NetworkError('offline');
      return { authRequired: true, authenticated: !faults.sessionExpired };
    },
    async login(pw) {
      if (faults.offline) throw new NetworkError('offline');
      if (pw !== 'pw') throw new UnauthorizedError();
      faults.sessionExpired = false;
    },
    async logout() {},
  };
}

export function env(device: { faults: Faults; lock: Lock }): SyncEnv {
  return {
    isOnline: () => !device.faults.offline,
    isVisible: () => true,
    withLock: (wait, fn) => device.lock.run(wait, fn),
    // The fuzzer drives cycles itself; background timers are not armed.
    setTimeout: () => 0,
    clearTimeout: () => {},
    now: () => Date.now(),
    rand: () => 0,
    listen: () => () => {},
  };
}

export interface Tab {
  store: DataStore;
  engine: SyncEngine;
  label: string;
}
export interface DeviceSim {
  name: string;
  dbName: string;
  hub: Hub;
  lock: Lock;
  faults: Faults;
  tabs: Tab[];
  log: string[];
}

let dbN = 0;
export async function newDevice(
  box: ServerBox,
  name: string,
  r: Rng,
  nTabs = 1,
): Promise<DeviceSim> {
  const d: DeviceSim = {
    name,
    dbName: `v3-${name}-${++dbN}-${Math.random().toString(36).slice(2)}`,
    hub: new Hub(),
    lock: new Lock(),
    faults: { offline: false, sessionExpired: false, dropResponse: 0, duplicate: 0, maxDelayMs: 0 },
    tabs: [],
    log: [],
  };
  for (let i = 0; i < nTabs; i++) await openTab(box, d, r);
  return d;
}

export async function openTab(box: ServerBox, d: DeviceSim, r: Rng): Promise<Tab> {
  const store = await DataStore.open({
    dbName: d.dbName,
    channel: d.hub.make(),
    strictValidation: true,
  });
  const engine = new SyncEngine(store, faultyApi(box, d.faults, r, d.log), env(d));
  const tab = { store, engine, label: `${d.name}/${store.deviceId}` };
  d.tabs.push(tab);
  return tab;
}

export function closeTab(d: DeviceSim, tab: Tab) {
  tab.engine.stop();
  tab.store.close();
  d.tabs = d.tabs.filter((t) => t !== tab);
}

export const settleTimers = async (n = 5) => {
  for (let i = 0; i < n; i++) await new Promise((res) => setTimeout(res, 2));
};

/** Server live rows and tombstones, keyed `entity:id`. */
export async function serverState(box: ServerBox) {
  let cursor = 0;
  const all = new Map<string, Record<string, unknown>>();
  for (;;) {
    const r = await box.app.request(`/api/sync?cursor=${cursor}`, {
      headers: { cookie: box.cookie },
    });
    const p = (await r.json()) as PullResponse;
    for (const e of ENTITY_NAMES)
      for (const row of p.changes[e] as unknown as Record<string, unknown>[])
        all.set(`${e}:${row.id}`, row);
    cursor = p.cursor;
    if (!p.more) break;
  }
  return all;
}

export function liveFromServer(all: Map<string, Record<string, unknown>>) {
  const live = new Map<string, Record<string, unknown>>();
  for (const [k, row] of all) {
    const e = k.split(':')[0] as EntityName;
    if (isLiveRow(e, row as { deleted: boolean })) live.set(k, row);
  }
  return live;
}

export function liveFromStore(s: DataStore) {
  const ds = s.getDataset();
  const live = new Map<string, Record<string, unknown>>();
  const map: Record<string, EntityName> = {
    tasks: 'task',
    taskTags: 'taskTag',
    lists: 'list',
    tags: 'tag',
    subtasks: 'subtask',
    smartLists: 'smartList',
  };
  for (const [k, e] of Object.entries(map))
    for (const row of (ds as unknown as Record<string, Record<string, unknown>[]>)[k]!)
      live.set(`${e}:${row.id}`, row);
  return live;
}

export function diffMaps(
  a: Map<string, unknown>,
  b: Map<string, unknown>,
  la = 'client',
  lb = 'server',
) {
  const out: string[] = [];
  for (const [k, v] of a) {
    if (!b.has(k)) out.push(`${k} only in ${la}: ${JSON.stringify(v)}`);
    else if (JSON.stringify(sortKeys(v)) !== JSON.stringify(sortKeys(b.get(k))))
      out.push(
        `${k} differs:\n  ${la}=${JSON.stringify(sortKeys(v))}\n  ${lb}=${JSON.stringify(sortKeys(b.get(k)))}`,
      );
  }
  for (const k of b.keys())
    if (!a.has(k)) out.push(`${k} only in ${lb}: ${JSON.stringify(b.get(k))}`);
  return out;
}
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]),
    );
  return v;
}

export function switchTo(tab: Tab) {
  setStore(tab.store);
}
