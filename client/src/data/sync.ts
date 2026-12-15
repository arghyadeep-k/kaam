import type { AnyOp, SyncState } from '@kaam/shared';
import { HttpStatusError, NetworkError, UnauthorizedError, type Api } from './api';
import { backoffDelay } from './backoff';
import type { DataStore } from './store';

export const PUSH_BATCH = 200;
/** A push body stays around 1 MB (the server accepts 5 MB). */
export const PUSH_MAX_BYTES = 1_000_000;
/** A single op above this is rejected as too large instead of retried. */
export const TOO_LARGE_BYTES = 512 * 1024;
export const POLL_MS = 30_000;
export const DEBOUNCE_MS = 500;
export const SETTINGS_TTL_MS = 5 * 60_000;

export interface SyncEnv {
  isOnline(): boolean;
  isVisible(): boolean;
  /** Run `fn` while holding the cross-tab sync lock. With `wait` false, skip when another tab holds it. */
  withLock(wait: boolean, fn: () => Promise<void>): Promise<boolean>;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
  now(): number;
  rand(): number;
  /** Subscribes to browser triggers; returns the unsubscribe function. */
  listen(trigger: (kind: 'online' | 'offline' | 'focus' | 'visible') => void): () => void;
}

export function browserEnv(lockName = 'kaam-sync'): SyncEnv {
  return {
    isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
    isVisible: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
    async withLock(wait, fn) {
      const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
      if (!locks?.request) {
        await fn();
        return true;
      }
      return locks.request(lockName, { ifAvailable: !wait }, async (lock) => {
        if (!lock) return false;
        await fn();
        return true;
      });
    },
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (id) => globalThis.clearTimeout(id as number),
    now: () => Date.now(),
    rand: () => Math.random(),
    listen(trigger) {
      const on = () => trigger('online');
      const off = () => trigger('offline');
      const focus = () => trigger('focus');
      const vis = () => {
        if (document.visibilityState === 'visible') trigger('visible');
      };
      window.addEventListener('online', on);
      window.addEventListener('offline', off);
      window.addEventListener('focus', focus);
      document.addEventListener('visibilitychange', vis);
      return () => {
        window.removeEventListener('online', on);
        window.removeEventListener('offline', off);
        window.removeEventListener('focus', focus);
        document.removeEventListener('visibilitychange', vis);
      };
    },
  };
}

/** The server answered a pull as a different account than the one this local data belongs to. */
export class AccountMismatchError extends Error {
  constructor() {
    super('Signed in as a different account');
    this.name = 'AccountMismatchError';
  }
}

export interface EngineOptions {
  /** The account this data belongs to; a pull for any other user stops syncing. */
  userId?: string;
  /** Called when the server answers 401: the session ended (the account layer flips sessionValid). */
  onUnauthorized?: () => void;
  /** Signs the same account in again with its password and stores the new token (throws AuthError). */
  reauth?: (password: string, remember?: boolean) => Promise<void>;
  /** Called after a sync cycle succeeded: the session is certainly valid. */
  onAuthorized?: () => void;
}

export class SyncEngine {
  private timer: unknown = null;
  private timerAt = 0;
  private running: Promise<void> | null = null;
  private dirty = false;
  private attempt = 0;
  private unlisten: (() => void) | null = null;
  private started = false;
  /** Set after an account mismatch: no cycle runs until resume(). */
  private halted = false;

  constructor(
    private readonly store: DataStore,
    private readonly api: Api,
    private readonly env: SyncEnv = browserEnv(),
    private readonly opts: EngineOptions = {},
  ) {}

  start(): void {
    if (this.started) return;
    this.started = true;
    this.store.onLocalChange = () => this.kick('mutation');
    this.store.onFatal = () => this.stop();
    this.store.onHello = () => this.store.setSyncState(this.store.syncState, true);
    this.store.onRemoteState = (s) => {
      // Another tab got us signed in again (or out): follow it.
      if (s !== 'signedOut' && this.store.syncState === 'signedOut') this.kick('resume');
    };
    this.unlisten = this.env.listen((kind) => {
      if (kind === 'offline') {
        this.store.setSyncState('offline', true);
        return;
      }
      this.kick(kind);
    });
    this.schedule(0);
  }

  stop(): void {
    this.started = false;
    this.unlisten?.();
    this.unlisten = null;
    this.clearTimer();
    this.store.onLocalChange = null;
    this.store.onHello = null;
    this.store.onFatal = null;
    this.store.onRemoteState = null;
  }

