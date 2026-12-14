/// <reference lib="webworker" />
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<string | { url: string; revision: string | null }>;
};

cleanupOutdatedCaches();
// The build output: HTML, JS, CSS, fonts, icons and the manifest.
precacheAndRoute(self.__WB_MANIFEST);

// Every navigation gets the cached shell, so any route opens offline. The API and the calendar
// feed are never intercepted: no route is registered for them, so they always hit the network.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), {
    denylist: [/^\/api(\/|$)/, /^\/feeds(\/|$)/],
  }),
);

// A new worker waits until the page asks it to take over (the "Reload" toast), so offline edits in
// progress are never interrupted.
self.addEventListener('message', (event) => {
  if ((event.data as { type?: string } | undefined)?.type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});
