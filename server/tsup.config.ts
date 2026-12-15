import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts', 'src/cli.ts'],
  format: ['esm'],
  target: 'node22',
  clean: true,
  // The shared package is consumed as TypeScript source, so bundle it in.
  noExternal: ['@kaam/shared'],
  // Native module; must be loaded from node_modules at runtime.
  external: ['better-sqlite3'],
});
