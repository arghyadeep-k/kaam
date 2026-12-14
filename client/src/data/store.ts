import {
  createClock,
  maxHLC,
  rowsEqual,
  type AnyOp,
  type Dataset,
  type EntityName,
  type HLClock,
  type PullResponse,
  type SyncIssue,
  type SyncState,
  type SyncStatus,
} from '@kaam/shared';
import {
  getMeta,
  openKaamDB,
  outboxToStored,
  type BaseRecord,
  type KDB,
  type OutboxRecord,
  type ServerSettings,
} from './db';
import { makeDeviceId, newDeviceBase } from './ids';
import {
  DATASET_KEY,
  emptyDataset,
  groupOps,
  isLiveRow,
  materializeRow,
  rowKey,
  splitKey,
} from './materialize';

export type Theme = 'system' | 'light' | 'dark';

export interface ChannelLike {
  postMessage(msg: unknown): void;
  // Method syntax keeps this bivariant so a real BroadcastChannel (MessageEvent) is assignable.
  onmessage: ((e: any) => void) | null; // eslint-disable-line @typescript-eslint/no-explicit-any
  close(): void;
}

export type ChannelMsg =
  | { type: 'changed'; keys: string[]; full?: boolean; source: 'local' | 'pull' }
  | { type: 'status'; state: SyncState }
  | { type: 'meta' }
  | { type: 'hello' };

export interface FullStatus extends SyncStatus {
  serverName: string | null;
  /** Last time the sync engine in any tab talked to the server. */
  lastSyncedAt: string | null;
}

export interface StoreOptions {
  dbName?: string;
  /** null disables cross-tab messaging. */
  channel?: ChannelLike | null;
  deviceBase?: string;
  tabSuffix?: string;
  wallNow?: () => number;
  /** Throw (instead of skip and record an issue) when a locally built op fails validation. */
  strictValidation?: boolean;
}

function defaultChannel(): ChannelLike | null {
  try {
    return typeof BroadcastChannel === 'undefined'
      ? null
      : (new BroadcastChannel('kaam') as ChannelLike);
  } catch {
    return null;
  }
}

const MAX_ISSUES = 100;

export class DataStore {
  readonly deviceId: string;
  readonly clock: HLClock;
  readonly strictValidation: boolean;
  /** Called after a local write (this tab or another): the sync engine schedules a flush. */
  onLocalChange: (() => void) | null = null;
  /** Called when another tab reports a sync state. */
  onRemoteState: ((s: SyncState) => void) | null = null;
  /** Called when another tab asks for the current status (a new tab opened). */
  onHello: (() => void) | null = null;
  /** Ops currently inside a push request. */
  readonly inflight = new Set<string>();
  /** Undo stack (per tab, newest last). */
  readonly undoStack: UndoGroup[] = [];

  private baseRows = new Map<string, BaseRecord>();
  private outboxRecs: OutboxRecord[] = [];
  private opsByKey = new Map<string, AnyOp[]>();
  private rows = new Map<string, unknown>();
  private live: { [E in EntityName]: Map<string, unknown> } = {
    task: new Map(),
    list: new Map(),
    tag: new Map(),
    taskTag: new Map(),
    subtask: new Map(),
    smartList: new Map(),
  };
  private dataset: Dataset = emptyDataset();
  private listeners = new Set<() => void>();
  private chan: ChannelLike | null;
  private queue: Promise<unknown> = Promise.resolve();
  private closed = false;

  private cursorV = 0;
  private instanceIdV: string | null = null;
  private settingsV: ServerSettings | null = null;
  private settingsAtV = 0;
  private themeV: Theme | null = null;
  private issuesV: SyncIssue[] = [];
  private lastSyncedV: string | null = null;
  private stateV: SyncState;
  private statusV: FullStatus;

  private constructor(
    readonly db: KDB,
    deviceId: string,
    clock: HLClock,
    chan: ChannelLike | null,
    strict: boolean,
  ) {
    this.deviceId = deviceId;
    this.clock = clock;
    this.chan = chan;
    this.strictValidation = strict;
    this.stateV = 'synced';
    this.statusV = {
      state: 'synced',
      pending: 0,
      issues: [],
      lastSyncedAt: null,
      serverName: null,
    };
  }

