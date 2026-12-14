/**
 * Website names: the subdomain of a BookOne website, {name}.bookone.lk (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md 5.1). 3–40 lower-case
 * letters, digits and single hyphens, not starting or ending with a hyphen (the database checks the same:
 * storefront_sites_name_ck, migration 089). Names BookOne itself uses can never be taken; this is the one list of them.
 */
export const RESERVED_SITE_NAMES: readonly string[] = [
  'app',
  'www',
  'api',
  'docs',
  'staging',
  'status',
  'mail',
  'admin',
  'shop',
  'store',
  'help',
  'support',
  'cdn',
  'static',
  'assets',
  'auth',
  'login',
  'billing',
  'customers',
  'origin',
  // Staging's own names on clossyan.com (design 5.1).
  'bookone-docs',
];

/** Any name starting with this is BookOne's. */
export const RESERVED_SITE_PREFIX = 'bookone';

const SHAPE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

export type SiteNameCheck = { ok: true; name: string } | { ok: false; reason: 'shape' | 'reserved'; message: string };

/** Lower-cases and trims what was typed, then checks it. Whether another company has it is asked of the database. */
export function checkSiteName(typed: string): SiteNameCheck {
  const name = typed.trim().toLowerCase();
  if (!SHAPE.test(name) || name.includes('--')) {
    return {
      ok: false,
      reason: 'shape',
      message: 'Use 3 to 40 letters, digits and single hyphens, starting and ending with a letter or digit.',
    };
  }
  if (RESERVED_SITE_NAMES.includes(name) || name.startsWith(RESERVED_SITE_PREFIX)) {
    return { ok: false, reason: 'reserved', message: 'BookOne keeps this name for itself. Choose another.' };
  }
  return { ok: true, name };
}

/** The website's BookOne address on a base domain (STOREFRONT_BASE_DOMAIN: bookone.lk; staging clossyan.com). */
export function siteHost(name: string, baseDomain: string): string {
  return `${name}.${baseDomain.trim().toLowerCase().replace(/^\.+|\.+$/g, '')}`;
}
