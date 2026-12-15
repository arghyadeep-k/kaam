import type { MiddlewareHandler } from 'hono';

/**
 * CORS for /api. Other web origins (a Kaam client served from elsewhere) may call the API with a
 * bearer token when KAAM_CORS_ORIGINS allows them. Credentials are never allowed, so cookies are
 * never sent cross-origin. /api/health and /api/auth/server-info are open to every origin so a
 * server picker can probe any server.
 */
const OPEN_PATHS = new Set(['/api/health', '/api/auth/server-info']);
const METHODS = 'GET, POST, PATCH, PUT, DELETE, OPTIONS';
const HEADERS = 'Authorization, Content-Type';
const MAX_AGE = '86400';

/** True when KAAM_CORS_ORIGINS lets this web origin call the API. */
export function originAllowed(allowed: string[] | '*', origin: string | undefined): boolean {
  if (origin === undefined || origin === 'null') return false;
  return allowed === '*' || allowed.includes(origin.toLowerCase().replace(/\/+$/, ''));
}

export function corsMiddleware(allowed: string[] | '*'): MiddlewareHandler {
  return async (c, next) => {
    if (!c.req.path.startsWith('/api/')) return next();
    const origin = c.req.header('origin');
    const preflight = c.req.method === 'OPTIONS';
    const open = OPEN_PATHS.has(c.req.path);
    const permitted =
      origin !== undefined && origin !== 'null' && (open || originAllowed(allowed, origin));

    const apply = (h: (k: string, v: string) => void): void => {
      // Responses that depend on the Origin header must say so to caches, even when no Origin
      // was sent or it is not allowed; the CORS-open endpoints answer everyone the same way.
      if (!open) h('Vary', 'Origin');
      if (!origin || !permitted) return;
      h('Access-Control-Allow-Origin', open ? '*' : origin);
      h('Access-Control-Expose-Headers', 'Retry-After');
    };

    if (preflight) {
      // Answered before authentication: a preflight never carries credentials.
      const headers = new Headers();
      apply((k, v) => headers.set(k, v));
      if (permitted) {
        headers.set('Access-Control-Allow-Methods', METHODS);
        headers.set('Access-Control-Allow-Headers', HEADERS);
        headers.set('Access-Control-Max-Age', MAX_AGE);
      }
      return new Response(null, { status: 204, headers });
    }

    await next();
    apply((k, v) => c.res.headers.set(k, v));
  };
}
