import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src/sw',
      filename: 'sw.ts',
      // Registration happens in the app (UpdateToast) so a waiting worker can prompt, never auto-reload.
      registerType: 'prompt',
      injectRegister: false,
      devOptions: { enabled: false },
      manifest: {
        name: 'Kaam',
        short_name: 'Kaam',
        description: 'A self-hosted, offline-first to-do app.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: '#2F4FD8',
        background_color: '#F4F5F7',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,woff2,png,svg,webmanifest}'],
        // The plugin asks for a single-file worker with the old `inlineDynamicImports` flag; say it
        // the current way (`codeSplitting: false`) so the build prints no deprecation warning.
        buildPlugins: {
          rollup: [
            {
              name: 'kaam-sw-single-file',
              outputOptions(o) {
                const { inlineDynamicImports, ...rest } = o as Record<string, unknown>;
                return inlineDynamicImports
                  ? ({ ...rest, codeSplitting: false } as typeof o)
                  : null;
              },
            },
          ],
        },
      },
    }),
  ],
  build: {
    rolldownOptions: {
      output: {
        // Long-lived libraries get their own files, so an app update does not re-download them.
        codeSplitting: {
          groups: [
            {
              name: 'react',
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 30,
            },
            {
              name: 'router',
              test: /node_modules[\\/](react-router|@remix-run)[\\/]/,
              priority: 25,
            },
            { name: 'markdown', test: /node_modules[\\/](marked|dompurify)[\\/]/, priority: 20 },
            { name: 'zod', test: /node_modules[\\/]zod[\\/]/, priority: 20 },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8787',
      '/feeds': 'http://localhost:8787',
    },
  },
});
