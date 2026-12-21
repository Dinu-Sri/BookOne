/**
 * Shared steps for the partner browser specs: opening a page once it is interactive, the status toast, answering a
 * text dialog, and the layout check (owner rule 2026-12-08; UI rulebook: 1920, 1366×768 and tablet).
 */
import { expect, test, type Page } from '@playwright/test';

export const toast = (page: Page) => page.locator('.status-toast').last();
export const TOAST = { timeout: 30_000 };

/** Opens a page and waits until it is interactive: a click before the page is hydrated does nothing. */
export async function open(page: Page, url: string) {
  await page.goto(url);
  await page.waitForLoadState('networkidle');
}

/** Fills the text of the open dialog and presses its confirm button. */
export async function answer(page: Page, text: string, confirm: string) {
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill(text);
  await dialog.getByRole('button', { name: confirm }).click();
}

/** Nothing wider than the screen at each size, and a screenshot of each kept with the test's results. */
export async function checkLayout(page: Page, name: string) {
  for (const [width, height] of [[1920, 1080], [1366, 768], [768, 1024]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    await page.screenshot({ path: test.info().outputPath(`${name}-${width}.png`), fullPage: true });
    // What sticks out past the screen, outside a container that scrolls sideways (a wide table in its scroller is fine).
    const wide = await page.evaluate(() => {
      const scrolls = (el: Element | null): boolean => {
        for (let e = el; e && e !== document.body; e = e.parentElement) {
          const o = getComputedStyle(e).overflowX;
          if (o === 'auto' || o === 'scroll') return true;
        }
        return false;
      };
      return [...document.querySelectorAll('body *')]
        .filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1 && !scrolls(e.parentElement))
        .map((e) => `${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).join('.') : ''} (${Math.round(e.getBoundingClientRect().right - window.innerWidth)}px)`)
        .slice(0, 8);
    });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `${name} at ${width}×${height} is ${overflow}px wider than the screen: ${wide.join(', ')}`).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}
