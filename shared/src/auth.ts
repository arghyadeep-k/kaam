/** Types and rules for the account API, shared by the server and the client. */

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 32;
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 256;
export const DISPLAY_NAME_MAX = 64;

const USERNAME_RE = /^[a-z0-9][a-z0-9._-]*$/;

/** Usernames are compared case-insensitively and stored lowercased. */
export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Why a (normalised) username is not acceptable, or null. */
export function usernameProblem(username: string): string | null {
  if (username.length < USERNAME_MIN || username.length > USERNAME_MAX) {
    return `Username must be ${USERNAME_MIN} to ${USERNAME_MAX} characters.`;
  }
  if (!USERNAME_RE.test(username)) {
    return 'Username may use letters, digits, dots, underscores and hyphens, and must start with a letter or digit.';
  }
  return null;
}

/** Why a password is not acceptable for this (normalised) username, or null. */
export function passwordProblem(password: string, username: string): string | null {
  if (password.length < PASSWORD_MIN) return `Use ${PASSWORD_MIN} or more characters.`;
  if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
  if (username && password.toLowerCase() === username.toLowerCase()) {
    return 'The password must not be the same as the username.';
  }
  return null;
}

export interface AuthUser {
  id: string;
  username: string;
  /** Display name; may be empty. */
  name: string;
  admin: boolean;
  createdAt: string;
}

export interface ServerInfo {
  name: string;
  version: string;
  signups: 'open' | 'closed';
  minClientVersion: string;
  /** True when the server has no accounts yet and no bootstrap admin is configured. */
  setupRequired: boolean;
}

export interface SignupRequest {
  username: string;
  password: string;
  name?: string;
  remember?: boolean;
  /** Device label shown in the session list. */
  label?: string;
}

export interface LoginRequest {
  username: string;
  password: string;
  remember?: boolean;
  label?: string;
}

/** Response of signup and login. `expiresAt` is epoch milliseconds and slides while in use. */
export interface AuthResult {
  token: string;
  user: AuthUser;
  expiresAt: number;
}

export interface SessionInfo {
  id: string;
  label: string;
  createdAt: string;
  lastSeen: string;
  expiresAt: string;
  remember: boolean;
  current: boolean;
}

export interface MeResponse {
  user: AuthUser;
  /** @deprecated Compatibility with the cookie-era client; Phase 2 removes it. */
  authRequired: true;
  /** @deprecated Compatibility with the cookie-era client; Phase 2 removes it. */
  authenticated: true;
}
