import { expect, signIn, test } from './fixtures';

test('installable: manifest, icons and a controlling service worker', async ({
  page,
  context,
  server,
}) => {
  await signIn(context, server); // the app only starts (and registers its worker) for an account
  await page.goto(server.url + '/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBeTruthy();
  const res = await page.request.get(new URL(href!, server.url).toString());
  expect(res.status()).toBe(200);
  const manifest = await res.json();
  expect(manifest).toMatchObject({
    name: 'Kaam',
    short_name: 'Kaam',
    display: 'standalone',
    start_url: '/',
    theme_color: '#2F4FD8',
    background_color: '#F4F5F7',
  });
  expect(manifest.icons.some((i: { purpose?: string }) => i.purpose === 'maskable')).toBe(true);
  expect(manifest.icons.length).toBeGreaterThanOrEqual(3);
  for (const icon of [
    ...manifest.icons,
    { src: '/apple-touch-icon.png' },
    { src: '/favicon.png' },
  ]) {
    const r = await page.request.get(new URL(icon.src, server.url).toString());
    expect(r.status(), icon.src).toBe(200);
    expect(r.headers()['content-type']).toContain('image/png');
  }
  await expect(page.locator('meta[name="theme-color"]')).toHaveCount(2);
  // The worker never caches the API.
  const cached = await page.evaluate(async () => {
    const out: string[] = [];
    for (const k of await caches.keys()) {
      for (const r of await (await caches.open(k)).keys()) out.push(new URL(r.url).pathname);
    }
    return out;
  });
  expect(cached.some((p) => p.startsWith('/api') || p.startsWith('/feeds'))).toBe(false);
  expect(cached).toContain('/index.html');
});
