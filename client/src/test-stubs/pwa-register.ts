// Stand-in for vite-plugin-pwa's virtual module in Vitest.
export function registerSW(): (reload?: boolean) => Promise<void> {
  return () => Promise.resolve();
}
