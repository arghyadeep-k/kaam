import type { PullResponse, PushResponse, AnyOp } from '@kaam/shared';
import type { ServerSettings } from './db';

/** The request never got an answer (offline, DNS, connection reset, timeout). */
export class NetworkError extends Error {
  constructor(cause?: unknown) {
    super('network error');
    this.name = 'NetworkError';
    this.cause = cause;
  }
}
export class UnauthorizedError extends Error {
  constructor() {
    super('unauthorized');
    this.name = 'UnauthorizedError';
  }
}
export class HttpStatusError extends Error {
  constructor(
    readonly status: number,
    message?: string,
  ) {
    super(message ?? `HTTP ${status}`);
    this.name = 'HttpStatusError';
  }
}

export interface AuthMe {
  authRequired: boolean;
  authenticated: boolean;
}

export interface Api {
  push(ops: AnyOp[]): Promise<PushResponse>;
  pull(cursor: number): Promise<PullResponse>;
  settings(): Promise<ServerSettings>;
  me(): Promise<AuthMe>;
  login(password: string): Promise<void>;
  logout(): Promise<void>;
}

const TIMEOUT_MS = 30_000;

export function createApi(fetchFn: typeof fetch = (...a) => fetch(...a)): Api {
  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetchFn(path, {
        credentials: 'same-origin',
        ...init,
        signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(TIMEOUT_MS) : null,
      });
    } catch (e) {
      throw new NetworkError(e);
    }
    if (res.status === 401) throw new UnauthorizedError();
    if (!res.ok) {
      let msg: string | undefined;
      try {
        msg = ((await res.json()) as { error?: string }).error;
      } catch {
        /* not JSON */
      }
      throw new HttpStatusError(res.status, msg);
    }
    try {
      return (await res.json()) as T;
    } catch (e) {
      // A body cut off mid-flight is a network problem.
      throw new NetworkError(e);
    }
  }
  const json = (body: unknown): RequestInit => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return {
    push: (ops) => call<PushResponse>('/api/sync', json({ ops })),
    pull: (cursor) => call<PullResponse>(`/api/sync?cursor=${cursor}`),
    settings: () => call<ServerSettings>('/api/settings'),
    me: () => call<AuthMe>('/api/auth/me'),
    login: async (password) => {
      await call('/api/auth/login', json({ password }));
    },
    logout: async () => {
      await call('/api/auth/logout', { method: 'POST' });
    },
  };
}
