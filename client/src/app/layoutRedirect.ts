export type Layout = 'phone' | 'desktop';

const DESKTOP_ONLY = new Set(['/tasks']);
const PHONE_ONLY = new Set(['/today', '/lists', '/filter', '/tags']);

function withParams(path: string, params: URLSearchParams): string {
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

/**
 * Returns the URL to redirect to when `pathname` does not fit `layout`, or null when it fits.
 * Search params are carried across; the view is mapped explicitly. Targets always fit the target
 * layout, so repeated resizes cannot loop.
 */
export function layoutRedirect(layout: Layout, pathname: string, search: string): string | null {
  const params = new URLSearchParams(search);

  if (layout === 'phone') {
    if (pathname === '/') return withParams('/today', params);
    if (!DESKTOP_ONLY.has(pathname)) return null;
    const view = params.get('view') ?? 'all';
    params.delete('view');
    params.delete('sel');
    const target = view.startsWith('list:') || view.startsWith('smart:') ? '/lists' : '/today';
    return withParams(target, params);
  }

  if (pathname === '/') return withParams('/tasks', params);
  if (!PHONE_ONLY.has(pathname)) return null;
  if (pathname === '/today') {
    const next = new URLSearchParams({ view: 'today' });
    params.delete('view');
    params.forEach((v, k) => next.append(k, v));
    return withParams('/tasks', next);
  }
  return withParams('/tasks', params);
}
