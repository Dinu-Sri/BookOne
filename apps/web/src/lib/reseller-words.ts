import { MODULE_CATALOG } from '@/lib/platform-modules';

/** Words about what a reseller does for a client (docs/PARTNER_PROGRAMME_DESIGN.md 11.10), used in the browser and on the server. */
export const RESELLER_MAY =
  'choose which modules are in your package, add companies and websites, ask to add people (you approve each one), and answer your support tickets first';
export const RESELLER_NEVER = 'It cannot open your books or see your figures.';

/** The modules a reseller puts in a client's package; HR and AI are not its to set (guard G27). */
export const PACKAGE_MODULES = ['sales', 'purchase', 'inventory', 'pos', 'rental', 'assets', 'ecommerce'] as const;
export type PackageModule = (typeof PACKAGE_MODULES)[number];

export const moduleName = (key: string) => MODULE_CATALOG.find((m) => m.key === key)?.name ?? key;
export const moduleSummary = (key: string) => MODULE_CATALOG.find((m) => m.key === key)?.summary ?? '';

/** "Left out of the package: pos" as people read it. */
export const eventWords = (what: string) => what.replace(/(the package: )([a-z]+)$/, (_, a: string, key: string) => a + moduleName(key));
