import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import type { Hono } from 'hono';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const NO_CACHE_FILES = new Set(['index.html', 'sw.js', 'registerSW.js', 'manifest.webmanifest']);

/** sha256 CSP sources for every inline <script> (no src) in the page. */
export function inlineScriptHashes(html: string): string[] {
  const out: string[] = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    if (/\bsrc\s*=/i.test(m[1] ?? '')) continue;
    const text = m[2] ?? '';
    if (text.trim() === '') continue;
    out.push(`'sha256-${createHash('sha256').update(text).digest('base64')}'`);
  }
  return out;
}

/**
 * Content-Security-Policy: same-origin only. The one inline script (the theme bootstrap in
 * index.html, which must run before first paint) is allowed by its sha256 hash, computed at
 * startup from the served file. style-src keeps 'unsafe-inline' because the React UI sets
 * style attributes; scripts stay strict.
 */
export function buildCsp(html: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' ${inlineScriptHashes(html).join(' ')}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function securityHeaders(csp?: string): Record<string, string> {
  const h: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
  };
  if (csp) h['Content-Security-Policy'] = csp;
  return h;
}

/** Serve `dir` with an SPA fallback. No-op when the directory does not exist. */
export function mountStatic(app: Hono, dir: string | null): boolean {
  if (!dir || !existsSync(dir) || !statSync(dir).isDirectory()) return false;
  const root = resolve(dir);
  const indexPath = join(root, 'index.html');
  const indexHtml = existsSync(indexPath) ? readFileSync(indexPath) : null;
  const csp = indexHtml ? buildCsp(indexHtml.toString('utf8')) : undefined;

  const html = () =>
    new Response(indexHtml, {
      headers: {
        'Content-Type': MIME['.html'] as string,
        'Cache-Control': 'no-cache',
        ...securityHeaders(csp),
      },
    });

  app.get('*', (c) => {
    let path: string;
    try {
      path = decodeURIComponent(c.req.path);
    } catch {
      return c.json({ error: 'bad request' }, 400);
    }
    if (path === '/api' || path.startsWith('/api/') || path.startsWith('/feeds/')) {
      return c.json({ error: 'not found' }, 404);
    }
    const rel = path.replace(/^\/+/, '');
    if (rel !== '' && rel !== 'index.html') {
      const file = resolve(root, rel);
      if (
        (file === root || file.startsWith(root + sep)) &&
        existsSync(file) &&
        statSync(file).isFile()
      ) {
        const ext = extname(file).toLowerCase();
        const cache = NO_CACHE_FILES.has(rel)
          ? 'no-cache'
          : rel.startsWith('assets/')
            ? 'public, max-age=31536000, immutable'
            : 'public, max-age=3600';
        return new Response(readFileSync(file), {
          headers: {
            'Content-Type': MIME[ext] ?? 'application/octet-stream',
            'Cache-Control': cache,
            ...securityHeaders(),
          },
        });
      }
      // A missing asset or other file must 404, not return the app shell.
      if (rel.startsWith('assets/') || extname(rel) !== '') {
        return c.json({ error: 'not found' }, 404);
      }
    }
    return indexHtml ? html() : c.json({ error: 'not found' }, 404);
  });
  return true;
}