  /** Reacts to a trigger by scheduling a cycle soon. */
  kick(reason: 'mutation' | 'online' | 'focus' | 'visible' | 'resume'): void {
    if (!this.started) return;
    if (this.store.syncState === 'signedOut' && reason !== 'resume') return;
    if (reason === 'mutation') {
      // While backing off from failures, don't hammer the server on every edit.
      if (this.attempt > 0 && this.timer) return;
      this.schedule(DEBOUNCE_MS);
      return;
    }
    if (reason === 'online' || reason === 'resume') this.attempt = 0;
    this.schedule(reason === 'online' || reason === 'resume' ? 0 : 50);
  }

  private clearTimer(): void {
    if (this.timer !== null) this.env.clearTimeout(this.timer);
    this.timer = null;
  }

  /** Arms the single timer, keeping an earlier one. */
  private schedule(ms: number): void {
    if (!this.started) return;
    const at = this.env.now() + ms;
    if (this.timer !== null && this.timerAt <= at) return;
    this.clearTimer();
    this.timerAt = at;
    this.timer = this.env.setTimeout(() => {
      this.timer = null;
      void this.syncNow({ quiet: true, poll: true });
    }, ms);
  }

  /** Runs one cycle now. Resolves when it is done (never rejects). */
  syncNow(opts: { quiet?: boolean; poll?: boolean } = {}): Promise<void> {
    if (this.running) {
      this.dirty = true;
      return this.running;
    }
    this.clearTimer(); // a cycle is starting; it re-arms the timer when it ends
    const p = (async () => {
      try {
        do {
          this.dirty = false;
          await this.runOnce(opts);
        } while (this.dirty && this.store.syncState === 'synced');
      } finally {
        this.running = null;
      }
    })();
    this.running = p;
    return p;
  }

  private async runOnce(opts: { quiet?: boolean; poll?: boolean }): Promise<void> {
    if (this.halted) return;
    if (this.store.syncState === 'signedOut' && opts.poll) return;
    if (opts.poll && !this.env.isVisible()) {
      // Hidden tabs sit out; the visibility trigger catches up.
      this.schedule(POLL_MS);
      return;
    }
    const ran = await this.env.withLock(!opts.poll, async () => {
      await this.cycle(opts.quiet === true);
    });
    if (!ran) {
      // Another tab is syncing; check back later.
      this.schedule(POLL_MS);
    }
  }

  private async cycle(quiet: boolean): Promise<void> {
    const store = this.store;
    await store.reloadFromDb();
    if (!this.env.isOnline()) {
      store.setSyncState('offline');
      this.schedule(POLL_MS);
      return;
    }
    if (!(quiet && store.pendingCount === 0 && store.getStatus().lastSyncedAt)) {
      store.setSyncState('syncing');
    }
    try {
      // Pull first: a restored or replaced server database is detected (cursor ahead of the server, or a
      // different instanceId) BEFORE we push anything onto it. Then push, and pull again to confirm our ops.
      // Still undetectable: a backup restored into the SAME database (same instanceId) after other devices
      // already advanced its seq past our cursor; rows we hold that the backup lacks are then never removed.
      await this.pull();
      // A pull can send ops back to pending (reset) and a local edit can land mid-cycle: go again.
      for (let i = 0; i < 3 && store.pendingOps(1).length > 0; i++) {
        await this.push();
        await this.pull();
      }
      await this.refreshSettings();
      await store.setLastSynced(new Date(this.env.now()).toISOString());
      this.attempt = 0;
      store.setSyncState('synced');
      this.opts.onAuthorized?.();
      this.schedule(POLL_MS);
    } catch (e) {
      await this.fail(e);
    }
  }

  private async fail(e: unknown): Promise<void> {
    let state: SyncState = 'error';
    // The server's own words (e.g. "unknown host; add it to KAAM_ALLOWED_HOSTS"), shown in the issues dialog.
    let message: string | null = null;
    if (e instanceof HttpStatusError && e.message !== `HTTP ${e.status}`) message = e.message;
    if (e instanceof NetworkError) state = 'offline';
    else if (e instanceof AccountMismatchError) {
      this.halted = true;
      this.store.setAccountMismatch(true);
      this.store.setSyncState('error', true, e.message);
      return; // stays stopped until the user signs in as the right account
    } else if (e instanceof UnauthorizedError) {
      // A bearer token the server refuses is a finished session (expired, revoked, user disabled).
      state = 'signedOut';
      this.opts.onUnauthorized?.();
    } else if (!(e instanceof HttpStatusError)) {
      console.error('[kaam] sync failed', e);
    }
    this.store.setSyncState(state, true, message);
    if (state === 'signedOut') return; // stays stopped until sign-in
    this.schedule(backoffDelay(this.attempt++, this.env.rand));
  }

