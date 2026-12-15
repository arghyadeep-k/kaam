/**
 * Account and server-connection API for the client (Phase 2 contract).
 *
 * This file is the agreed interface between the data layer (which implements it) and the auth
 * screens (which only call it). Keep these exported names and shapes stable; add to them only
 * by agreement. Implementation starts at "Implementation" below.
 */
import { useSyncExternalStore } from 'react';
import type { AuthUser, ServerInfo, SessionInfo } from '@kaam/shared';
import {
  apiRequest,
  HttpStatusError,
  jsonBody,
  NetworkError,
  UnauthorizedError,
  type ApiOptions,
} from './api';
import { setActiveCredentials } from './credentials';
import { openKaamDB } from './db';
import { getEngine, getStore, setEngine, setStore } from './instance';
import { adoptLegacyData, deleteDatabase } from './legacy';
import {
  accountDbName,
  readRegistry,
  REGISTRY_CHANNEL,
  writeRegistry,
  type StoredAccount,
} from './registry';
import type { DataStore } from './store';

/** The signed-in account on this device: one server and one user on it. */
export interface Account {
  /** Normalised origin of the server, e.g. "https://kaam.example.com" (no trailing slash). */
  serverUrl: string;
  user: AuthUser;
  /** The server's display name from server-info, for the status line. */
  serverName: string;
}

export type ProbeFailure =
  /** The text is not a usable http(s) address. */
  | 'invalid-url'
  /** An https page cannot reach an http server (mixed content). */
  | 'mixed-content'
  /** Network error, timeout, or CORS refusal. */
  | 'unreachable'
  /** Something answered, but not a Kaam server. */
  | 'not-kaam'
  /** A Kaam server too new or too old for this client. */
  | 'incompatible'
  /** The server is Kaam, but its KAAM_CORS_ORIGINS does not allow this app's origin. */
  | 'origin-not-allowed';

export type ServerProbe =
  | { ok: true; serverUrl: string; info: ServerInfo }
  | { ok: false; serverUrl: string | null; reason: ProbeFailure; message: string };

/** Field an error belongs to, so forms can show it inline; null = form-level. */
export type AuthField = 'username' | 'password' | 'name' | 'current' | null;

/** Thrown by every call below when the server refuses or cannot be reached. */
export class AuthError extends Error {
  constructor(
    message: string,
    /** HTTP status, or 0 for network failures. */
    readonly status: number,
    readonly field: AuthField = null,
    /** Seconds until a retry makes sense (429/503). */
    readonly retryAfter: number | null = null,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

export interface Credentials {
  serverUrl: string;
  username: string;
  password: string;
  /** "Keep me signed in on this device": 30-day sliding session vs 24h idle. */
  remember: boolean;
}

export interface SignUpInput extends Credentials {
  /** Optional display name. */
  name?: string;
}

export type AccountState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  /** Local data and token exist. `sessionValid` turns false when the server answers 401. */
  | { status: 'signed-in'; account: Account; sessionValid: boolean };

// ---------------------------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------------------------

/** This client's version; a server's `minClientVersion` above it means "update the app". */
export const CLIENT_VERSION = '0.1.0';
/** The oldest server this client talks to. */
export const MIN_SERVER_VERSION = '0.1.0';

const PROBE_TIMEOUT_MS = 6000;
const RECENT_KEY = 'kaam.recentServers';
const RECENT_MAX = 5;

/** The server that served this app: `location.origin`. */
export function defaultServerUrl(): string {
  return location.origin;
}

/** Adds https:// when no scheme is given, lowercases the host, drops path/query/hash. Null if unusable. */
/** Letters, digits, hyphens, dots (punycode included), IPv4, or a bracketed IPv6 address. */
const HOST_RE =
  /^(\[[0-9a-f:.]+\]|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*)$/i;

export function normalizeServerUrl(input: string): string | null {
  let text = input.trim();
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!HOST_RE.test(url.hostname)) return null;
  return `${url.protocol}//${url.host}`;
}

function parseVersion(v: string): number[] | null {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** <0, 0, >0; unparseable versions compare equal (never block on something we cannot read). */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] as number) - (pb[i] as number);
    if (d !== 0) return d;
  }
  return 0;
}

