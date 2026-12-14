import type { Context } from 'hono';
export declare const COOKIE = "kaam_session";
export declare const SESSION_MAX_AGE_S: number;
/** Constant-time string comparison (hashes first so lengths do not leak). */
export declare function safeEqual(a: string, b: string): boolean;
export interface Revocations {
    isRevoked(sid: string): boolean;
    revoke(sid: string, expiresAt: number): void;
}
export declare class Sessions {
    private readonly now;
    private readonly revocations;
    private readonly trustProxy;
    /** Signing key mixes in the password, so changing KAAM_PASSWORD invalidates every session. */
    private readonly key;
    constructor(secret: string, password: string, now: () => number, revocations: Revocations, trustProxy?: boolean);
    private sign;
    issue(sid?: string): string;
    /** Returns the issue time and sid of a valid, unexpired, unrevoked token, else null. */
    verify(token: string | undefined): {
        issuedAt: number;
        sid: string;
    } | null;
    /** Set (or refresh, keeping the same session id) the session cookie on the response. */
    setCookie(c: Context, sid?: string): void;
    /** Revokes the request's session (if any) and clears the cookie. */
    logout(c: Context): void;
    /** True when the request carries a valid session; renews it past half its life. */
    check(c: Context): boolean;
}
/** X-Forwarded-Proto is only believed behind a trusted reverse proxy (KAAM_TRUST_PROXY=1). */
export declare function isHttps(c: Context, trustProxy?: boolean): boolean;
/** In-memory sliding-window limiter that counts failed attempts only. */
export declare class RateLimiter {
    private readonly max;
    private readonly windowMs;
    private readonly now;
    private readonly hits;
    constructor(max: number, windowMs: number, now: () => number);
    private recent;
    /** True when the key has used up its failed attempts. */
    blocked(key: string): boolean;
    recordFailure(key: string): void;
    /** A success clears the key's counter. */
    reset(key: string): void;
}
