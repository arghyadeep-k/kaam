import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { ulid, type AuthUser, type SessionInfo } from '@kaam/shared';
import type { Context } from 'hono';
import { sha256hex } from './authdb';
import type { Db } from './db';
import { HttpError } from './http';
import type { Hasher } from './passwords';
import { forwarded } from './proxy';
import type { Store } from './store';
import type { UserStores } from './userstores';

/** @deprecated Cookie name of the compatibility session cookie; Phase 2 removes the cookie. */
export const COOKIE = 'kaam_session';
export const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;
export const IDLE_MS = 24 * 60 * 60 * 1000;
/** last_seen (and with it the sliding expiry) is written at most this often. */
export const TOUCH_MS = 60 * 1000;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** Constant-time string comparison (hashes first so lengths do not leak). */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** X-Forwarded-Proto is only believed behind a trusted reverse proxy (KAAM_TRUST_PROXY=1). */
export function isHttps(c: Context, trustProxy = false): boolean {
  if (new URL(c.req.url).protocol === 'https:') return true;
  if (!trustProxy) return false;
  return forwarded(c, 'x-forwarded-proto') === 'https';
}

/** At most this many keys are remembered; the least recently touched are forgotten first. */
export const LIMITER_MAX_KEYS = 10_000;

/**
 * In-memory sliding-window limiter.
 *
 * Callers RESERVE an attempt (recordFailure) before the slow work and give it back (undo) or clear
 * the key (reset) when the attempt succeeds, so parallel requests cannot all slip through the
 * check before the first one is counted.
 *
 * Trade-off for the README: the per-username key means anyone can lock a known username out of
 * logging in for 15 minutes by failing 10 times. That is accepted: the alternative is unlimited
 * password guessing against one account from many addresses.
 * Likewise, correct logins that are IN FLIGHT at the same moment count toward the username window
 * until each finishes (50 parallel correct logins give 10 x 200 and 40 x 429); sequential correct
 * logins never accumulate.
 */
export class RateLimiter {
  /** Insertion order is least-recently-touched first, so eviction is O(1). */
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number,
    private readonly maxKeys = LIMITER_MAX_KEYS,
  ) {}

  private recent(key: string): number[] {
    const t = this.now();
    return (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs);
  }

  get size(): number {
    return this.hits.size;
  }

  /** True when the key has used up its attempts. */
  blocked(key: string): boolean {
    return this.recent(key).length >= this.max;
  }

  /** Count an attempt now. */
  recordFailure(key: string): void {
    const r = this.recent(key);
    r.push(this.now());
    this.hits.delete(key);
    this.hits.set(key, r);
    while (this.hits.size > this.maxKeys) {
      this.hits.delete(this.hits.keys().next().value as string);
    }
  }

  /** Give back the latest counted attempt (it turned out fine). */
  undo(key: string): void {
    const r = this.hits.get(key);
    if (!r) return;
    r.pop();
    if (r.length === 0) this.hits.delete(key);
  }

  /** A success clears the key's counter. */
  reset(key: string): void {
    this.hits.delete(key);
  }
}

export interface UserRow {
  id: string;
  username: string;
  name: string;
  pw_hash: string;
  admin: number;
  disabled: number;
  created_at: number;
  updated_at: number;
}

interface SessionRow {
  id: string;
  token_sha256: string;
  user_id: string;
  created_at: number;
  last_seen: number;
  expires_at: number;
  remember: number;
  label: string;
  revoked: number;
}

export interface AuthContext {
  user: UserRow;
  session: SessionRow;
  /** True when this request moved the session's last_seen and sliding expiry. */
  touched: boolean;
}

export function toAuthUser(u: UserRow): AuthUser {
  return {
    id: u.id,
    username: u.username,
    name: u.name,
    admin: u.admin === 1,
    createdAt: new Date(u.created_at).toISOString(),
  };
}

export interface AccountsOptions {
  db: Db;
  stores: UserStores;
  hasher: Hasher;
  now: () => number;
  /** Seed the sample data into new accounts. */
  seed: boolean;
}

/** Everything about accounts and sessions; the HTTP layer and the CLI both use it. */
export class Accounts {
  readonly db: Db;
  readonly stores: UserStores;
  readonly hasher: Hasher;
  private readonly now: () => number;
  private readonly seed: boolean;

  constructor(o: AccountsOptions) {
    this.db = o.db;
    this.stores = o.stores;
    this.hasher = o.hasher;
    this.now = o.now;
    this.seed = o.seed;
  }

  // ---------- users ----------

  userCount(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
  }

  byUsername(username: string): UserRow | undefined {
    return this.db.prepare('SELECT * FROM users WHERE username = ?').get(username) as
      UserRow | undefined;
  }

