import type { Context, MiddlewareHandler } from 'hono';
import { COOKIE } from './auth';
import { originAllowed } from './cors';
import { forwarded } from './proxy';

/**
 * Cross-site protection (Phase 2 removes the compatibility cookie, and with it the cookie rule).
 *
 * 1. A page on another site must not be able to change data through the visitor's browser by
 *    riding the session cookie: a cross-site /api request that carries the cookie and no
 *    Authorization header is refused.
 * 2. Login and sign-up must not be CSRF-able either (the victim's browser would adopt the
 *    attacker's session): a cross-site POST to them is refused unless its Origin is allowed by
 *    KAAM_CORS_ORIGINS.
 *
 * Browsers send Sec-Fetch-Site (and Origin) with fetches. Clients that send neither (curl,
 * scripts) are not browsers and pass. Requests that authenticate with an Authorization header are
 * not affected: browsers never attach that header on their own, and CORS decides who may send it.
 */

/** The host the browser addressed: X-Forwarded-Host behind a trusted proxy, else the request URL. */
function requestHost(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const fwd = forwarded(c, 'x-forwarded-host');
    if (fwd) return fwd.toLowerCase();
  }
  return new URL(c.req.url).host.toLowerCase();
}

export function isCrossSite(c: Context, trustProxy: boolean): boolean {
  const site = c.req.header('sec-fetch-site');
  if (site) return site !== 'same-origin' && site !== 'none';
  const origin = c.req.header('origin');
  if (!origin) return false;
  if (origin === 'null') return true;
  try {
    return new URL(origin).host.toLowerCase() !== requestHost(c, trustProxy);
  } catch {
    return true;
  }
}

function carriesSessionCookie(c: Context): boolean {
  const header = c.req.header('cookie');
  return header !== undefined && header.split(';').some((p) => p.trim().startsWith(`${COOKIE}=`));
}

const SESSION_STARTERS = new Set(['/api/auth/login', '/api/auth/signup']);

export function originGuard(opts: {
  trustProxy: boolean;
  corsOrigins: string[] | '*';
}): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.path.startsWith('/api/')) {
      const crossSite = isCrossSite(c, opts.trustProxy);
      if (
        crossSite &&
        c.req.method === 'POST' &&
        SESSION_STARTERS.has(c.req.path) &&
        !originAllowed(opts.corsOrigins, c.req.header('origin'))
      ) {
        return c.json({ error: 'cross-site request refused' }, 403);
      }
      if (crossSite && !c.req.header('authorization') && carriesSessionCookie(c)) {
        return c.json({ error: 'cross-site request refused' }, 403);
      }
    }
    await next();
  };
}

/**
 * Every /api request that has a body must say it is JSON. A cross-site HTML form can only send
 * text/plain, multipart or urlencoded bodies without a CORS preflight, so this closes the
 * "form that smuggles JSON" trick.
 */
export const requireJson: MiddlewareHandler = async (c, next) => {
  const m = c.req.method;
  if (c.req.path.startsWith('/api/') && m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS') {
    const len = c.req.header('content-length');
    // Never look at raw.body: the node adapter gives every non-GET request a body stream, even
    // a bodiless DELETE or POST that sends no Content-Length (browsers do exactly that).
    const hasBody =
      (len !== undefined && len !== '0') || c.req.header('transfer-encoding') !== undefined;
    if (hasBody && !/^application\/json\s*(;|$)/i.test(c.req.header('content-type') ?? '')) {
      return c.json({ error: 'content type must be application/json' }, 415);
    }
  }
  await next();
};
