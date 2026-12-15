/** Where to go after signing in: a same-origin path, never an auth page or another site. */
export function safeNext(raw: string | null | undefined): string | null {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return null;
  const path = raw.split(/[?#]/)[0];
  if (path === '/login' || path === '/signup') return null;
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
