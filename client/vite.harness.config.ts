import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * A dev server for the auth screens with a fake `data/account` (see
 * src/features/auth/harness/fakeAccount.ts): used by the Playwright screenshot and axe specs
 * (e2e/auth.shots.spec.ts, e2e/auth.a11y.spec.ts). Never built into the app.
 */
const fake = fileURLToPath(new URL('./src/features/auth/harness/fakeAccount.ts', import.meta.url));
const pwa = fileURLToPath(new URL('./src/test-stubs/pwa-register.ts', import.meta.url));

const swapAccount: Plugin = {
  name: 'kaam-harness-account',
  enforce: 'pre',
  async resolveId(source, importer) {
    if (!importer || importer === fake) return null;
    // `../data/account` from the app, `./account` from inside data/ (the data provider).
    const isAccount =
      source.endsWith('/data/account') ||
      (source === './account' && importer.includes('/src/data/'));
    if (!isAccount) return null;
    return fake;
  },
};

/** Every page URL (not a file or a Vite internal) serves harness.html, like the real server serves index.html. */
const spaFallback: Plugin = {
  name: 'kaam-harness-spa',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      const path = (req.url ?? '/').split('?')[0] ?? '/';
      if (!path.includes('.') && !path.startsWith('/@') && !path.startsWith('/node_modules')) {
        req.url = '/harness.html' + (req.url?.includes('?') ? '?' + req.url.split('?')[1] : '');
      }
      next();
    });
  },
};

export default defineConfig({
  plugins: [swapAccount, spaFallback, react()],
  resolve: { alias: { 'virtual:pwa-register': pwa } },
  server: { fs: { strict: false } },
});
