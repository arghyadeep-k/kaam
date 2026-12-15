/** Where to go after signing in: a same-origin path, never an auth page or another site. */
export function safeNext(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  // Control characters (a tab or newline inside "//" is dropped by the browser and turns a path
  // into another site) and backslashes are refused, raw or percent-encoded.
  // eslint-disable-next-line no-control-regex
  const bad = /[\u0000-\u001f\u007f\\]/;
  if (bad.test(raw) || bad.test(decoded)) return null;
  if (!raw.startsWith('/') || raw.startsWith('//') || decoded.startsWith('//')) return null;
  let url: URL;
  try {
    url = new URL(raw, location.origin);
  } catch {
    return null;
  }
  if (url.origin !== location.origin) return null;
  if (url.pathname === '/login' || url.pathname === '/signup') return null;
  return raw;
}

/** Link to another auth page that keeps the chosen server and the page to return to. */
export function authHref(
  path: '/login' | '/signup' | '/',
  keep: { server?: string | null; next?: string | null },
): string {
  const p = new URLSearchParams();
  if (keep.server) p.set('server', keep.server);
  if (keep.next) p.set('next', keep.next);
  const qs = p.toString();
  return qs ? `${path}?${qs}` : path;
}
