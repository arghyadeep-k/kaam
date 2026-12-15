/**
 * A browser-side stand-in for `data/account`, used only by the screenshot / accessibility harness
 * (client/harness.html, built with client/vite.harness.config.ts, which swaps this file in for the
 * real module). It is not part of the app bundle.
 *
 * Playwright sets `window.__KAAM_HARNESS__` before the page loads to choose the state:
 *   as: 'signed-out' | 'signed-in' | 'expired' | 'loading'
 *   signups: 'open' | 'closed', setupRequired: boolean, name: server name
 * Servers whose address contains "closed", "other", "down", "mixed" or "plain" behave as a
 * closed-sign-up server, a second open server, an unreachable one, mixed content, and not-Kaam.
 */
import { useSyncExternalStore } from 'react';
import type { AuthUser, ServerInfo, SessionInfo } from '@kaam/shared';
import type { Account, AccountState, ProbeFailure, ServerProbe } from '../../../data/account';

// Everything the real module offers that is not faked here (the data provider needs `markSessionInvalid`,
// `CLIENT_VERSION` and friends). The `?real` suffix keeps the alias from swapping this import too.
// @ts-expect-error the ?real query is resolved by Vite only
export * from '../../../data/account?real';

interface HarnessConfig {
  as: 'signed-out' | 'signed-in' | 'expired' | 'loading';
  signups: 'open' | 'closed';
  setupRequired: boolean;
  name: string;
  unsynced: number;
  delay: number;
}

const config: HarnessConfig = {
  as: 'signed-out',
  signups: 'open',
  setupRequired: false,
  name: 'home.lan',
  unsynced: 0,
  delay: 250,
  ...((globalThis as { __KAAM_HARNESS__?: Partial<HarnessConfig> }).__KAAM_HARNESS__ ?? {}),
};

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly field: 'username' | 'password' | 'name' | 'current' | null = null,
    readonly retryAfter: number | null = null,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const origin = () => location.origin;

const user: AuthUser = {
  id: 'u1',
  username: 'arghya',
  name: 'Arghya',
  admin: false,
  createdAt: '2026-12-01T00:00:00.000Z',
};
const account = (): Account => ({ serverUrl: origin(), user, serverName: config.name });

let state: AccountState =
  config.as === 'loading'
    ? { status: 'loading' }
    : config.as === 'signed-out'
      ? { status: 'signed-out' }
      : { status: 'signed-in', account: account(), sessionValid: config.as !== 'expired' };
const listeners = new Set<() => void>();
const set = (s: AccountState) => {
  state = s;
  listeners.forEach((l) => l());
};

export function defaultServerUrl(): string {
  return origin();
}

export function normalizeServerUrl(input: string): string | null {
  const t = input.trim();
  if (!t) return null;
  try {
    return new URL(/^[a-z]+:\/\//i.test(t) ? t : `https://${t}`).origin;
  } catch {
    return null;
  }
}

export async function probeServer(input: string): Promise<ServerProbe> {
  await sleep(config.delay);
  const url = normalizeServerUrl(input);
  const fail = (reason: ProbeFailure): ServerProbe => ({
    ok: false,
    serverUrl: url,
    reason,
    message: reason,
  });
  if (!url) return fail('invalid-url');
  if (url === origin()) {
    const info: ServerInfo = {
      name: config.name,
      version: '1.0.0',
      signups: config.signups,
      minClientVersion: '0.0.0',
      setupRequired: config.setupRequired,
    };
    return { ok: true, serverUrl: url, info };
  }
  if (url.includes('down')) return fail('unreachable');
  if (url.includes('mixed')) return fail('mixed-content');
  if (url.includes('plain')) return fail('not-kaam');
  return {
    ok: true,
    serverUrl: url,
    info: {
      name: url.includes('closed') ? 'Closed server' : 'Notes server',
      version: '1.0.0',
      signups: url.includes('closed') ? 'closed' : 'open',
      minClientVersion: '0.0.0',
      setupRequired: false,
    },
  };
}

export function recentServers(): string[] {
  return ['https://notes.example.com', 'https://closed.example.org'];
}

export async function signUp(input: { username: string; serverUrl: string }): Promise<Account> {
  await sleep(config.delay);
  if (input.username === 'taken') throw new AuthError('That username is taken.', 409, 'username');
  set({ status: 'signed-in', account: account(), sessionValid: true });
  return account();
}

export async function logIn(input: { password: string; serverUrl: string }): Promise<Account> {
  await sleep(config.delay);
  if (input.password === 'slow') throw new AuthError('slow', 429, null, 30);
  if (input.password === 'wrong') throw new AuthError('Wrong username or password.', 401);
  set({ status: 'signed-in', account: account(), sessionValid: true });
  return account();
}

export async function reLogin(password: string): Promise<void> {
  await logIn({ password, serverUrl: origin() });
}

export async function unsyncedChanges(): Promise<number> {
  return config.unsynced;
}

export async function logOut(): Promise<void> {
  await sleep(config.delay);
  set({ status: 'signed-out' });
}

export async function changePassword(current: string): Promise<void> {
  await sleep(config.delay);
  if (current === 'wrong') throw new AuthError('Current password is wrong.', 403, 'current');
}

export async function updateDisplayName(name: string): Promise<AuthUser> {
  await sleep(config.delay);
  return { ...user, name };
}

export async function listSessions(): Promise<SessionInfo[]> {
  return [
    {
      id: 'a',
      label: 'Chrome on macOS',
      createdAt: '2026-12-01T09:00:00.000Z',
      lastSeen: '2026-12-15T09:30:00.000Z',
      expiresAt: '2027-01-14T09:30:00.000Z',
      remember: true,
      current: true,
    },
    {
      id: 'b',
      label: 'Safari on iPhone',
      createdAt: '2026-12-03T18:00:00.000Z',
      lastSeen: '2026-12-14T21:10:00.000Z',
      expiresAt: '2027-01-13T21:10:00.000Z',
      remember: true,
      current: false,
    },
    {
      id: 'c',
      label: 'Firefox on Linux',
      createdAt: '2026-12-05T12:00:00.000Z',
      lastSeen: '2026-12-09T07:45:00.000Z',
      expiresAt: '2026-12-10T07:45:00.000Z',
      remember: false,
      current: false,
    },
  ];
}

export async function revokeSession(): Promise<void> {
  await sleep(config.delay);
}
export async function revokeOtherSessions(): Promise<void> {
  await sleep(config.delay);
}
export async function deleteAccount(): Promise<void> {
  await sleep(config.delay);
  set({ status: 'signed-out' });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export function useAccount(): AccountState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
}

/** The data provider asks for the account only when it is not given a store. */
export function useAccountIf(enabled: boolean): AccountState {
  const s = useAccount();
  return enabled ? s : { status: 'loading' };
}
