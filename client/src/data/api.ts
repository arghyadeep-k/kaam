import type { PullResponse, PushResponse, AnyOp } from '@kaam/shared';
import { getActiveCredentials } from './credentials';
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
    /** Seconds from the Retry-After header, when the server sent one. */
    readonly retryAfter: number | null = null,
  ) {
    super(message ?? `HTTP ${status}`);
    this.name = 'HttpStatusError';
  }
}

/** @deprecated Only kept for the old Settings screen; the account API replaces it. */
export interface AuthMe {
  authRequired: boolean;
  authenticated: boolean;
}

export interface Api {
  push(ops: AnyOp[]): Promise<PushResponse>;
  pull(cursor: number): Promise<PullResponse>;
  settings(): Promise<ServerSettings>;
  /** Revokes this session on the server. */
  logout(): Promise<void>;
  /** @deprecated Only kept for the old Settings screen. */
  me(): Promise<AuthMe>;
}

export interface ApiOptions {
  /** Server origin, e.g. "https://kaam.example.com"; '' means the page's own origin. */
  baseUrl: string;
  /** Bearer token, or a function returning the current one (it can change on re-login). */
  token: string | null | (() => string | null);
  fetch?: typeof fetch;
}

const TIMEOUT_MS = 30_000;

/**
 * One request. Throws NetworkError (no answer), UnauthorizedError (401) or HttpStatusError (any
 * other failure, with the server's `error` text). Never sends cookies: credentials are `omit`.
 */
export async function apiRequest<T>(
  opts: ApiOptions,
  path: string,
  init: RequestInit = {},
  timeoutMs = TIMEOUT_MS,
): Promise<T> {
  const token = typeof opts.token === 'function' ? opts.token() : opts.token;
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const fetchFn = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  let res: Response;
  try {
    res = await fetchFn(`${opts.baseUrl}${path}`, {
      ...init,
      headers,
      credentials: 'omit',
      signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : null,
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
    const ra = Number(res.headers.get('retry-after'));
    throw new HttpStatusError(res.status, msg, Number.isFinite(ra) && ra > 0 ? ra : null);
  }
  try {
    return (await res.json()) as T;
  } catch (e) {
    // A body cut off mid-flight is a network problem.
    throw new NetworkError(e);
  }
}

export const jsonBody = (body: unknown, method = 'POST'): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

/** The sync API of one account. Without options it follows the signed-in account. */
export function createApi(over: Partial<ApiOptions> = {}): Api {
  const call = <T>(path: string, init?: RequestInit) =>
    apiRequest<T>(
      {
        baseUrl: over.baseUrl ?? getActiveCredentials()?.baseUrl ?? '',
        token: over.token ?? (() => getActiveCredentials()?.token ?? null),
        ...(over.fetch ? { fetch: over.fetch } : {}),
      },
      path,
      init,
    );
  return {
    push: (ops) => call<PushResponse>('/api/sync', jsonBody({ ops })),
    pull: (cursor) => call<PullResponse>(`/api/sync?cursor=${cursor}`),
    settings: () => call<ServerSettings>('/api/settings'),
    me: async () => {
      await call('/api/auth/me');
      return { authRequired: true, authenticated: true };
    },
    logout: async () => {
      await call('/api/auth/logout', { method: 'POST' });
    },
  };
}
