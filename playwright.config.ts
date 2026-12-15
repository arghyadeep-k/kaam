import { defineConfig } from '@playwright/test';

/**
 * desktop/phone: smoke tests against the Vite dev server.
 * desktop-e2e: the desktop screens, same setup as offline.
 * offline: runs against the production server and the built PWA (`npm run e2e` builds them first via
 * e2e/prepare.mjs). Each offline test starts its own server with an empty database (see e2e/fixtures.ts).
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:5173', trace: 'retain-on-failure' },
  projects: [
    {
      name: 'desktop',
      testMatch: 'smoke.spec.ts',
      use: { viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'phone',
      testMatch: 'smoke.spec.ts',
      use: { viewport: { width: 390, height: 844 }, hasTouch: true },
    },
    {
      name: 'offline',
      testMatch: 'offline*.spec.ts',
      timeout: 60_000,
      use: { browserName: 'chromium' },
    },
    {
      // The desktop screens against the production server and built app, one fresh server per test.
      name: 'desktop-e2e',
      testMatch: 'desktop.*.spec.ts',
      timeout: 60_000,
      use: { browserName: 'chromium', viewport: { width: 1440, height: 900 } },
    },
    {
      // axe-core over the desktop and phone screens, light and dark (own file: it opens both layouts).
      name: 'a11y',
      testMatch: 'a11y.spec.ts',
      timeout: 120_000,
      use: { browserName: 'chromium', viewport: { width: 1440, height: 900 } },
    },
    {
      // Account flows against real servers (sign up, log in, picker, logout).
      name: 'auth-e2e',
      testMatch: 'auth.flows.spec.ts',
      timeout: 90_000,
      use: { browserName: 'chromium', viewport: { width: 1440, height: 900 } },
    },
    {
      // Auth screens with a fake account module: screenshots and axe (own Vite server per worker).
      name: 'auth-harness',
      testMatch: ['auth.shots.spec.ts', 'auth.a11y.spec.ts'],
      timeout: 180_000,
      use: { browserName: 'chromium' },
    },
    {
      // The phone screens against the production server and built PWA, 390x844 with touch.
      name: 'phone-e2e',
      testMatch: 'phone.*.spec.ts',
      timeout: 60_000,
      use: {
        browserName: 'chromium',
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: {
    command: 'npm run dev -w @kaam/client',
    url: 'http://localhost:5173',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
