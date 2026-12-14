import { describe, expect, it } from 'vitest';
import { checkSiteName, RESERVED_SITE_NAMES, siteHost } from '../src/site-names';

/** Website names (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md 5.1): the one reserved list, and the shape migration 089 also checks. */
describe('website names', () => {
  it('keeps every name BookOne uses, and any name starting with bookone', () => {
    for (const name of ['app', 'www', 'api', 'docs', 'staging', 'status', 'mail', 'admin', 'shop', 'store', 'help', 'support', 'cdn', 'static',
      'assets', 'auth', 'login', 'billing', 'customers', 'origin', 'bookone-docs']) {
      expect(RESERVED_SITE_NAMES, name).toContain(name);
    }
    for (const name of [...RESERVED_SITE_NAMES, 'bookone', 'bookone-shop', 'BookOne2']) {
      expect(checkSiteName(name), name).toMatchObject({ ok: false });
    }
    expect(checkSiteName('Admin')).toMatchObject({ ok: false, reason: 'reserved' });
  });

  it('accepts 3 to 40 lower-case letters, digits and single hyphens, lower-casing what was typed', () => {
    expect(checkSiteName('  Kandy-Phones ')).toEqual({ ok: true, name: 'kandy-phones' });
    expect(checkSiteName('abc')).toEqual({ ok: true, name: 'abc' });
    expect(checkSiteName('a'.repeat(40))).toMatchObject({ ok: true });
    expect(checkSiteName('my-shop-2')).toMatchObject({ ok: true });
  });

  it('refuses the shapes the database refuses', () => {
    for (const bad of ['ab', 'a'.repeat(41), '-shop', 'shop-', 'my--shop', 'my_shop', 'my shop', 'shop.lk', 'ශොප්']) {
      expect(checkSiteName(bad), bad).toMatchObject({ ok: false, reason: 'shape' });
    }
  });

  it('builds the address on the base domain', () => {
    expect(siteHost('kandy-phones', 'bookone.lk')).toBe('kandy-phones.bookone.lk');
    expect(siteHost('kandy-phones', ' Clossyan.com. ')).toBe('kandy-phones.clossyan.com');
  });
});