  /** Oldest pending ops that fit in one request: at most PUSH_BATCH ops and about PUSH_MAX_BYTES of JSON. */
  private takeBatch(limit: number): AnyOp[] {
    const enc = new TextEncoder();
    const out: AnyOp[] = [];
    let bytes = 0;
    for (const op of this.store.pendingOps(limit)) {
      const n = enc.encode(JSON.stringify(op)).length + 1;
      if (out.length > 0 && bytes + n > PUSH_MAX_BYTES) break;
      out.push(op);
      bytes += n;
    }
    return out;
  }

  private async push(): Promise<void> {
    const store = this.store;
    let limit = PUSH_BATCH;
    for (;;) {
      const candidates = this.takeBatch(limit);
      if (candidates.length === 0) return;
      // Persist "attempted" before the request: from here on the server may have applied the ops even if
      // we never hear back, so undo must not withdraw them. Ops undone in the meantime are dropped.
      const alive = await store.markAttempted(candidates.map((o) => o.opId));
      const ops = candidates.filter((o) => alive.has(o.opId));
      if (ops.length === 0) return; // an undo in another tab withdrew them; the cycle re-checks
      let res;
      try {
        res = await this.api.push(ops);
      } catch (e) {
        if (e instanceof HttpStatusError && e.status === 413) {
          if (ops.length > 1) {
            limit = Math.max(1, Math.floor(ops.length / 2));
            continue;
          }
          const [only] = ops as [AnyOp];
          // Only a genuinely big op is dropped. A small op that gets 413 points at the network path
          // (e.g. a proxy with a tiny body limit): keep it and retry with backoff.
          if (new TextEncoder().encode(JSON.stringify(only)).length > TOO_LARGE_BYTES) {
            await store.reject([{ opId: only.opId, reason: 'Change too large to sync' }]);
            continue;
          }
          throw e;
        }
        throw e;
      }
      const sent = new Set(ops.map((o) => o.opId));
      const applied = res.applied.filter((id) => sent.has(id));
      const rejected = res.rejected.filter((r) => sent.has(r.opId));
      // Never adopt res.cursor as the pull cursor: it would skip other devices' changes.
      await store.markSent(applied, res.cursor);
      await store.reject(rejected);
      if (applied.length + rejected.length === 0) {
        throw new HttpStatusError(502, 'server accepted none of the pushed operations');
      }
    }
  }

  private async pull(): Promise<void> {
    const store = this.store;
    let cursor = store.cursor;
    let replace = false;
    let restarted = false;
    for (;;) {
      const resp = await this.api.pull(cursor);
      if (this.opts.userId !== undefined && resp.userId !== this.opts.userId) {
        throw new AccountMismatchError();
      }
      const otherDb = store.instanceId !== null && resp.instanceId !== store.instanceId;
      if ((resp.reset || otherDb) && !replace) {
        if (restarted) throw new HttpStatusError(502, 'server keeps asking for a reset');
        // The server is behind us or is a different database: start over, keeping the outbox.
        replace = true;
        restarted = true;
        cursor = 0;
        continue;
      }
      await store.applyPull(resp, replace);
      replace = false;
      cursor = resp.cursor;
      if (!resp.more) return;
    }
  }

  private async refreshSettings(): Promise<void> {
    const s = this.store;
    if (s.getSettings() && this.env.now() - s.settingsAt < SETTINGS_TTL_MS) return;
    try {
      await s.setSettings(await this.api.settings());
    } catch (e) {
      if (e instanceof UnauthorizedError) throw e;
      /* settings are optional */
    }
  }

  /** Signs out. The outbox is kept; the cached calendar-feed token is dropped. */
  async logout(): Promise<void> {
    try {
      await this.api.logout();
    } catch (e) {
      if (e instanceof NetworkError) throw new Error('Cannot reach the server');
      if (!(e instanceof UnauthorizedError)) throw e;
    }
    await this.store.clearFeedToken();
    this.opts.onUnauthorized?.();
    this.store.setSyncState('signedOut');
  }

  /** Signs the account in again with its password and resumes syncing. */
  async login(password: string, remember?: boolean): Promise<void> {
    const reauth = this.opts.reauth;
    if (!reauth) throw new Error('Signing in is not available here');
    try {
      await reauth(password, remember);
    } catch (e) {
      if (e instanceof Error && e.name === 'AuthError') {
        const status = (e as Error & { status: number }).status;
        if (status === 401) throw new Error('Wrong password');
        if (status === 429) throw new Error('Too many attempts. Try again later.');
        if (status === 0) throw new Error('Cannot reach the server');
        throw new Error(e.message);
      }
      throw e;
    }
    await this.resume();
  }

  /** The session is valid again (new token): clear stop conditions and sync now. */
  async resume(): Promise<void> {
    this.halted = false;
    this.store.setAccountMismatch(false);
    this.store.setSyncState('syncing');
    this.attempt = 0;
    await this.syncNow();
  }
}
