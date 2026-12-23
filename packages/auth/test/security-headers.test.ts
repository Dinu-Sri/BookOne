import { describe, expect, it, vi } from 'vitest';

// The help pages' build plugin looks for its own files as soon as it is loaded; the headers do not depend on it.
vi.mock('../../../apps/web/node_modules/fumadocs-mdx/dist/next/index.js', () => ({ createMDX: () => (config: unknown) => config }));

/** Browser security headers on every page of the app (CHG-20261223-tax-invoice-number). */
describe('security headers of the app', () => {
  it('sends them on every address, and does not name the framework', async () => {
    const { default: config } = await import('../../../apps/web/next.config.mjs');
    expect(config.poweredByHeader).toBe(false);
    const rules = await config.headers!();
    expect(rules).toHaveLength(1);
    expect(rules[0]!.source).toBe('/:path*');
    const h = Object.fromEntries(rules[0]!.headers.map((x: { key: string; value: string }) => [x.key, x.value]));
    expect(h['X-Content-Type-Options']).toBe('nosniff');
    // Another website cannot show BookOne inside itself; BookOne's own print preview frame still works.
    expect(h['X-Frame-Options']).toBe('SAMEORIGIN');
    expect(h['Content-Security-Policy']).toBe("frame-ancestors 'self'; base-uri 'self'; object-src 'none'");
    expect(h['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(h['Strict-Transport-Security']).toBe('max-age=31536000');
    // The asset scanner needs the camera and the POS printer needs the serial port; nothing needs the rest.
    expect(h['Permissions-Policy']).toBe('camera=(self), serial=(self), microphone=(), geolocation=(), payment=(), usb=()');
  });
});
