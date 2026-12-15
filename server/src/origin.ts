import { isIP } from 'node:net';
import type { Context, MiddlewareHandler } from 'hono';
import { forwarded } from './proxy';

/**
 * Two browser-side protections.
 *
 * 1. Cross-site requests: a page on another site must not be able to change data through the
 *    visitor's browser. Browsers send Sec-Fetch-Site (and Origin) with fetches, so any /api
 *    request that a browser marks as coming from elsewhere is refused. Clients that send neither
 *    header (curl, scripts) are not browsers and pass.
 *
 * 2. DNS rebinding: with no password, a hostile page can point its own hostname at this server's
 *    LAN address and then be "same-origin" with it. The Host header still carries the hostile
 *    name, so in no-auth mode only IP literals, localhost and configured names are accepted.
 *    With a password this check is unnecessary (the rebinding page never has the session
 *    cookie) and is skipped, so reverse proxies on any domain keep working.
 */

/** Hostname part of a Host value ("name:port", "[v6]:port"), lowercased, without a trailing dot. */
export function hostnameOf(host: string): string {
  const h = host.trim().toLowerCase();
  const name = h.startsWith('[') ? h.slice(1, h.indexOf(']')) : h.replace(/:\d*$/, '');
  return name.replace(/\.$/, '');
}

export function hostAllowed(host: string, allowed: ReadonlySet<string>): boolean {
  const name = hostnameOf(host);
  if (!name) return false;
  if (isIP(name)) return true;
  if (name === 'localhost' || name.endsWith('.localhost')) return true;
  return allowed.has(name);
}

/** The host the browser addressed: X-Forwarded-Host behind a trusted proxy, else the request URL. */
function requestHost(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const fwd = forwarded(c, 'x-forwarded-host');
    if (fwd) return fwd.toLowerCase();
  }
  return new URL(c.req.url).host.toLowerCase();
}

function hostsAllowed(c: Context, trustProxy: boolean, allowed: ReadonlySet<string>): boolean {
  if (!hostAllowed(new URL(c.req.url).host, allowed)) return false;
  const fwd = trustProxy ? forwarded(c, 'x-forwarded-host') : undefined;
  return fwd === undefined || hostAllowed(fwd, allowed);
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

export function originGuard(opts: {
  trustProxy: boolean;
  /** Non-null only in no-auth mode: the hostnames accepted besides IPs and localhost. */
  allowedHosts: ReadonlySet<string> | null;
}): MiddlewareHandler {
  return async (c, next) => {
    // No-auth mode: the host the browser used AND the one the proxy claims must both be allowed, so
    // a rebinding page cannot launder its own name through a forged X-Forwarded-Host.
    if (opts.allowedHosts && !hostsAllowed(c, opts.trustProxy, opts.allowedHosts)) {
      return c.json(
        { error: 'unknown host; add it to KAAM_ALLOWED_HOSTS or set KAAM_PASSWORD' },
        421,
      );
    }
    if (c.req.path.startsWith('/api/') && isCrossSite(c, opts.trustProxy)) {
      return c.json({ error: 'cross-site request refused' }, 403);
    }
    await next();
  };
}
