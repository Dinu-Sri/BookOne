/** Sellable / nav modules (accounting + company are always on). */
export const MODULE_KEYS = ['sales', 'purchase', 'inventory', 'pos', 'rental', 'assets', 'hr', 'ai', 'ecommerce'] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];

export type TenantModules = Record<ModuleKey, boolean>;

export const PLANS = ['starter', 'growth', 'pro'] as const;
export type PlanId = (typeof PLANS)[number];

export const MODULE_CATALOG: {
  key: ModuleKey | 'accounting' | 'company' | 'tax';
  name: string;
  summary: string;
  alwaysOn?: boolean;
}[] = [
  {
    key: 'accounting',
    name: 'Accounting',
    summary: 'Ledger, simple entry, journal, reports, reconciliation.',
    alwaysOn: true,
  },
  {
    key: 'company',
    name: 'Company',
    summary: 'Profile, tax, brands, locations, domains.',
    alwaysOn: true,
  },
  {
    key: 'tax',
    name: 'Tax',
    summary: 'VAT settings, input VAT, withholding tax and tax numbers.',
    alwaysOn: true,
  },
  {
    key: 'sales',
    name: 'Sales',
    summary: 'Quotations, orders, invoices, AR, returns, discounts.',
  },
  {
    key: 'purchase',
    name: 'Purchase',
    summary: 'PO, GRN, bills, cash purchase, AP, suppliers.',
  },
  {
    key: 'inventory',
    name: 'Inventory',
    summary: 'Products, stock levels, transfers, adjustments.',
  },
  {
    key: 'pos',
    name: 'POS',
    summary: 'Terminal, shifts, POS history.',
  },
  {
    key: 'rental',
    name: 'Rental',
    summary: 'Event hire, calendar, deposits, dispatch and returns.',
  },
  {
    key: 'assets',
    name: 'Fixed assets',
    summary: 'Asset register, monthly depreciation, disposals and write-offs.',
  },
  {
    key: 'hr',
    name: 'HR',
    summary: 'Employees and payroll (coming soon).',
  },
  {
    key: 'ai',
    name: 'AI',
    summary: 'The AI panel: Ask the books, within a monthly AI budget. Off until the super admin turns it on.',
  },
  {
    key: 'ecommerce',
    name: 'E-commerce',
    summary: 'Online orders, catalogue and prices for WooCommerce and custom websites; brand websites later.',
  },
];

export function modulesForPlan(plan: string): TenantModules {
  const p = (plan || 'starter').toLowerCase();
  if (p === 'pro') {
    return { sales: true, purchase: true, inventory: true, pos: true, rental: true, assets: false, hr: false, ai: false, ecommerce: true };
  }
  if (p === 'growth') {
    return { sales: true, purchase: true, inventory: true, pos: false, rental: false, assets: false, hr: false, ai: false, ecommerce: true };
  }
  return { sales: true, purchase: true, inventory: false, pos: false, rental: false, assets: false, hr: false, ai: false, ecommerce: false };
}

export function modulesFromForm(formData: FormData, plan: string): TenantModules {
  const modules = modulesForPlan(plan);
  const touched = formData.get('module_touch') === '1';
  for (const key of MODULE_KEYS) {
    const v = formData.get(`module_${key}`);
    if (touched) {
      modules[key] = v === 'on' || v === 'true' || v === '1';
    } else if (v !== null) {
      modules[key] = v === 'on' || v === 'true' || v === '1';
    }
  }
  return modules;
}

export function normalizeModules(raw: unknown, plan = 'starter'): TenantModules {
  const base = modulesForPlan(plan);
  // Nothing stored: plan defaults, but E-commerce stays on (it was open to every company before v2.66.0; see below).
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...base, ecommerce: true };
  const obj = raw as Record<string, unknown>;
  // Empty object → treat as “legacy full access” for existing tenants, then apply plan defaults
  // only for missing keys; prefer explicit false when set.
  const hasAny = MODULE_KEYS.some((k) => k in obj);
  if (!hasAny) {
    // Legacy tenants with no flags: keep everything sellable on (except HR).
    return { sales: true, purchase: true, inventory: true, pos: true, rental: false, assets: false, hr: false, ai: false, ecommerce: true };
  }
  const out = { ...base };
  for (const key of MODULE_KEYS) {
    if (key in obj) out[key] = Boolean(obj[key]);
  }
  // CommerceBridge was part of Company, open to every company, until E-commerce became its own module (v2.66.0).
  // A company saved before then has no 'ecommerce' flag: keep it on, so nobody loses the screens.
  if (!('ecommerce' in obj)) out.ecommerce = true;
  return out;
}

/** Map shell nav suite id → module key (null = always visible). */
export function suiteModuleKey(suiteId: string): ModuleKey | null {
  if (suiteId === 'sales') return 'sales';
  if (suiteId === 'purchase') return 'purchase';
  if (suiteId === 'inventory') return 'inventory';
  if (suiteId === 'assets') return 'assets';
  if (suiteId === 'ecommerce') return 'ecommerce';
  return null;
}

export function isPosNavItem(label: string): boolean {
  return label === 'POS' || label === 'POS History';
}

/** Menu labels of the Fixed assets module; all use the one permission `assets.register` (SCREEN_DEFS label 'Fixed assets'). */
export const ASSET_NAV_LABELS = ['Asset register', 'Add asset', 'Depreciation', 'Disposals', 'Asset verification', 'Asset categories', 'Areas and departments', 'Scan asset', 'Asset Settings'] as const;

export function isAssetsNavItem(label: string): boolean {
  return label === 'Fixed assets' || (ASSET_NAV_LABELS as readonly string[]).includes(label);
}

/** Menu labels of the AI module (Company → AI Settings); the panel itself is opened from the header. */
export function isAiNavItem(label: string): boolean {
  return label === 'AI Settings';
}

export function isRentalNavItem(label: string): boolean {
  return (
    label === 'Rental Settings' ||
    label === 'Rental calendar' ||
    label === 'Dispatch / returns' ||
    label === 'On rent'
  );
}