function isLoopback(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]'
  );
}

function isServerInfo(v: unknown): v is ServerInfo {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.name === 'string' &&
    typeof o.version === 'string' &&
    (o.signups === 'open' || o.signups === 'closed') &&
    typeof o.minClientVersion === 'string'
  );
}

/** GET <server>/api/auth/server-info with a timeout; never throws. */
export async function probeServer(input: string): Promise<ServerProbe> {
  const serverUrl = normalizeServerUrl(input);
  if (!serverUrl) {
    return {
      ok: false,
      serverUrl: null,
      reason: 'invalid-url',
      message: 'Enter a server address like kaam.example.com.',
    };
  }
  const url = new URL(serverUrl);
  if (location.protocol === 'https:' && url.protocol === 'http:' && !isLoopback(url.hostname)) {
    return {
      ok: false,
      serverUrl,
      reason: 'mixed-content',
      message:
        'This page is served over https, so the browser blocks http servers. Use an https address, or open Kaam from that server directly.',
    };
  }
  const fail = (reason: ProbeFailure, message: string): ServerProbe => ({
    ok: false,
    serverUrl,
    reason,
    message,
  });
  let res: Response;
  try {
    res = await fetch(`${serverUrl}/api/auth/server-info`, {
      credentials: 'omit',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
  } catch {
    return fail(
      'unreachable',
      `Could not reach ${url.host}. Check the address and your connection; the server must also allow this app's origin (KAAM_CORS_ORIGINS).`,
    );
  }
  let body: unknown;
  try {
    if (!res.ok) throw new Error('not ok');
    body = await res.json();
  } catch {
    return fail('not-kaam', `${url.host} answered, but it does not look like a Kaam server.`);
  }
  if (!isServerInfo(body)) {
    return fail('not-kaam', `${url.host} answered, but it does not look like a Kaam server.`);
  }
  const info: ServerInfo = { ...body, setupRequired: body.setupRequired === true };
  if (compareVersions(info.minClientVersion, CLIENT_VERSION) > 0) {
    return fail(
      'incompatible',
      `${info.name} needs a newer Kaam app (version ${info.minClientVersion} or later).`,
    );
  }
  if (compareVersions(info.version, MIN_SERVER_VERSION) < 0) {
    return fail(
      'incompatible',
      `${info.name} runs an older Kaam (${info.version}) than this app supports.`,
    );
  }
  if (serverUrl !== normalizeServerUrl(defaultServerUrl())) {
    // server-info is CORS-open for pickers, so it proves nothing about sign-in. A CORS-restricted
    // endpoint answers 401 (no token) when this app's origin is allowed; a network error when not.
    try {
      await fetch(`${serverUrl}/api/auth/me`, {
        credentials: 'omit',
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
    } catch {
      return fail(
        'origin-not-allowed',
        `${info.name} doesn't allow sign-ins from ${location.origin}. Its admin can add it to KAAM_CORS_ORIGINS.`,
      );
    }
  }
  return { ok: true, serverUrl, info };
}

/** Servers used before on this device, most recent first (max 5). */
export function recentServers(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

function rememberServer(serverUrl: string): void {
  try {
    const next = [serverUrl, ...recentServers().filter((s) => s !== serverUrl)].slice(
      0,
      RECENT_MAX,
    );
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable */
  }
}

// ---------- device label ----------

/** A short label for the session list, e.g. "Chrome on macOS". */
export function deviceLabel(): string {
  try {
    const nav = navigator as Navigator & {
      userAgentData?: { brands?: { brand: string }[]; platform?: string };
    };
    const ua = nav.userAgent ?? '';
    const brand = nav.userAgentData?.brands
      ?.map((b) => b.brand)
      .find((b) => /chrome|edge|opera|brave|firefox|safari/i.test(b) && !/chromium/i.test(b));
    const browser =
      brand ??
      (/edg\//i.test(ua)
        ? 'Edge'
        : /firefox\//i.test(ua)
          ? 'Firefox'
          : /chrome\//i.test(ua)
            ? 'Chrome'
            : /safari\//i.test(ua)
              ? 'Safari'
              : 'Browser');
    const os =
      nav.userAgentData?.platform ||
      (/android/i.test(ua)
        ? 'Android'
        : /iphone|ipad/i.test(ua)
          ? 'iOS'
          : /mac os x/i.test(ua)
            ? 'macOS'
            : /windows/i.test(ua)
              ? 'Windows'
              : /linux/i.test(ua)
                ? 'Linux'
                : '');
    return (os ? `${browser} on ${os}` : browser).slice(0, 60);
  } catch {
    return 'Browser';
  }
}

// ---------- state ----------

type Listener = () => void;
const listeners = new Set<Listener>();
let stored: StoredAccount | null = null;
let sessionValid = true;
let loaded = false;
let loading: Promise<void> | null = null;
let snapshot: AccountState = { status: 'loading' };
let channel: BroadcastChannel | null = null;
let sameAccount: Account | null = null;

function accountOf(s: StoredAccount): Account {
  // Keep object identity while nothing changed, so React consumers do not re-render needlessly.
  if (
    sameAccount &&
    sameAccount.serverUrl === s.serverUrl &&
    sameAccount.user === s.user &&
    sameAccount.serverName === s.serverName
  ) {
    return sameAccount;
  }
  sameAccount = { serverUrl: s.serverUrl, user: s.user, serverName: s.serverName };
  return sameAccount;
}

function rebuild(): void {
  if (!loaded) snapshot = { status: 'loading' };
  else if (!stored) snapshot = { status: 'signed-out' };
  else if (
    snapshot.status === 'signed-in' &&
    snapshot.sessionValid === sessionValid &&
    snapshot.account === accountOf(stored)
  ) {
    return;
  } else snapshot = { status: 'signed-in', account: accountOf(stored), sessionValid };
  for (const l of [...listeners]) l();
}

function applyStored(next: StoredAccount | null, valid: boolean): void {
  stored = next;
  sessionValid = next ? valid : true;
  loaded = true;
  setActiveCredentials(next ? { baseUrl: next.serverUrl, token: next.token } : null);
  rebuild();
}

function announce(): void {
  try {
    channel?.postMessage({ type: 'changed' });
  } catch {
    /* channel closed */
  }
}

async function reloadFromRegistry(): Promise<void> {
  let next: StoredAccount | null = null;
  try {
    next = await readRegistry();
  } catch {
    next = null;
  }
  const changedSession =
    !stored || !next || stored.token !== next.token || stored.dbName !== next.dbName;
  // Only a 401 ends a session: the stored expiresAt is the login-time value and the server slides it.
  const valid = next ? (changedSession ? true : sessionValid) : true;
  applyStored(next, valid);
}

function startChannel(): void {
  if (channel || typeof BroadcastChannel === 'undefined') return;
  try {
    channel = new BroadcastChannel(REGISTRY_CHANNEL);
    channel.onmessage = () => void reloadFromRegistry();
  } catch {
    channel = null;
  }
}

function ensureLoaded(): void {
  if (loaded || loading) return;
  startChannel();
  loading = reloadFromRegistry().finally(() => {
    loading = null;
  });
}

/** Resolves once the registry has been read (for code outside React). */
export async function accountReady(): Promise<AccountState> {
  ensureLoaded();
  await loading;
  return snapshot;
}

/** Flips `sessionValid` to false: the server said 401. Local data and the outbox are kept. */
export function markSessionInvalid(): void {
  if (!stored || !sessionValid) return;
  sessionValid = false;
  rebuild();
}

export function markSessionValid(): void {
  if (!stored || sessionValid) return;
  sessionValid = true;
  rebuild();
}

/** The stored entry (token included) for the data layer. Null when signed out or still loading. */
export function currentStoredAccount(): StoredAccount | null {
  return stored;
}

/** Test hook: forget everything held in memory (the registry database is left alone). */
export function resetAccountStateForTests(): void {
  channel?.close();
  channel = null;
  stored = null;
  sessionValid = true;
  loaded = false;
  loading = null;
  snapshot = { status: 'loading' };
  sameAccount = null;
  setActiveCredentials(null);
  for (const l of [...listeners]) l();
}

const subscribe = (l: Listener): (() => void) => {
  listeners.add(l);
  ensureLoaded();
  return () => {
    listeners.delete(l);
  };
};
const getSnapshot = (): AccountState => snapshot;
const noopSubscribe = (): (() => void) => () => undefined;

/** React hook: the current account state; re-renders on sign-in, sign-out and 401. */
export function useAccount(): AccountState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Like `useAccount`, but inert (no registry access) when `enabled` is false. */
export function useAccountIf(enabled: boolean): AccountState {
  return useSyncExternalStore(enabled ? subscribe : noopSubscribe, getSnapshot, getSnapshot);
}

// ---------- errors ----------

function fieldFor(status: number, message: string, ctx: Ctx): AuthField {
  if (ctx === 'login') return null;
  if (status === 409) return 'username';
  if (ctx === 'changePassword') {
    if (status === 403) return 'current';
    if (status === 422) return 'password';
  }
  if (ctx === 'deleteAccount' && status === 403) return 'password';
  if (status === 422 || status === 400) {
    if (/^name\b/i.test(message)) return 'name';
    if (/username/i.test(message)) return 'username';
    if (/password|characters/i.test(message)) return 'password';
  }
  return null;
}

type Ctx = 'login' | 'signup' | 'changePassword' | 'deleteAccount' | 'name' | 'other';

function toAuthError(e: unknown, ctx: Ctx, authed: boolean): AuthError {
  if (e instanceof AuthError) return e;
  if (e instanceof NetworkError) {
    return new AuthError('Cannot reach the server. Check your connection and try again.', 0);
  }
  if (e instanceof UnauthorizedError) {
    if (authed) {
      markSessionInvalid();
      return new AuthError('Your session has ended. Log in again.', 401);
    }
    return new AuthError('Wrong username or password.', 401, null);
  }
  if (e instanceof HttpStatusError) {
    const retryAfter = e.status === 429 || e.status === 503 ? e.retryAfter : null;
    const generic =
      e.status === 429
        ? 'Too many attempts. Try again later.'
        : e.status === 503
          ? 'The server is busy. Try again in a moment.'
          : e.message;
    return new AuthError(
      e.status === 429 || e.status === 503 ? generic : e.message,
      e.status,
      fieldFor(e.status, e.message, ctx),
      retryAfter,
    );
  }
  return new AuthError(e instanceof Error ? e.message : 'Something went wrong.', 0);
}

// ---------- sign in ----------

let lockTail: Promise<unknown> = Promise.resolve();

/** One sign-in at a time across tabs (Web Lock), and across calls in this tab. */
function withAccountsLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = (): Promise<T> =>
    typeof navigator !== 'undefined' && navigator.locks?.request
      ? navigator.locks.request('kaam-accounts', fn)
      : fn();
  const p = lockTail.then(run, run);
  lockTail = p.catch(() => undefined);
  return p;
}

interface Session {
  token: string;
  user: AuthUser;
  expiresAt: number;
}

async function serverNameOf(serverUrl: string): Promise<string> {
  try {
    const res = await fetch(`${serverUrl}/api/auth/server-info`, {
      credentials: 'omit',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    const body: unknown = await res.json();
    if (isServerInfo(body)) return body.name;
  } catch {
    /* fall back to the host name */
  }
  return new URL(serverUrl).host;
}

function requireUrl(input: string): string {
  const url = normalizeServerUrl(input);
  if (!url) throw new AuthError('Enter a valid server address.', 400);
  return url;
}

/** Refuses to sign in while another account is stored (except the same user on the same server). */
function checkNotSignedInElsewhere(serverUrl: string, username: string | null): void {
  if (!stored) return;
  const sameServer = stored.serverUrl === serverUrl;
  const sameUser = username !== null && stored.user.username === username.trim().toLowerCase();
  if (sameServer && sameUser) return;
  throw new AuthError(
    `Log out of ${stored.user.username} (${stored.serverName}) first, then log in with another account.`,
    409,
    null,
  );
}

async function finishSignIn(serverUrl: string, s: Session, adopt: boolean): Promise<Account> {
  if (stored && (stored.serverUrl !== serverUrl || stored.user.id !== s.user.id)) {
    // The username matched but it is not the account whose data we hold (deleted and recreated).
    void revokeToken(serverUrl, s.token);
    throw new AuthError(
      `Log out of ${stored.user.username} (${stored.serverName}) first, then log in with another account.`,
      409,
      null,
    );
  }
  if (adopt && s.user.admin && serverUrl === normalizeServerUrl(defaultServerUrl())) {
    await adoptLegacyData({ baseUrl: serverUrl, token: s.token });
  }
  const entry: StoredAccount = {
    v: 1,
    serverUrl,
    serverName: stored?.serverUrl === serverUrl ? stored.serverName : await serverNameOf(serverUrl),
    user: s.user,
    token: s.token,
    expiresAt: s.expiresAt,
    dbName: accountDbName(serverUrl, s.user.id),
  };
  await writeRegistry(entry);
  applyStored(entry, true);
  announce();
  rememberServer(serverUrl);
  return accountOf(entry);
}

async function revokeToken(serverUrl: string, token: string): Promise<boolean> {
  try {
    await apiRequest({ baseUrl: serverUrl, token }, '/api/auth/logout', { method: 'POST' }, 5000);
    return true;
  } catch (e) {
    return e instanceof UnauthorizedError; // already revoked counts
  }
}

async function authenticate(
  path: '/api/auth/login' | '/api/auth/signup',
  serverUrl: string,
  body: Record<string, unknown>,
  ctx: 'login' | 'signup',
): Promise<Session> {
  try {
    return await apiRequest<Session>(
      { baseUrl: serverUrl, token: null },
      path,
      jsonBody({ ...body, label: deviceLabel() }),
    );
  } catch (e) {
    throw toAuthError(e, ctx, false);
  }
}

/** Creates the account, stores the token, opens this account's local data, and returns it. */
export function signUp(input: SignUpInput): Promise<Account> {
  return withAccountsLock(() => signUpLocked(input));
}

async function signUpLocked(input: SignUpInput): Promise<Account> {
  await accountReady();
  await reloadFromRegistry(); // another tab may have signed in since we last looked
  const serverUrl = requireUrl(input.serverUrl);
  if (stored) checkNotSignedInElsewhere(serverUrl, null);
  const body: Record<string, unknown> = {
    username: input.username,
    password: input.password,
    remember: input.remember,
  };
  if (input.name !== undefined && input.name.trim() !== '') body.name = input.name.trim();
  const s = await authenticate('/api/auth/signup', serverUrl, body, 'signup');
  return finishSignIn(serverUrl, s, false);
}

/** Logs in, stores the token, opens this account's local data, and returns it. */
export function logIn(input: Credentials): Promise<Account> {
  return withAccountsLock(() => logInLocked(input));
}

async function logInLocked(input: Credentials): Promise<Account> {
  await accountReady();
  await reloadFromRegistry();
  const serverUrl = requireUrl(input.serverUrl);
  checkNotSignedInElsewhere(serverUrl, input.username);
  const s = await authenticate(
    '/api/auth/login',
    serverUrl,
    { username: input.username, password: input.password, remember: input.remember },
    'login',
  );
  return finishSignIn(serverUrl, s, true);
}

/** Signs the stored account in again with its password (the "Signed out" card's path). */
export async function reLogin(password: string, remember = true): Promise<void> {
  await accountReady();
  if (!stored) throw new AuthError('You are not signed in.', 401);
  await logIn({
    serverUrl: stored.serverUrl,
    username: stored.user.username,
    password,
    remember,
  });
}

// ---------- authenticated calls ----------

function api(): ApiOptions {
  return { baseUrl: stored?.serverUrl ?? '', token: () => stored?.token ?? null };
}

async function authed<T>(ctx: Ctx, path: string, init?: RequestInit): Promise<T> {
  if (!stored) throw new AuthError('You are not signed in.', 401);
  try {
    const out = await apiRequest<T>(api(), path, init);
    markSessionValid();
    return out;
  } catch (e) {
    throw toAuthError(e, ctx, true);
  }
}

async function openOutboxCount(dbName: string): Promise<number> {
  try {
    const db = await openKaamDB(dbName);
    try {
      return await db.count('outbox');
    } finally {
      db.close();
    }
  } catch {
    return 0;
  }
}

/** Number of local changes not yet confirmed by the server (for the logout warning). */
export async function unsyncedChanges(): Promise<number> {
  await accountReady();
  if (!stored) return 0;
  const s = maybeStore();
  if (s) return s.pendingCount;
  return openOutboxCount(stored.dbName);
}

function maybeStore(): DataStore | null {
  try {
    return getStore();
  } catch {
    return null;
  }
}

/** Closes this tab's data (engine and store) and deletes the database. */
async function wipeLocal(dbName: string): Promise<void> {
  getEngine()?.stop();
  maybeStore()?.close();
  setStore(null);
  setEngine(null);
  await deleteDatabase(dbName);
}

async function clearAccount(): Promise<void> {
  const dbName = stored?.dbName;
  await writeRegistry(null);
  applyStored(null, true);
  announce();
  if (dbName) await wipeLocal(dbName);
}

/**
 * Tries one sync, revokes the session on the server (best effort), then deletes this account's
 * local database and token. With `discardUnsynced: false` it rejects with AuthError status 409
 * if changes are still unsynced after the sync attempt.
 */
export async function logOut(opts: { discardUnsynced: boolean }): Promise<{ revoked: boolean }> {
  await accountReady();
  const acct = stored;
  if (!acct) return { revoked: true };
  const engine = getEngine();
  if (engine && sessionValid) await engine.syncNow();
  const left = await unsyncedChanges();
  if (left > 0 && !opts.discardUnsynced) {
    throw new AuthError(
      `${left} ${left === 1 ? 'change has' : 'changes have'} not synced yet. Logging out would lose ${left === 1 ? 'it' : 'them'}.`,
      409,
      null,
    );
  }
  const revoked = sessionValid ? await revokeToken(acct.serverUrl, acct.token) : false;
  await clearAccount();
  return { revoked };
}

export async function changePassword(current: string, next: string): Promise<void> {
  await authed('changePassword', '/api/auth/password', jsonBody({ current, next }));
}

export async function updateDisplayName(name: string): Promise<AuthUser> {
  const res = await authed<{ user: AuthUser }>('name', '/api/auth/me', jsonBody({ name }, 'PATCH'));
  if (stored) {
    const entry: StoredAccount = { ...stored, user: res.user };
    await writeRegistry(entry);
    applyStored(entry, sessionValid);
    announce();
  }
  return res.user;
}

export async function listSessions(): Promise<SessionInfo[]> {
  const res = await authed<{ sessions: SessionInfo[] }>('other', '/api/auth/sessions');
  return res.sessions;
}

export async function revokeSession(id: string): Promise<void> {
  await authed('other', `/api/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/** Revokes every session of this user except the current one. */
export async function revokeOtherSessions(): Promise<void> {
  for (const s of await listSessions()) {
    if (!s.current) await revokeSession(s.id);
  }
}

/** Deletes the account on the server (password required), then wipes local data. */
export async function deleteAccount(password: string): Promise<void> {
  await authed('deleteAccount', '/api/auth/me', jsonBody({ password }, 'DELETE'));
  await clearAccount();
}
