/**
 * Account and server-connection API for the client (Phase 2 contract).
 *
 * This file is the agreed interface between the data layer (which implements it) and the auth
 * screens (which only call it). Keep these exported names and shapes stable; add to them only
 * by agreement. Until implemented, every function throws.
 */
import type { AuthUser, ServerInfo, SessionInfo } from '@kaam/shared';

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
  | 'incompatible';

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

const todo = (name: string): never => {
  throw new Error(`account.${name} is not implemented yet`);
};

/** The server that served this app: `location.origin`. */
export function defaultServerUrl(): string {
  return todo('defaultServerUrl');
}

/** Adds https:// when no scheme is given, lowercases the host, drops path/query/hash. Null if unusable. */
export function normalizeServerUrl(input: string): string | null {
  void input;
  return todo('normalizeServerUrl');
}

/** GET <server>/api/auth/server-info with a timeout; never throws. */
export function probeServer(input: string): Promise<ServerProbe> {
  void input;
  return todo('probeServer');
}

/** Servers used before on this device, most recent first (max 5). */
export function recentServers(): string[] {
  return todo('recentServers');
}

/** Creates the account, stores the token, opens this account's local data, and returns it. */
export function signUp(input: SignUpInput): Promise<Account> {
  void input;
  return todo('signUp');
}

/** Logs in, stores the token, opens this account's local data, and returns it. */
export function logIn(input: Credentials): Promise<Account> {
  void input;
  return todo('logIn');
}

/** Number of local changes not yet confirmed by the server (for the logout warning). */
export function unsyncedChanges(): Promise<number> {
  return todo('unsyncedChanges');
}

/**
 * Tries one sync, revokes the session on the server (best effort), then deletes this account's
 * local database and token. With `discardUnsynced: false` it rejects with AuthError status 409
 * if changes are still unsynced after the sync attempt.
 */
export function logOut(opts: { discardUnsynced: boolean }): Promise<void> {
  void opts;
  return todo('logOut');
}

export function changePassword(current: string, next: string): Promise<void> {
  void current;
  void next;
  return todo('changePassword');
}

export function updateDisplayName(name: string): Promise<AuthUser> {
  void name;
  return todo('updateDisplayName');
}

export function listSessions(): Promise<SessionInfo[]> {
  return todo('listSessions');
}

export function revokeSession(id: string): Promise<void> {
  void id;
  return todo('revokeSession');
}

/** Revokes every session of this user except the current one. */
export function revokeOtherSessions(): Promise<void> {
  return todo('revokeOtherSessions');
}

/** Deletes the account on the server (password required), then wipes local data. */
export function deleteAccount(password: string): Promise<void> {
  void password;
  return todo('deleteAccount');
}

/** React hook: the current account state; re-renders on sign-in, sign-out and 401. */
export function useAccount(): AccountState {
  return todo('useAccount');
}
