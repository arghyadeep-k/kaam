import type { Context, MiddlewareHandler } from 'hono';
import { COOKIE } from './auth';
import { forwarded } from './proxy';

/**
 * Cross-site protection for the compatibility session cookie (Phase 2 removes the cookie and this
 * file with it).
 *
 * A page on another site must not be able to change data through the visitor's browser by riding
 * the cookie. Browsers send Sec-Fetch-Site (and Origin) with fetches, so an /api request that a
 * browser marks as coming from elsewhere AND that carries the session cookie is refused. Requests
 * that authenticate with an Authorization header are not affected: browsers never attach that
 * header on their own, and CORS decides which other web origins may send it. Clients that send
 * neither header (curl, scripts) are not browsers and pass.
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

export function originGuard(opts: { trustProxy: boolean }): MiddlewareHandler {
  return async (c, next) => {
    if (
      c.req.path.startsWith('/api/') &&
      !c.req.header('authorization') &&
      carriesSessionCookie(c) &&
      isCrossSite(c, opts.trustProxy)
    ) {
      return c.json({ error: 'cross-site request refused' }, 403);
    }
    await next();
  };
}