  static async open(opts: StoreOptions = {}): Promise<DataStore> {
    const db = await openKaamDB(opts.dbName);
    let deviceBase = await getMeta(db, 'deviceBase');
    if (!deviceBase) {
      // Another tab may race us here; the readwrite transaction keeps the first writer's value.
      const tx = db.transaction('meta', 'readwrite');
      deviceBase = ((await tx.store.get('deviceBase')) as string | undefined) ?? undefined;
      if (!deviceBase) {
        deviceBase = opts.deviceBase ?? newDeviceBase();
        await tx.store.put(deviceBase, 'deviceBase');
      }
      await tx.done;
    }
    const deviceId = makeDeviceId(deviceBase, opts.tabSuffix);
    const hlc = await getMeta(db, 'hlc');
    const clock = createClock(deviceId, {
      ...(hlc ? { initial: hlc } : {}),
      ...(opts.wallNow ? { wallNow: opts.wallNow } : {}),
    });
    const chan = opts.channel === undefined ? defaultChannel() : opts.channel;
    const strict = opts.strictValidation ?? import.meta.env.DEV;
    const store = new DataStore(db, deviceId, clock, chan, strict);
    await store.loadAll();
    store.stateV =
      typeof navigator !== 'undefined' && navigator.onLine === false
        ? 'offline'
        : store.outboxRecs.length > 0
          ? 'syncing'
          : 'synced';
    store.refreshStatus();
    if (chan) {
      chan.onmessage = (e) => store.onMessage(e.data as ChannelMsg);
      chan.postMessage({ type: 'hello' } satisfies ChannelMsg);
    }
    return store;
  }

  close(): void {
    this.closed = true;
    if (this.chan) {
      this.chan.onmessage = null;
      this.chan.close();
    }
    this.db.close();
  }

  // ---------- loading ----------

  private async loadAll(): Promise<void> {
    const [base, outbox] = await Promise.all([
      this.db.getAll('base'),
      this.db.getAllFromIndex('outbox', 'seq'),
    ]);
    this.baseRows = new Map(base.map((b) => [rowKey(b.entity, b.id), b]));
    this.outboxRecs = outbox.map(stripOpId);
    this.indexOutbox();
    await this.loadMeta();
    this.rows.clear();
    for (const m of Object.values(this.live)) m.clear();
    this.dataset = emptyDataset();
    this.recompute(new Set([...this.baseRows.keys(), ...this.opsByKey.keys()]));
  }

  private async loadMeta(): Promise<void> {
    const [cursor, instanceId, settings, settingsAt, theme, issues, lastSynced] = await Promise.all(
      [
        getMeta(this.db, 'cursor'),
        getMeta(this.db, 'instanceId'),
        getMeta(this.db, 'settings'),
        getMeta(this.db, 'settingsAt'),
        getMeta(this.db, 'theme'),
        getMeta(this.db, 'issues'),
        getMeta(this.db, 'lastSyncedAt'),
      ],
    );
    this.cursorV = cursor ?? 0;
    this.instanceIdV = instanceId ?? null;
    this.settingsV = settings ?? null;
    this.settingsAtV = settingsAt ?? 0;
    this.themeV = theme ?? null;
    this.issuesV = issues ?? [];
    this.lastSyncedV = lastSynced ?? null;
  }

  private indexOutbox(): void {
    this.opsByKey = groupOps(this.outboxRecs.map((r) => r.op));
  }

  // ---------- reads ----------

