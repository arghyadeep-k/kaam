/**
 * A controllable stand-in for `data/account` in component tests:
 *
 *   vi.mock('../../data/account', async () => (await import('../../test-stubs/fakeAccount')).fakeAccountModule());
 *
 * The real `AuthError` class is kept; every function is a `vi.fn` with a sensible default, and
 * `useAccount` follows `fake.setState`.
 */
import { useSyncExternalStore } from 'react';
import { vi } from 'vitest';
import type { AuthUser, ServerInfo, SessionInfo } from '@kaam/shared';
import type { Account, AccountState, ServerProbe } from '../data/account';

export const FAKE_USER: AuthUser = {
  id: 'u1',
  username: 'arghya',
  name: 'Arghya',
  admin: false,
  createdAt: '2026-12-01T00:00:00.000Z',
};
export const FAKE_ACCOUNT: Account = {
  serverUrl: 'http://localhost:8787',
  user: FAKE_USER,
  serverName: 'Home server',
};
export const FAKE_INFO: ServerInfo = {
  name: 'Home server',
  version: '1.0.0',
  signups: 'open',
  minClientVersion: '0.0.0',
  setupRequired: false,
};

let state: AccountState = { status: 'signed-in', account: FAKE_ACCOUNT, sessionValid: true };
const listeners = new Set<() => void>();

export const fake = {
  setState(next: AccountState) {
    state = next;
    listeners.forEach((l) => l());
  },
  signedIn(account: Partial<Account> = {}, sessionValid = true) {
    fake.setState({ status: 'signed-in', account: { ...FAKE_ACCOUNT, ...account }, sessionValid });
  },
  signedOut() {
    fake.setState({ status: 'signed-out' });
  },
  loading() {
    fake.setState({ status: 'loading' });
  },
  probeOk(info: Partial<ServerInfo> = {}, serverUrl = 'http://localhost:8787'): ServerProbe {
    return { ok: true, serverUrl, info: { ...FAKE_INFO, ...info } };
  },
  fns: {
    defaultServerUrl: vi.fn(() => 'http://localhost:8787'),
    normalizeServerUrl: vi.fn((input: string): string | null => {
      const t = input.trim();
      if (!t) return null;
      try {
        const u = new URL(/^[a-z]+:\/\//i.test(t) ? t : `https://${t}`);
        return u.origin;
      } catch {
        return null;
      }
    }),
    probeServer: vi.fn(async (input: string): Promise<ServerProbe> =>
      fake.probeOk({}, input.replace(/\/+$/, '')),
    ),
    recentServers: vi.fn((): string[] => []),
    signUp: vi.fn(async (): Promise<Account> => FAKE_ACCOUNT),
    logIn: vi.fn(async (): Promise<Account> => FAKE_ACCOUNT),
    reLogin: vi.fn(async (password: string) => void password),
    unsyncedChanges: vi.fn(async () => 0),
    logOut: vi.fn(async (): Promise<{ revoked: boolean } | void> => ({ revoked: true })),
    changePassword: vi.fn(async () => undefined),
    updateDisplayName: vi.fn(async (name: string): Promise<AuthUser> => ({ ...FAKE_USER, name })),
    listSessions: vi.fn(async (): Promise<SessionInfo[]> => []),
    revokeSession: vi.fn(async () => undefined),
    revokeOtherSessions: vi.fn(async () => undefined),
    deleteAccount: vi.fn(async () => undefined),
  },
  /** Back to the defaults: signed in, every function at its default behaviour. */
  reset() {
    state = { status: 'signed-in', account: FAKE_ACCOUNT, sessionValid: true };
    for (const f of Object.values(fake.fns)) f.mockClear();
    fake.fns.defaultServerUrl.mockImplementation(() => 'http://localhost:8787');
    fake.fns.probeServer.mockImplementation(async (input: string) =>
      fake.probeOk({}, input.replace(/\/+$/, '')),
    );
    fake.fns.recentServers.mockImplementation(() => []);
    fake.fns.signUp.mockImplementation(async () => FAKE_ACCOUNT);
    fake.fns.logIn.mockImplementation(async () => FAKE_ACCOUNT);
    fake.fns.reLogin.mockImplementation(async () => undefined);
    fake.fns.unsyncedChanges.mockImplementation(async () => 0);
    fake.fns.logOut.mockImplementation(async () => ({ revoked: true }));
    fake.fns.changePassword.mockImplementation(async () => undefined);
    fake.fns.updateDisplayName.mockImplementation(async (name: string) => ({
      ...FAKE_USER,
      name,
    }));
    fake.fns.listSessions.mockImplementation(async () => []);
    fake.fns.revokeSession.mockImplementation(async () => undefined);
    fake.fns.revokeOtherSessions.mockImplementation(async () => undefined);
    fake.fns.deleteAccount.mockImplementation(async () => undefined);
  },
};

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export async function fakeAccountModule() {
  const actual = await vi.importActual<typeof import('../data/account')>('../data/account');
  return {
    ...actual,
    ...fake.fns,
    useAccount: () =>
      useSyncExternalStore(
        subscribe,
        () => state,
        () => state,
      ),
  };
}
