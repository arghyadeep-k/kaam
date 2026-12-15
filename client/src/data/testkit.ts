import {
  applyOp,
  ENTITY_NAMES,
  validateOp,
  type AnyOp,
  type EntityName,
  type PullResponse,
  type PushResponse,
  type Stored,
} from '@kaam/shared';
import { AuthError } from './account';
import { HttpStatusError, NetworkError, UnauthorizedError, type Api } from './api';
import { setStore } from './instance';
import { DataStore, type StoreOptions } from './store';
import type { SyncEnv } from './sync';

let n = 0;

/** A store on its own fake-indexeddb database, no cross-tab channel. */
export async function testStore(opts: StoreOptions = {}): Promise<DataStore> {
  const store = await DataStore.open({
    dbName: `kaam-test-${++n}-${Math.random().toString(36).slice(2)}`,
    channel: null,
    strictValidation: true,
    ...opts,
  });
  setStore(store);
  return store;
}

/** The server's behaviour, reduced to what sync needs: shared applyOp, a seq cursor and paged pulls. */
export class FakeServer {
  instanceId = 'inst-1';
  userId = 'user-1';
  seq = 0;
  pageSize = 1000;
  rows = new Map<string, { entity: EntityName; seq: number; stored: Stored }>();
  applied = new Set<string>();
  pushes: AnyOp[][] = [];
  /** Throw this from the next calls (until cleared). */
  failWith: Error | null = null;
  /** Make the next push apply ops on the server but fail before the client sees the response. */
  dropNextPushResponse = false;
  /** Force the cursor a push response reports (to simulate lagging pulls). */
  pushCursorOverride: number | null = null;
  rejectIf: ((op: AnyOp) => string | null) | null = null;
  authed = true;
  authRequired = false;

  apply(ops: AnyOp[]): PushResponse {
    const res: PushResponse = { applied: [], rejected: [], cursor: 0 };
    for (const raw of ops) {
      const v = validateOp(raw);
      if (!v.ok) {
        res.rejected.push({ opId: raw.opId, reason: v.reason });
        continue;
      }
      const reason = this.rejectIf?.(v.op);
      if (reason) {
        res.rejected.push({ opId: v.op.opId, reason });
        continue;
      }
      if (this.applied.has(v.op.opId)) {
        res.applied.push(v.op.opId);
        continue;
      }
      const key = `${v.op.entity}:${v.op.id}`;
      const cur = this.rows.get(key);
      const { next, changed } = applyOp(cur?.stored as never, v.op as never);
      let seq = cur?.seq ?? this.seq;
      if (changed) seq = ++this.seq;
      this.rows.set(key, { entity: v.op.entity, seq, stored: next as Stored });
      this.applied.add(v.op.opId);
      res.applied.push(v.op.opId);
    }
    res.cursor = this.pushCursorOverride ?? this.seq;
    return res;
  }

  pull(cursor: number): PullResponse {
    const changes = Object.fromEntries(
      ENTITY_NAMES.map((e) => [e, []]),
    ) as unknown as PullResponse['changes'];
    if (cursor > this.seq)
      return {
        cursor: this.seq,
        instanceId: this.instanceId,
        userId: this.userId,
        reset: true,
        changes,
      };
    const rows = [...this.rows.values()]
      .filter((r) => r.seq > cursor)
      .sort((a, b) => a.seq - b.seq);
    const page = rows.slice(0, this.pageSize);
    const more = rows.length > page.length;
    for (const r of page) (changes[r.entity] as unknown[]).push(r.stored.row);
    const next = more ? (page[page.length - 1]?.seq ?? cursor) : this.seq;
    return more
      ? { cursor: next, instanceId: this.instanceId, userId: this.userId, more: true, changes }
      : { cursor: next, instanceId: this.instanceId, userId: this.userId, changes };
  }

  /** What an engine's `login(password)` runs in tests: 'pw' signs the account back in. */
  reauth = async (password: string): Promise<void> => {
    if (password !== 'pw') throw new AuthError('wrong password', 401);
    this.authed = true;
  };

  api(): Api & { calls: string[] } {
    const calls: string[] = [];
    const guard = () => {
      if (this.failWith) throw this.failWith;
      if (!this.authed) throw new UnauthorizedError();
    };
    return {
      calls,
      push: async (ops) => {
        calls.push('push');
        guard();
        this.pushes.push(ops);
        const res = this.apply(ops);
        if (this.dropNextPushResponse) {
          this.dropNextPushResponse = false;
          throw new NetworkError();
        }
        return res;
      },
      pull: async (cursor) => {
        calls.push(`pull:${cursor}`);
        guard();
        return this.pull(cursor);
      },
      settings: async () => {
        calls.push('settings');
        guard();
        return { serverName: 'fake.lan', feedToken: 't', feedPath: '/feeds/tasks.ics' };
      },
      me: async () => {
        calls.push('me');
        if (this.failWith instanceof NetworkError) throw this.failWith;
        return { authRequired: this.authRequired, authenticated: this.authed };
      },
      logout: async () => {
        this.authed = false;
      },
    };
  }
}

export const serverError = (status = 500) => new HttpStatusError(status);

export interface FakeEnv extends SyncEnv {
  timers: { fn: () => void; ms: number; id: number }[];
  online: boolean;
  visible: boolean;
  time: number;
  fire(trigger: 'online' | 'offline' | 'focus' | 'visible'): void;
  /** Runs the earliest pending timer. */
  tick(): void;
}

export function fakeEnv(): FakeEnv {
  let nextId = 1;
  let handler: ((k: 'online' | 'offline' | 'focus' | 'visible') => void) | null = null;
  const env: FakeEnv = {
    timers: [],
    online: true,
    visible: true,
    time: 1_700_000_000_000,
    isOnline: () => env.online,
    isVisible: () => env.visible,
    withLock: async (_wait, fn) => {
      await fn();
      return true;
    },
    setTimeout(fn, ms) {
      const id = nextId++;
      env.timers.push({ fn, ms, id });
      return id;
    },
    clearTimeout(id) {
      env.timers = env.timers.filter((t) => t.id !== id);
    },
    now: () => env.time,
    rand: () => 0,
    listen(h) {
      handler = h;
      return () => {
        handler = null;
      };
    },
    fire(k) {
      handler?.(k);
    },
    tick() {
      const t = env.timers.shift();
      if (t) {
        env.time += t.ms;
        t.fn();
      }
    },
  };
  return env;
}
