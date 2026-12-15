/**
 * Which requests the service worker may answer with the cached app shell.
 *
 * Only same-origin page navigations: the app talks to other Kaam servers (the server picker) with
 * cross-origin fetches, which the worker must never intercept, and /api and /feeds on this origin
 * always hit the network (never cached).
 */
export function isShellRequest(mode: RequestMode, url: URL, ownOrigin: string): boolean {
  if (mode !== 'navigate') return false;
  if (url.origin !== ownOrigin) return false;
  return !/^\/(api|feeds)(\/|$)/.test(url.pathname);
}
