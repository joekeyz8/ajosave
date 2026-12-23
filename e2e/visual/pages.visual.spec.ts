import { test, expect, Page } from '@playwright/test';

/**
 * Visual regression coverage for all major page layouts (#516).
 *
 * Snapshots are captured at 320px, 768px and 1280px viewport widths.
 * Pixel diff tolerance (0.1%) is configured via `expect.toHaveScreenshot.maxDiffPixelRatio`
 * in playwright.config.ts. Snapshots can be refreshed locally or in CI on approval with
 * `--update-snapshots`.
 */

const VIEWPORTS = [
  { name: 'mobile', width: 320, height: 640 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'desktop', width: 1280, height: 800 },
] as const;

interface PageTarget {
  name: string;
  path: string;
  /** Optional readiness selector that must be visible before the snapshot is taken. */
  readySelector?: string;
  /** Optional deterministic data setup executed before navigation. */
  setup?: (page: Page) => Promise<void>;
}

const PAGES: PageTarget[] = [
  {
    name: 'homepage',
    path: '/',
    readySelector: 'main',
  },
  {
    name: 'dashboard',
    path: '/dashboard',
    readySelector: 'main',
  },
  {
    name: 'circle-detail',
    path: '/circles/visual-regression-circle',
    readySelector: 'main',
  },
  {
    name: 'create-wizard',
    path: '/circles/create',
    readySelector: 'main',
  },
  {
    name: 'settings',
    path: '/settings',
    readySelector: 'main',
  },
];

/**
 * Deterministic rendering helpers: disable animations/transitions and freeze
 * the clock so snapshots are stable across runs.
 */
async function stabilizePage(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });

  await page.addStyleTag({
    content: `
      *, *::before, *::after {
        animation-duration: 0s !important;
        animation-delay: 0s !important;
        transition-duration: 0s !important;
        transition-delay: 0s !important;
        caret-color: transparent !important;
      }
      html { scroll-behavior: auto !important; }
    `,
  });

  // Wait for web fonts to settle so text metrics are stable.
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }
  });
}

/**
 * Mask volatile regions (timestamps, avatars, dynamic counters) so they do not
 * cause false-positive diffs.
 */
function volatileMasks(page: Page) {
  return [
    page.locator('[data-visual-mask]'),
    page.locator('time'),
    page.locator('[data-testid="relative-time"]'),
  ];
}

for (const target of PAGES) {
  test.describe(`${target.name} page`, () => {
    for (const viewport of VIEWPORTS) {
      test(`${target.name} @ ${viewport.width}px`, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await stabilizePage(page);

        if (target.setup) {
          await target.setup(page);
        }

        await page.goto(target.path, { waitUntil: 'networkidle' });

        if (target.readySelector) {
          await expect(page.locator(target.readySelector).first()).toBeVisible();
        }

        // Allow layout to settle after fonts/images load.
        await page.waitForLoadState('networkidle');
        await stabilizePage(page);

        await expect(page).toHaveScreenshot(
          `${target.name}-${viewport.name}-${viewport.width}.png`,
          {
            fullPage: true,
            animations: 'disabled',
            caret: 'hide',
            mask: volatileMasks(page),
            maxDiffPixelRatio: 0.001,
          },
        );
      });
    }
  });
}