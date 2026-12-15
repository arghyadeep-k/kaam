/// <reference lib="webworker" />
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { isShellRequest } from './scope';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<string | { url: string; revision: string | null }>;
};

cleanupOutdatedCaches();
// The build output: HTML, JS, CSS, fonts, icons and the manifest.
precacheAndRoute(self.__WB_MANIFEST);

// Every same-origin navigation gets the cached shell, so any route opens offline. Nothing else is
// intercepted: /api and /feeds on this origin, and every request to another Kaam server (the
// server picker), go straight to the network. precacheAndRoute only answers precached build files.
registerRoute(
  ({ request, url }) => isShellRequest(request.mode, url, self.location.origin),
  createHandlerBoundToURL('/index.html'),
);

// A new worker waits until the page asks it to take over (the "Reload" toast), so offline edits in
// progress are never interrupted.
self.addEventListener('message', (event) => {
  if ((event.data as { type?: string } | undefined)?.type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});
