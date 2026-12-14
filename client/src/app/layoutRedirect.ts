export type Layout = 'phone' | 'desktop';

const DESKTOP_ONLY = new Set(['/tasks']);
const PHONE_ONLY = new Set(['/today', '/lists', '/filter', '/tags']);

function withParams(path: string, params: URLSearchParams): string {
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

/**
 * The phone ignores these. They carry what the phone has no screen for (the selected task, and
 * which of All / Today / Upcoming the desktop list showed) so growing the window again restores it.
 */
export const CARRIED_VIEW = 'dview';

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
    const isList = view.startsWith('list:') || view.startsWith('smart:');
    // A list view keeps `view` (the Lists tab reads it); the others become Today plus a passive note.
    if (!isList) {
      params.delete('view');
      params.set(CARRIED_VIEW, view);
    }
    return withParams(isList ? '/lists' : '/today', params);
  }

  if (pathname === '/') return withParams('/tasks', params);
  if (!PHONE_ONLY.has(pathname)) return null;
  const carried = params.get(CARRIED_VIEW);
  params.delete(CARRIED_VIEW);
  if (pathname === '/today') {
    const view = carried ?? 'today';
    const next = new URLSearchParams();
    // `all` is the default view and is left out of the URL, like everywhere else.
    if (view !== 'all') next.set('view', view);
    params.delete('view');
    params.forEach((v, k) => next.append(k, v));
    return withParams('/tasks', next);
  }
  return withParams('/tasks', params);
}
