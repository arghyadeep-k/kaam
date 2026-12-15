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

export function corsMiddleware(allowed: string[] | '*'): MiddlewareHandler {
  return async (c, next) => {
    if (!c.req.path.startsWith('/api/')) return next();
    const origin = c.req.header('origin');
    const preflight = c.req.method === 'OPTIONS';
    const open = OPEN_PATHS.has(c.req.path);
    const permitted =
      origin !== undefined &&
      origin !== 'null' &&
      (open || allowed === '*' || allowed.includes(origin.toLowerCase().replace(/\/+$/, '')));

    const apply = (h: (k: string, v: string) => void): void => {
      if (!origin) return;
      h('Vary', 'Origin');
      if (!permitted) return;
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