  getDataset(): Dataset {
    return this.dataset;
  }
  getStatus(): FullStatus {
    return this.statusV;
  }
  getSettings(): ServerSettings | null {
    return this.settingsV;
  }
  getTheme(): Theme | null {
    return this.themeV;
  }
  get cursor(): number {
    return this.cursorV;
  }
  get instanceId(): string | null {
    return this.instanceIdV;
  }
  get settingsAt(): number {
    return this.settingsAtV;
  }
  get pendingCount(): number {
    return this.outboxRecs.length;
  }
  /** Materialized row (tombstones included), or undefined when the row does not exist. */
  row<T = unknown>(entity: EntityName, id: string): T | undefined {
    return this.rows.get(rowKey(entity, id)) as T | undefined;
  }
  outbox(): readonly OutboxRecord[] {
    return this.outboxRecs;
  }
  baseRow(entity: EntityName, id: string): unknown {
    return this.baseRows.get(rowKey(entity, id))?.row;
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private notify(): void {
    for (const l of [...this.listeners]) l();
  }

  // ---------- materialization ----------

  /** Recomputes just these rows from base + outbox and swaps the changed arrays in the Dataset. */
  private recompute(keys: Iterable<string>): void {
    const dirty = new Set<EntityName>();
    for (const k of keys) {
      const [entity, id] = splitKey(k);
      const next = materializeRow(
        entity,
        id,
        this.baseRows.get(k)?.row as never,
        this.opsByKey.get(k) ?? [],
      ) as { deleted: boolean } | undefined;
      const prev = this.rows.get(k);
      if (next === undefined && prev === undefined) continue;
      if (next && prev && rowsEqual(next, prev)) continue;
      if (next) this.rows.set(k, next);
      else this.rows.delete(k);
      const liveMap = this.live[entity];
      if (next && isLiveRow(entity, next)) liveMap.set(id, next);
      else liveMap.delete(id);
      dirty.add(entity);
    }
    if (dirty.size === 0) return;
    const ds = { ...this.dataset };
    for (const e of dirty)
      (ds as Record<string, unknown>)[DATASET_KEY[e]] = [...this.live[e].values()];
    this.dataset = ds;
  }

  private refreshStatus(): boolean {
    const next: FullStatus = {
      state: this.stateV,
      pending: this.outboxRecs.length,
      issues: this.issuesV,
      lastSyncedAt: this.lastSyncedV,
      serverName: this.settingsV?.serverName ?? null,
    };
    const p = this.statusV;
    if (
      p.state === next.state &&
      p.pending === next.pending &&
      p.issues === next.issues &&
      p.lastSyncedAt === next.lastSyncedAt &&
      p.serverName === next.serverName
    )
      return false;
    this.statusV = next;
    return true;
  }

  private post(msg: ChannelMsg): void {
    try {
      this.chan?.postMessage(msg);
    } catch {
      /* channel closed */
    }
  }

  // ---------- local writes ----------

  /** Writes ops to the outbox in ONE transaction, then updates the view, other tabs and the sync loop. */
  async commit(ops: AnyOp[]): Promise<void> {
    if (ops.length === 0) return;
    const recs: OutboxRecord[] = [];
    const tx = this.db.transaction(['outbox', 'meta'], 'readwrite');
    let seq = ((await tx.objectStore('meta').get('seq')) as number | undefined) ?? 0;
    for (const op of ops) {
      const rec: OutboxRecord = { seq: ++seq, op, state: 'pending' };
      recs.push(rec);
      void tx.objectStore('outbox').put(outboxToStored(rec));
    }
    void tx.objectStore('meta').put(seq, 'seq');
    const prevHlc = (await tx.objectStore('meta').get('hlc')) as string | undefined;
    const top = maxHLC(prevHlc, ...ops.map((o) => o.ts));
    if (top) void tx.objectStore('meta').put(top, 'hlc');
    await tx.done;
    const have = new Set(this.outboxRecs.map((r) => r.op.opId));
    this.outboxRecs.push(...recs.filter((r) => !have.has(r.op.opId)));
    this.indexOutbox();
    const keys = ops.map((o) => rowKey(o.entity, o.id));
    this.recompute(keys);
    this.refreshStatus();
    this.notify();
    this.post({ type: 'changed', keys, source: 'local' });
    this.onLocalChange?.();
  }

  /**
   * Removes still-pending ops from the outbox (undo). Returns false, changing nothing, when any of them
   * is gone, already sent, or being pushed right now.
   */
  async removePending(opIds: string[]): Promise<boolean> {
    if (opIds.some((id) => this.inflight.has(id))) return false;
    const tx = this.db.transaction('outbox', 'readwrite');
    const recs = await Promise.all(opIds.map((id) => tx.store.get(id)));
    if (recs.some((r) => !r || r.state !== 'pending')) {
      await tx.done;
      return false;
    }
    for (const id of opIds) void tx.store.delete(id);
    await tx.done;
    const gone = new Set(opIds);
    const keys = this.outboxRecs
      .filter((r) => gone.has(r.op.opId))
      .map((r) => rowKey(r.op.entity, r.op.id));
    this.outboxRecs = this.outboxRecs.filter((r) => !gone.has(r.op.opId));
    this.indexOutbox();
    this.recompute(keys);
    this.refreshStatus();
    this.notify();
    this.post({ type: 'changed', keys, source: 'local' });
    return true;
  }

  // ---------- sync-facing ----------

  /** Re-reads the outbox and meta (another tab may have written them). Call at the start of a cycle. */
  async reloadFromDb(extraKeys: string[] = [], full = false): Promise<void> {
    return this.enqueue(async () => {
      if (full) {
        await this.loadAll();
      } else {
        const old = this.outboxRecs;
        const fresh = (await this.db.getAllFromIndex('outbox', 'seq')).map(stripOpId);
        const sig = (r: OutboxRecord) => `${r.op.opId}|${r.state}|${r.sentCursor ?? ''}`;
        const oldSigs = new Set(old.map(sig));
        const newSigs = new Set(fresh.map(sig));
        const keys = new Set<string>(extraKeys);
        for (const r of old) if (!newSigs.has(sig(r))) keys.add(rowKey(r.op.entity, r.op.id));
        for (const r of fresh) if (!oldSigs.has(sig(r))) keys.add(rowKey(r.op.entity, r.op.id));
        this.outboxRecs = fresh;
        this.indexOutbox();
        await this.loadMeta();
        for (const k of extraKeys) {
          const [entity, id] = splitKey(k);
          const b = await this.db.get('base', [entity, id]);
          if (b) this.baseRows.set(k, b);
          else this.baseRows.delete(k);
        }
        this.recompute(keys);
      }
      this.refreshStatus();
      this.notify();
    });
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(() => (this.closed ? (undefined as T) : fn()));
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Oldest pending ops first. */
  pendingOps(limit: number): AnyOp[] {
    return this.outboxRecs
      .filter((r) => r.state === 'pending')
      .slice(0, limit)
      .map((r) => r.op);
  }

  /** Marks pushed ops as sent. They stay in the view until a pull at or past `cursor` confirms them. */
  async markSent(opIds: string[], cursor: number): Promise<void> {
    if (opIds.length === 0) return;
    const ids = new Set(opIds);
    const tx = this.db.transaction('outbox', 'readwrite');
    for (const id of ids) {
      const r = await tx.store.get(id);
      if (r && r.state === 'pending')
        void tx.store.put({ ...r, state: 'sent', sentCursor: cursor });
    }
    await tx.done;
    this.outboxRecs = this.outboxRecs.map((r) =>
      ids.has(r.op.opId) && r.state === 'pending' ? { ...r, state: 'sent', sentCursor: cursor } : r,
    );
    this.refreshStatus();
    this.notify();
    this.post({ type: 'changed', keys: [], source: 'pull' });
  }

  /** Drops rejected ops from the outbox and records why. */
  async reject(rejected: { opId: string; reason: string }[]): Promise<void> {
    if (rejected.length === 0) return;
    const tx = this.db.transaction(['outbox', 'meta'], 'readwrite');
    const found: OutboxRecord[] = [];
    const issues = [...(((await tx.objectStore('meta').get('issues')) as SyncIssue[]) ?? [])];
    const at = new Date().toISOString();
    for (const rj of rejected) {
      const r = await tx.objectStore('outbox').get(rj.opId);
      if (!r) continue;
      found.push(r);
      void tx.objectStore('outbox').delete(rj.opId);
      issues.push({ opId: rj.opId, entity: r.op.entity, id: r.op.id, reason: rj.reason, at });
    }
    const trimmed = issues.slice(-MAX_ISSUES);
    void tx.objectStore('meta').put(trimmed, 'issues');
    await tx.done;
    const gone = new Set(found.map((r) => r.op.opId));
    const keys = found.map((r) => rowKey(r.op.entity, r.op.id));
    this.outboxRecs = this.outboxRecs.filter((r) => !gone.has(r.op.opId));
    this.indexOutbox();
    this.issuesV = trimmed;
    this.recompute(keys);
    this.refreshStatus();
    this.notify();
    this.post({ type: 'changed', keys, source: 'pull' });
    this.post({ type: 'meta' });
  }

  /** Records an issue without touching the outbox (e.g. an op that failed local validation). */
  async addIssue(issue: SyncIssue): Promise<void> {
    await this.mutateIssues((list) => [...list, issue].slice(-MAX_ISSUES));
  }

  async dismissIssue(opId: string): Promise<void> {
    await this.mutateIssues((list) => list.filter((i) => i.opId !== opId));
  }

  async dismissAllIssues(): Promise<void> {
    await this.mutateIssues(() => []);
  }

  private async mutateIssues(fn: (l: SyncIssue[]) => SyncIssue[]): Promise<void> {
    const tx = this.db.transaction('meta', 'readwrite');
    const cur = ((await tx.store.get('issues')) as SyncIssue[] | undefined) ?? [];
    const next = fn(cur);
    await tx.store.put(next, 'issues');
    await tx.done;
    this.issuesV = next;
    this.refreshStatus();
    this.notify();
    this.post({ type: 'meta' });
  }

  /**
   * Applies one pulled page in a single transaction. With `replaceBase` the old base is dropped first
   * (server reset / different database) and sent ops go back to pending to be pushed again.
   * Confirmed ops (sent, with sentCursor <= the page's cursor) leave the outbox.
   */
  async applyPull(resp: PullResponse, replaceBase: boolean): Promise<void> {
    const tx = this.db.transaction(['base', 'outbox', 'meta'], 'readwrite');
    if (replaceBase) void tx.objectStore('base').clear();
    const touched: string[] = [];
    let top: string | undefined;
    for (const entity of Object.keys(resp.changes) as EntityName[]) {
      for (const row of resp.changes[entity] as { id: string; updatedAt: string }[]) {
        void tx.objectStore('base').put({ entity, id: row.id, row } as BaseRecord);
        touched.push(rowKey(entity, row.id));
        top = maxHLC(top, row.updatedAt);
      }
    }
    const outStore = tx.objectStore('outbox');
    const stored = await outStore.getAll();
    const confirmed: string[] = [];
    const fresh: OutboxRecord[] = [];
    for (const r of stored.sort((a, b) => a.seq - b.seq)) {
      if (replaceBase && r.state === 'sent') {
        const reset = { opId: r.opId, seq: r.seq, op: r.op, state: 'pending' as const };
        void outStore.put(reset);
        fresh.push(stripOpId(reset));
      } else if (!replaceBase && r.state === 'sent' && (r.sentCursor ?? Infinity) <= resp.cursor) {
        void outStore.delete(r.opId);
        confirmed.push(rowKey(r.op.entity, r.op.id));
      } else fresh.push(stripOpId(r));
    }
    const meta = tx.objectStore('meta');
    void meta.put(resp.cursor, 'cursor');
    void meta.put(resp.instanceId, 'instanceId');
    await tx.done;

    if (replaceBase) this.baseRows.clear();
    for (const entity of Object.keys(resp.changes) as EntityName[]) {
      for (const row of resp.changes[entity] as { id: string }[]) {
        this.baseRows.set(rowKey(entity, row.id), { entity, id: row.id, row } as BaseRecord);
      }
    }
    const everything = replaceBase ? new Set([...this.rows.keys(), ...this.baseRows.keys()]) : null;
    this.outboxRecs = fresh;
    this.indexOutbox();
    this.cursorV = resp.cursor;
    this.instanceIdV = resp.instanceId;
    if (top) this.clock.receive(top);
    this.recompute(everything ?? [...touched, ...confirmed]);
    this.refreshStatus();
    this.notify();
    this.post(
      replaceBase
        ? { type: 'changed', keys: [], full: true, source: 'pull' }
        : { type: 'changed', keys: [...touched, ...confirmed], source: 'pull' },
    );
  }

  async setSettings(settings: ServerSettings): Promise<void> {
    const tx = this.db.transaction('meta', 'readwrite');
    const now = Date.now();
    void tx.store.put(settings, 'settings');
    void tx.store.put(now, 'settingsAt');
    await tx.done;
    this.settingsV = settings;
    this.settingsAtV = now;
    this.refreshStatus();
    this.notify();
    this.post({ type: 'meta' });
  }

  async setLastSynced(iso: string): Promise<void> {
    await this.db.put('meta', iso, 'lastSyncedAt');
    this.lastSyncedV = iso;
    if (this.refreshStatus()) this.notify();
  }

  async setTheme(theme: Theme): Promise<void> {
    await this.db.put('meta', theme, 'theme');
    this.themeV = theme;
    this.notify();
    this.post({ type: 'meta' });
  }

  /** Sets this tab's sync state and tells the other tabs. */
  setSyncState(state: SyncState, broadcast = true): void {
    if (this.stateV === state) {
      if (broadcast) this.post({ type: 'status', state });
      return;
    }
    this.stateV = state;
    if (this.refreshStatus()) this.notify();
    if (broadcast) this.post({ type: 'status', state });
  }

  get syncState(): SyncState {
    return this.stateV;
  }

  // ---------- cross-tab ----------

  private onMessage(msg: ChannelMsg): void {
    if (this.closed || !msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'changed':
        void this.reloadFromDb(msg.keys, msg.full === true).then(() => {
          if (msg.source === 'local') this.onLocalChange?.();
        });
        break;
      case 'meta':
        void this.enqueue(async () => {
          await this.loadMeta();
          this.refreshStatus();
          this.notify();
        });
        break;
      case 'status':
        this.setSyncState(msg.state, false);
        this.onRemoteState?.(msg.state);
        break;
      case 'hello':
        this.onHello?.();
        break;
    }
  }
}

function stripOpId(r: OutboxRecord & { opId?: string }): OutboxRecord {
  const rest = { ...r };
  delete rest.opId;
  return rest;
}

/** What `undo()` needs to reverse one user action. */
export interface UndoGroup {
  opIds: string[];
  inverse: {
    entity: EntityName;
    id: string;
    kind: AnyOp['kind'];
    fields: Record<string, unknown>;
  }[];
}
