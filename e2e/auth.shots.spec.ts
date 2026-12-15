import { SCREENS } from './auth.screens';
import { openHarness, test } from './auth.harness';

const OUT =
  process.env.KAAM_SHOTS_DIR ??
  '/private/tmp/claude-501/-Users-arghya-Code-kaam/5aeba277-9913-4c80-a27c-b44aa615d738/scratchpad/phase2c-shots';

const SIZES = [
  { tag: '1440', width: 1440, height: 900 },
  { tag: '390', width: 390, height: 844 },
] as const;

/** Screenshots of every auth screen, light and dark, at desktop and phone width. */
for (const size of SIZES) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`auth screens at ${size.tag} (${scheme})`, async ({ page, harness }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      for (const s of SCREENS) {
        await openHarness(page, harness, s.path, s.cfg);
        await s.ready(page);
        await s.prepare?.(page);
        await page.screenshot({
          path: `${OUT}/${s.name}-${size.tag}-${scheme}.png`,
          fullPage: true,
        });
        // each screen starts clean (the init script of the last one is replaced on the next open)
        await page.context().clearCookies();
      }
    });
  }
}
