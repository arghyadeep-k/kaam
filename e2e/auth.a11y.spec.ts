import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { SCREENS } from './auth.screens';
import { expect, openHarness, test } from './auth.harness';

/**
 * axe-core over the auth screens (landing, Log in, Sign up, Settings > Account and the states
 * between), light and dark, at desktop and phone width. Serious and critical violations fail;
 * the rest are printed (A11Y-NOTE) like in a11y.spec.ts.
 */
async function scan(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  for (const v of results.violations) {
    if (v.impact === 'moderate' || v.impact === 'minor') {
      console.log(`A11Y-NOTE [${label}] ${v.impact} ${v.id}: ${v.nodes.length} node(s) ${v.help}`);
    }
  }
  const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(
    bad.map((v) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.slice(0, 3).map((n) => `${n.target.join(' ')} :: ${n.failureSummary}`),
    })),
    `axe violations on ${label}`,
  ).toEqual([]);
}

for (const [tag, width, height] of [
  ['1440', 1440, 900],
  ['390', 390, 844],
] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`auth screens have no serious violations at ${tag} (${scheme})`, async ({
      page,
      harness,
    }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      for (const s of SCREENS) {
        await openHarness(page, harness, s.path, s.cfg);
        await s.ready(page);
        await s.prepare?.(page);
        await scan(page, `${s.name} ${tag} ${scheme}`);
      }
    });
  }
}
