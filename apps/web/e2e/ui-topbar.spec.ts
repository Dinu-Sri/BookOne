import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * The top bar every screen shares (company switcher, date, notifications, logout). Staging 2026-12-09 at 768 wide:
 * the company name ran into the date, the bell was squeezed to 18 px and logout stuck out past the screen edge.
 * Static fixture with the real globals.css and the markup bookone-shell renders.
 */
const css = readFileSync(path.resolve(__dirname, '../src/app/globals.css'), 'utf8');
const icon = '<svg width="16" height="16" viewBox="0 0 24 24"></svg>';
const page = (company: string) => `<!doctype html><html><head><style>${css}</style></head>
<body style="margin:0"><div style="display:flex;min-height:100vh"><div style="width:268px;flex:none"></div>
<main class="main" style="flex:1;min-width:0"><header class="topbar">
  <div class="cluster"><div class="workspace-switcher" style="position:relative"><button type="button" class="workspace-switcher-trigger" id="company">${icon}<span class="workspace-switcher-name">${company}</span>${icon}</button></div></div>
  <div class="topbar-actions">
    <div class="date-quick"><button type="button" class="date-trigger" id="date">${icon}<span>9 Dec 2026</span>${icon}</button></div>
    <button class="button secondary icon" aria-label="Notifications" id="bell">${icon}</button>
    <form><button class="button secondary icon" type="submit" aria-label="Logout" id="logout">${icon}</button></form>
  </div>
</header></main></div></body></html>`;

type Box = { x: number; right: number; y: number; bottom: number; width: number };
const box = (p: Page, id: string) =>
  p.locator(id).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x, right: r.right, y: r.y, bottom: r.bottom, width: r.width } as Box;
  });
const overlaps = (a: Box, b: Box) => a.x < b.right - 0.5 && b.x < a.right - 0.5 && a.y < b.bottom - 0.5 && b.y < a.bottom - 0.5;

for (const width of [1920, 1366, 768]) {
  for (const company of ["Dinu Madhusanka's Company", 'Ceylon Hardware and Building Supplies (Private) Limited']) {
    test(`top bar at ${width}: ${company.length > 30 ? 'long' : 'short'} company name`, async ({ page: p }) => {
      await p.setViewportSize({ width, height: 800 });
      await p.setContent(page(company), { waitUntil: 'domcontentloaded' });
      const [c, d, b, l] = await Promise.all(['#company', '#date', '#bell', '#logout'].map((id) => box(p, id)));
      expect(overlaps(c!, d!), 'company and date do not overlap').toBe(false);
      expect(d!.x - c!.right, 'a gap between company and date').toBeGreaterThanOrEqual(8);
      expect(overlaps(d!, b!) || overlaps(b!, l!), 'date, bell and logout do not overlap').toBe(false);
      expect(b!.width, 'the bell keeps its size').toBeGreaterThanOrEqual(32);
      expect(l!.width, 'logout keeps its size').toBeGreaterThanOrEqual(32);
      expect(width - l!.right, 'logout keeps a gap from the screen edge').toBeGreaterThanOrEqual(8);
      const sideways = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      expect(sideways, 'no sideways scrolling').toBe(false);
    });
  }
}