  byId(id: string): UserRow | undefined {
    return this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
  }

  listUsers(): (UserRow & { sessions: number })[] {
    return this.db
      .prepare(
        `SELECT u.*, (SELECT COUNT(*) FROM sessions s
            WHERE s.user_id = u.id AND s.revoked = 0 AND s.expires_at > ?) AS sessions
         FROM users u ORDER BY u.created_at, u.username`,
      )
      .all(this.now()) as (UserRow & { sessions: number })[];
  }

  /** The account the deprecated password-only login signs into: the oldest enabled admin. */
  bootstrapAdmin(): UserRow | undefined {
    return this.db
      .prepare('SELECT * FROM users WHERE admin = 1 AND disabled = 0 ORDER BY created_at LIMIT 1')
      .get() as UserRow | undefined;
  }

  /** Creates the account, its database and its feed token. Input is already validated. */
  async createUser(a: {
    username: string;
    password: string;
    name?: string;
    admin?: boolean;
    seed?: boolean;
  }): Promise<UserRow> {
    if (this.byUsername(a.username)) throw new HttpError(409, 'that username is taken');
    const pwHash = await this.hasher.hash(a.password);
    const id = ulid(this.now());
    const store = this.stores.create(id, a.seed ?? this.seed);
    const at = this.now();
    try {
      this.db.transaction(() => {
        this.db
          .prepare(
            `INSERT INTO users (id, username, name, pw_hash, admin, disabled, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
          )
          .run(id, a.username, a.name ?? '', pwHash, a.admin ? 1 : 0, at, at);
        this.setFeedToken(id, store.feedToken);
      })();
    } catch (e) {
      this.stores.remove(id);
      // Lost a race with another sign-up for the same name.
      if (e instanceof Error && /UNIQUE/.test(e.message)) {
        throw new HttpError(409, 'that username is taken');
      }
      throw e;
    }
    return this.byId(id) as UserRow;
  }

  setName(userId: string, name: string): void {
    this.db
      .prepare('UPDATE users SET name = ?, updated_at = ? WHERE id = ?')
      .run(name, this.now(), userId);
  }

  async setPassword(userId: string, password: string): Promise<void> {
    const hash = await this.hasher.hash(password);
    this.db
      .prepare('UPDATE users SET pw_hash = ?, updated_at = ? WHERE id = ?')
      .run(hash, this.now(), userId);
  }

  setDisabled(userId: string, disabled: boolean): void {
    this.db
      .prepare('UPDATE users SET disabled = ?, updated_at = ? WHERE id = ?')
      .run(disabled ? 1 : 0, this.now(), userId);
    if (disabled) this.revokeAll(userId);
  }

  /** Remove the account, its sessions, its feed token and its database file. */
  deleteUser(userId: string): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM feed_tokens WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    })();
    this.stores.remove(userId);
  }

  // ---------- feed tokens ----------

  /** Register the hash of the user's feed token, replacing any earlier ones. */
  setFeedToken(userId: string, token: string): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM feed_tokens WHERE user_id = ?').run(userId);
      this.db
        .prepare('INSERT INTO feed_tokens (token_sha256, user_id) VALUES (?, ?)')
        .run(sha256hex(token), userId);
    })();
  }

  /**
   * Rotate the feed token so that a crash at any point leaves a working state. Order: add the new
   * hash beside the old one (auth DB), then store the new token in the user's database (what
   * Settings shows), then drop the old hash. In between, both old and new links work, and the
   * token Settings shows is always one of them.
   */
  rotateFeedToken(userId: string, store: Store): string {
    const token = randomBytes(24).toString('base64url');
    this.db
      .prepare('INSERT INTO feed_tokens (token_sha256, user_id) VALUES (?, ?)')
      .run(sha256hex(token), userId);
    store.setMeta('feed_token', token);
    this.db
      .prepare('DELETE FROM feed_tokens WHERE user_id = ? AND token_sha256 != ?')
      .run(userId, sha256hex(token));
    return token;
  }

  /** The (enabled) user a feed token belongs to. */
  userByFeedToken(token: string): UserRow | undefined {
    return this.db
      .prepare(
        `SELECT u.* FROM feed_tokens f JOIN users u ON u.id = f.user_id
         WHERE f.token_sha256 = ? AND u.disabled = 0`,
      )
      .get(sha256hex(token)) as UserRow | undefined;
  }

  /**
   * Run `fn` with the user's database, which stays open until it returns. Refuses (401) when the
   * account no longer exists or is disabled, so a request that was in flight while the account was
   * deleted cannot recreate its files.
   */
  withStore<T>(userId: string, fn: (store: Store) => T): T {
    this.checkAccount(userId);
    return this.stores.use(userId, fn);
  }

  /** Borrow the user's store for async work (pair with releaseStore); same checks as withStore. */
  acquireStore(userId: string): Store {
    this.checkAccount(userId);
    return this.stores.acquire(userId);
  }

  releaseStore(userId: string): void {
    this.stores.release(userId);
  }

  private checkAccount(userId: string): void {
    const u = this.byId(userId);
    if (!u) {
      // Deleted behind our back (the CLI): don't keep its database open on an unlinked file.
      this.stores.forget(userId);
      throw new HttpError(401, 'unauthorized');
    }
    if (u.disabled) throw new HttpError(401, 'unauthorized');
  }

  // ---------- login and sessions ----------

  /**
   * Checks the password and, when right, starts a session. A missing user is checked against a
   * dummy hash so unknown and known usernames cost the same. Returns null for either failure.
   * `username === null` is the deprecated password-only login of the cookie-era client.
   */
  async login(
    username: string | null,
    password: string,
    opts: { remember: boolean; label: string },
  ): Promise<{ token: string; user: UserRow; expiresAt: number } | null> {
    const user = username === null ? this.bootstrapAdmin() : this.byUsername(username);
    const ok = await this.hasher.verify(password, user?.pw_hash ?? this.hasher.dummy);
    // A disabled account answers exactly like a wrong password, so a correct password is not
    // confirmed to anyone who cannot see the account list (the CLI shows disabled state).
    if (!user || !ok || user.disabled) return null;
    if (this.hasher.needsRehash(user.pw_hash)) {
      try {
        await this.setPassword(user.id, password);
      } catch (e) {
        // The password is already verified. If the hasher is overloaded (503), sign in now and
        // upgrade the hash at a later login.
        if (!(e instanceof HttpError && e.status === 503)) throw e;
      }
    }
    return { ...this.startSession(user.id, opts.remember, opts.label), user };
  }

  startSession(
    userId: string,
    remember: boolean,
    label: string,
  ): { token: string; expiresAt: number } {
    const token = randomBytes(32).toString('base64url');
    const t = this.now();
    const expiresAt = t + (remember ? REMEMBER_MS : IDLE_MS);
    this.db
      .prepare(
        `INSERT INTO sessions (id, token_sha256, user_id, created_at, last_seen, expires_at, remember, label, revoked)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      )
      .run(
        randomBytes(12).toString('base64url'),
        sha256hex(token),
        userId,
        t,
        t,
        expiresAt,
        remember ? 1 : 0,
        label.slice(0, 120),
      );
    return { token, expiresAt };
  }

  /** The user and session behind a token, or null (unknown, revoked, expired, disabled user). */
  authenticate(token: string | undefined): AuthContext | null {
    if (!token || !TOKEN_RE.test(token)) return null;
    const session = this.db
      .prepare('SELECT * FROM sessions WHERE token_sha256 = ?')
      .get(sha256hex(token)) as SessionRow | undefined;
    if (!session || session.revoked) return null;
    const t = this.now();
    if (session.expires_at <= t) return null;
    const user = this.byId(session.user_id);
    if (!user || user.disabled) return null;
    const touched = t - session.last_seen >= TOUCH_MS;
    if (touched) {
      session.last_seen = t;
      session.expires_at = t + (session.remember ? REMEMBER_MS : IDLE_MS);
      this.db
        .prepare('UPDATE sessions SET last_seen = ?, expires_at = ? WHERE id = ?')
        .run(session.last_seen, session.expires_at, session.id);
    }
    return { user, session, touched };
  }

  revokeSession(userId: string, sessionId: string): boolean {
    return (
      this.db
        .prepare('UPDATE sessions SET revoked = 1 WHERE id = ? AND user_id = ? AND revoked = 0')
        .run(sessionId, userId).changes > 0
    );
  }

  /** Revoke every session of the user, optionally keeping one. */
  revokeAll(userId: string, exceptSessionId?: string): number {
    return this.db
      .prepare('UPDATE sessions SET revoked = 1 WHERE user_id = ? AND revoked = 0 AND id != ?')
      .run(userId, exceptSessionId ?? '').changes;
  }

  listSessions(userId: string, currentId: string): SessionInfo[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM sessions WHERE user_id = ? AND revoked = 0 AND expires_at > ? ORDER BY created_at DESC',
      )
      .all(userId, this.now()) as SessionRow[];
    return rows.map((s) => ({
      id: s.id,
      label: s.label,
      createdAt: new Date(s.created_at).toISOString(),
      lastSeen: new Date(s.last_seen).toISOString(),
      expiresAt: new Date(s.expires_at).toISOString(),
      remember: s.remember === 1,
      current: s.id === currentId,
    }));
  }

  /** Drop sessions that can never be used again. */
  prune(): void {
    this.db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(this.now());
  }
}
