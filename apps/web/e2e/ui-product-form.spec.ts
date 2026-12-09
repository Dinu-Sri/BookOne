import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Inventory → Products → Add product. The form sits in a fixed-height shell; the
 * fields are wrapped in a <fieldset> (view-only users get it disabled). A long tab
 * must scroll inside the shell, above the Save bar, instead of running under it.
 * Staging 2026-12-09: Short description was cut off below the bottom edge.
 */
const css = readFileSync(path.resolve(__dirname, '../src/app/globals.css'), 'utf8');

function field(i: number) {
  return `<div class="field"><label for="f${i}">Field ${i}</label><input id="f${i}" class="input" /></div>`;
}

const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Product form fixture</title><style>${css}</style></head>
<body style="margin:0;padding:50px 20px">
  <div class="party-form-shell">
    <div class="party-form-top"><div class="party-tabs" role="tablist"><button class="party-tab active" role="tab">Identity</button></div></div>
    <form class="party-form-body">
      <fieldset class="product-form-fields">
        <div class="party-tab-panel" id="panel">
          <div class="party-tab-grid">
            ${Array.from({ length: 24 }, (_, i) => field(i)).join('')}
            <div class="field field-full"><label for="last">Last field</label><input id="last" class="input" /></div>
          </div>
        </div>
      </fieldset>
      <div class="party-form-footer" id="footer"><button type="submit" class="button">Save product</button></div>
    </form>
  </div>
</body>
</html>`;

async function open(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.setContent(html, { waitUntil: 'domcontentloaded' });
}

for (const [width, height] of [
  [1920, 911],
  [1366, 768],
] as const) {
  test(`Product form: a long tab scrolls above the Save bar at ${width}x${height}`, async ({ page }) => {
    await open(page, width, height);
    const panel = page.locator('#panel');
    const box = await panel.evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      bottom: el.getBoundingClientRect().bottom,
    }));
    const footerTop = await page.locator('#footer').evaluate((el) => el.getBoundingClientRect().top);
    expect(box.scrollHeight, 'the tab is held to the shell height and scrolls').toBeGreaterThan(box.clientHeight);
    expect(box.bottom, 'the tab ends above the Save bar').toBeLessThanOrEqual(footerTop + 1);

    await page.locator('#last').scrollIntoViewIfNeeded();
    const last = await page.locator('#last').evaluate((el) => el.getBoundingClientRect());
    expect(last.bottom, 'the last field can be scrolled into view above the Save bar').toBeLessThanOrEqual(footerTop + 1);
    expect(last.top).toBeGreaterThan(0);
  });
}

test('Product form: a view-only (disabled) fieldset still disables every field', async ({ page }) => {
  await open(page, 1366, 768);
  await page.locator('fieldset.product-form-fields').evaluate((el) => el.setAttribute('disabled', ''));
  await expect(page.locator('#f0')).toBeDisabled();
  await expect(page.locator('#last')).toBeDisabled();
});
