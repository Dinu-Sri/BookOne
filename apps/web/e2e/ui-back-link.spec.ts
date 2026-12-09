import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * The shared Back link (FormBackLink, `.party-back-btn`) is as wide as its words, on the left, wherever it sits.
 * Staging 2026-12-09: on `.ux-page` screens (stocktakes, cheques, expert reviews) it was a grid child and stretched
 * across the whole page. Rule: docs/UI_DESIGN_RULEBOOK.md "Back link".
 */
const css = readFileSync(path.resolve(__dirname, '../src/app/globals.css'), 'utf8');

const back = (parent: string) =>
  `<a href="#" class="party-back-btn" id="back"><span class="party-back-arrow" aria-hidden>←</span><span><strong>Back</strong><small>${parent}</small></span></a>`;

const layouts: Record<string, string> = {
  'ux-page (stocktakes, cheques, expert reviews)': `<div class="workspace ux-page">${back('Stocktakes')}<header class="ux-head"><h1>Title</h1></header></div>`,
  'review body (golden companies)': `<main class="review-body">${back('Golden companies')}<section class="ux-card">Body</section></main>`,
  'form top bar (party, product, documents)': `<div class="party-form-top">${back('Customers')}<div class="party-tabs"></div></div>`,
};

for (const [name, body] of Object.entries(layouts)) {
  for (const width of [1920, 1366, 768]) {
    test(`Back link keeps its own size: ${name} at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body style="margin:0">${body}</body></html>`);
      const box = await page.locator('#back').evaluate((el) => {
        const r = el.getBoundingClientRect();
        const p = (el.parentElement as HTMLElement).getBoundingClientRect();
        return { width: r.width, left: r.left - p.left, height: r.height };
      });
      expect(box.width, 'as wide as "← Back / parent", not the page').toBeLessThan(320);
      expect(box.width).toBeGreaterThanOrEqual(120);
      expect(box.height, 'one compact row').toBeLessThan(60);
      expect(box.left, 'starts at the left of its container').toBeLessThan(40);
    });
  }
}
