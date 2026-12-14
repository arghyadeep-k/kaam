import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';

export const COOKIE = 'kaam_session';
export const SESSION_MAX_AGE_S = 30 * 24 * 60 * 60;
const RENEW_AFTER_MS = (SESSION_MAX_AGE_S * 1000) / 2;

/** Constant-time string comparison (hashes first so lengths do not leak). */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

export class Sessions {
  /** Signing key mixes in the password, so changing KAAM_PASSWORD invalidates every session. */
  private readonly key: string;

  constructor(
    secret: string,
    password: string,
    private readonly now: () => number,
  ) {
    this.key = `${secret}:${password}`;
  }

  private sign(issuedAt: number): string {
    return createHmac('sha256', this.key).update(`v1.${issuedAt}`).digest('base64url');
  }

  issue(): string {
    const t = this.now();
    return `v1.${t}.${this.sign(t)}`;
  }

  /** Returns the issue time of a valid, unexpired token, else null. */
  verify(token: string | undefined): number | null {
    if (!token) return null;
    const m = /^v1\.(\d{1,15})\.([A-Za-z0-9_-]{43})$/.exec(token);
    if (!m) return null;
    const issuedAt = Number(m[1]);
    if (!safeEqual(this.sign(issuedAt), m[2] as string)) return null;
    const age = this.now() - issuedAt;
    if (age < 0 || age > SESSION_MAX_AGE_S * 1000) return null;
    return issuedAt;
  }

  /** Set (or refresh) the session cookie on the response. */
  setCookie(c: Context): void {
    setCookie(c, COOKIE, this.issue(), {
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      maxAge: SESSION_MAX_AGE_S,
      secure: isHttps(c),
    });
  }

  clearCookie(c: Context): void {
    deleteCookie(c, COOKIE, { path: '/', secure: isHttps(c) });
  }

  /** True when the request carries a valid session; renews it past half its life. */
  check(c: Context): boolean {
    const issuedAt = this.verify(getCookie(c, COOKIE));
    if (issuedAt === null) return false;
    if (this.now() - issuedAt > RENEW_AFTER_MS) this.setCookie(c);
    return true;
  }
}

export function isHttps(c: Context): boolean {
  if (new URL(c.req.url).protocol === 'https:') return true;
  return (c.req.header('x-forwarded-proto') ?? '').split(',')[0]?.trim() === 'https';
}

/** In-memory sliding-window limiter. */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number,
  ) {}

  /** Records an attempt; returns false when the key is over the limit. */
  allow(key: string): boolean {
    const t = this.now();
    const recent = (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(t);
    this.hits.set(key, recent);
    if (this.hits.size > 10_000) {
      for (const [k, v] of this.hits)
        if (v.every((x) => t - x >= this.windowMs)) this.hits.delete(k);
    }
    return true;
  }
}
