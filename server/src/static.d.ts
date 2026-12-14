import type { Hono } from 'hono';
/** sha256 CSP sources for every inline <script> (no src) in the page. */
export declare function inlineScriptHashes(html: string): string[];
/**
 * Content-Security-Policy: same-origin only. The one inline script (the theme bootstrap in
 * index.html, which must run before first paint) is allowed by its sha256 hash, computed at
 * startup from the served file. style-src keeps 'unsafe-inline' because the React UI sets
 * style attributes; scripts stay strict.
 */
export declare function buildCsp(html: string): string;
export declare function securityHeaders(csp?: string): Record<string, string>;
/** Serve `dir` with an SPA fallback. No-op when the directory does not exist. */
export declare function mountStatic(app: Hono, dir: string | null): boolean;
