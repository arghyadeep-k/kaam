import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';

import { forwarded } from './proxy';

export const COOKIE = 'kaam_session';
export const SESSION_MAX_AGE_S = 30 * 24 * 60 * 60;
const RENEW_AFTER_MS = (SESSION_MAX_AGE_S * 1000) / 2;

/** Constant-time string comparison (hashes first so lengths do not leak). */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

export interface Revocations {
  isRevoked(sid: string): boolean;
  revoke(sid: string, expiresAt: number): void;
}

export class Sessions {
  /** Signing key mixes in the password, so changing KAAM_PASSWORD invalidates every session. */
  private readonly key: string;

  constructor(
    secret: string,
    password: string,
    private readonly now: () => number,
    private readonly revocations: Revocations,
    private readonly trustProxy = false,
  ) {
    this.key = `${secret}:${password}`;
  }

  private sign(issuedAt: number, sid: string): string {
    return createHmac('sha256', this.key).update(`v2.${issuedAt}.${sid}`).digest('base64url');
  }

  issue(sid: string = randomBytes(16).toString('base64url')): string {
    const t = this.now();
    return `v2.${t}.${sid}.${this.sign(t, sid)}`;
  }

  /** Returns the issue time and sid of a valid, unexpired, unrevoked token, else null. */
  verify(token: string | undefined): { issuedAt: number; sid: string } | null {
    if (!token) return null;
    const m = /^v2\.(\d{1,15})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(token);
    if (!m) return null;
    const issuedAt = Number(m[1]);
    const sid = m[2] as string;
    if (!safeEqual(this.sign(issuedAt, sid), m[3] as string)) return null;
    const age = this.now() - issuedAt;
    if (age < 0 || age > SESSION_MAX_AGE_S * 1000) return null;
    if (this.revocations.isRevoked(sid)) return null;
    return { issuedAt, sid };
  }

  /** Set (or refresh, keeping the same session id) the session cookie on the response. */
  setCookie(c: Context, sid?: string): void {
    setCookie(c, COOKIE, this.issue(sid), {
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      maxAge: SESSION_MAX_AGE_S,
      secure: isHttps(c, this.trustProxy),
    });
  }

  /** Revokes the request's session (if any) and clears the cookie. */
  logout(c: Context): void {
    const v = this.verify(getCookie(c, COOKIE));
    if (v) this.revocations.revoke(v.sid, v.issuedAt + SESSION_MAX_AGE_S * 1000);
    deleteCookie(c, COOKIE, { path: '/', secure: isHttps(c, this.trustProxy) });
  }

  /** True when the request carries a valid session; renews it past half its life. */
  check(c: Context): boolean {
    const v = this.verify(getCookie(c, COOKIE));
    if (v === null) return false;
    if (this.now() - v.issuedAt > RENEW_AFTER_MS) this.setCookie(c, v.sid);
    return true;
  }
}

/** X-Forwarded-Proto is only believed behind a trusted reverse proxy (KAAM_TRUST_PROXY=1). */
export function isHttps(c: Context, trustProxy = false): boolean {
  if (new URL(c.req.url).protocol === 'https:') return true;
  if (!trustProxy) return false;
  return forwarded(c, 'x-forwarded-proto') === 'https';
}

/** In-memory sliding-window limiter that counts failed attempts only. */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number,
  ) {}

  private recent(key: string): number[] {
    const t = this.now();
    return (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs);
  }

  /** True when the key has used up its failed attempts. */
  blocked(key: string): boolean {
    return this.recent(key).length >= this.max;
  }

  recordFailure(key: string): void {
    const t = this.now();
    const r = this.recent(key);
    r.push(t);
    this.hits.set(key, r);
    if (this.hits.size > 10_000) {
      for (const [k, v] of this.hits)
        if (v.every((x) => t - x >= this.windowMs)) this.hits.delete(k);
    }
  }

  /** A success clears the key's counter. */
  reset(key: string): void {
    this.hits.delete(key);
  }
}
