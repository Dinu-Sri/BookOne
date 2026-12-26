export const CATALOG_VERSION = 2;

export type AccessLevel = 'none' | 'read' | 'write';
export type PermissionAction = 'read' | 'write';

export const PERMISSION_KEYS = [
  'accounting.simple_entry.read',
  'accounting.simple_entry.write',
  'accounting.cashbook.read',
  'accounting.cashbook.write',
  'accounting.dashboard.read',
  'accounting.transactions.read',
  'accounting.journal.read',
  // General journal (v2.97.0): post and reverse adjustments. Reading the journal is separate.
  'accounting.journal.write',
  'accounting.reports.read',
  'accounting.accounts.read',
  'accounting.accounts.write',
  'accounting.reconciliation.read',
  'accounting.reconciliation.write',
  'parties.customers.read',
  'parties.customers.write',
  'parties.vendors.read',
  'parties.vendors.write',
  'sales.quotations.read',
  'sales.quotations.write',
  'sales.orders.read',
  'sales.orders.write',
  'sales.invoices.read',
  'sales.invoices.write',
  'sales.payments.read',
  'sales.payments.write',
  'sales.third_party_refund.approve',
  'sales.aging.read',
  'sales.returns.read',
  'sales.returns.write',
  'sales.discounts.read',
  'sales.discounts.write',
  'pos.terminal.write',
  'pos.history.read',
  'pos.shift.write',
  'purchase.orders.read',
  'purchase.orders.write',
  'purchase.receipts.read',
  'purchase.receipts.write',
  'purchase.bills.read',
  'purchase.bills.write',
  'purchase.expenses.read',
  'purchase.expenses.write',
  'purchase.import.read',
  'purchase.import.write',
  'purchase.returns.read',
  'purchase.returns.write',
  'assets.register.read',
  'assets.register.write',
  'assets.verification.count',
  'assets.verification.approve',
  'purchase.payments.read',
  'purchase.payments.write',
  'purchase.aging.read',
  'purchase.inbox.read',
  'purchase.inbox.write',
  'agent_bridge.approve',
  'agent_bridge.post',
  'agent_bridge.commerce_read',
  'agent_bridge.commerce_propose',
  'agent_bridge.design_read',
  'agent_bridge.design_write',
  'agent_bridge.cheque_read',
  'agent_bridge.cheque_write',
  'agent_bridge.stocktake_read',
  'inventory.products.read',
  'inventory.products.write',
  'inventory.categories.read',
  'inventory.categories.write',
  'inventory.levels.read',
  'inventory.ledger.read',
  'inventory.transfers.read',
  'inventory.transfers.write',
  'inventory.adjustments.read',
  'inventory.adjustments.write',
  'inventory.stocktakes.read',
  'inventory.stocktakes.write',
  'inventory.stocktakes.count',
  'inventory.stocktakes.approve',
  'rental.calendar.read',
  'rental.calendar.write',
  'rental.dispatch.read',
  'rental.dispatch.write',
  'company.details.read',
  'company.details.write',
  'company.tax.read',
  'company.tax.write',
  'company.sales_settings.read',
  'company.sales_settings.write',
  'company.document_styles.read',
  'company.document_styles.write',
  'company.purchase_settings.read',
  'company.purchase_settings.write',
  'company.commerce.read',
  'company.commerce.write',
  'company.inventory_settings.read',
  'company.inventory_settings.write',
  'company.rental_settings.read',
  'company.rental_settings.write',
  'company.brands.read',
  'company.brands.write',
  'company.locations.read',
  'company.locations.write',
  // Departments (v2.99.0): the list, the setting and the defaults. Choosing one on a form needs no permission of its own.
  'company.departments.read',
  'company.departments.write',
  // The accounting standard of the statements and the SLFRS 18 category of each account (v2.102.0).
  'company.accounting.read',
  'company.accounting.write',
  'company.domains.read',
  'company.domains.write',
  'company.backup.read',
  'company.backup.write',
  'company.ai_settings.read',
  'company.ai_settings.write',
  'ai.assistant.use',
  'ai.reconcile.run',
  'company.lifecycle.write',
  'company.reset.write',
  'team.people.read',
  'team.people.write',
  'team.jobs.read',
  'team.jobs.write',
] as const;

export type PermissionKey = (typeof PERMISSION_KEYS)[number];

export const PRIVILEGED_KEYS: readonly PermissionKey[] = [
  'team.people.read',
  'team.people.write',
  'team.jobs.read',
  'team.jobs.write',
  'company.lifecycle.write',
  'company.reset.write',
  'company.backup.read',
  'company.backup.write',
];

export const SCREEN_DEFS: {
  keyPrefix: string;
  label: string;
  href: string;
  module: 'accounting' | 'parties' | 'sales' | 'purchase' | 'inventory' | 'pos' | 'rental' | 'assets' | 'company' | 'team';
  writeable: boolean;
}[] = [
  { keyPrefix: 'accounting.simple_entry', label: 'Simple Entry', href: '/', module: 'accounting', writeable: true },
  { keyPrefix: 'accounting.cashbook', label: 'Cashbook', href: '/cashbook', module: 'accounting', writeable: true },
  { keyPrefix: 'accounting.dashboard', label: 'Dashboard', href: '/dashboard', module: 'accounting', writeable: false },
  { keyPrefix: 'accounting.transactions', label: 'Transactions', href: '/transactions', module: 'accounting', writeable: false },
  { keyPrefix: 'accounting.journal', label: 'Journal', href: '/journal', module: 'accounting', writeable: true },
  { keyPrefix: 'accounting.reports', label: 'Reports', href: '/reports', module: 'accounting', writeable: false },
  { keyPrefix: 'accounting.accounts', label: 'Accounts', href: '/accounts', module: 'accounting', writeable: true },
  { keyPrefix: 'accounting.reconciliation', label: 'Reconciliation', href: '/reconciliation', module: 'accounting', writeable: true },
  { keyPrefix: 'parties.customers', label: 'Customers', href: '/parties/customers', module: 'parties', writeable: true },
  { keyPrefix: 'parties.vendors', label: 'Vendors', href: '/parties/vendors', module: 'parties', writeable: true },
  { keyPrefix: 'sales.quotations', label: 'Quotations', href: '/sales/quotations', module: 'sales', writeable: true },
  { keyPrefix: 'sales.orders', label: 'Sales Orders', href: '/sales/orders', module: 'sales', writeable: true },
  { keyPrefix: 'sales.invoices', label: 'Sales Invoices', href: '/sales/invoices', module: 'sales', writeable: true },
  { keyPrefix: 'sales.payments', label: 'Receive Payments', href: '/sales/payments', module: 'sales', writeable: true },
  { keyPrefix: 'sales.aging', label: 'AR Aging', href: '/sales/aging', module: 'sales', writeable: false },
  { keyPrefix: 'sales.returns', label: 'Sales Returns', href: '/sales/returns', module: 'sales', writeable: true },
  { keyPrefix: 'sales.discounts', label: 'Discounts', href: '/sales/discounts', module: 'sales', writeable: true },
  { keyPrefix: 'pos.terminal', label: 'POS', href: '/pos', module: 'pos', writeable: true },
  { keyPrefix: 'pos.history', label: 'POS History', href: '/sales/pos', module: 'pos', writeable: false },
  { keyPrefix: 'purchase.orders', label: 'Purchase Orders', href: '/purchase/orders', module: 'purchase', writeable: true },
  { keyPrefix: 'purchase.receipts', label: 'Goods Received', href: '/purchase/receipts', module: 'purchase', writeable: true },
  { keyPrefix: 'purchase.bills', label: 'Purchases', href: '/purchase/purchases', module: 'purchase', writeable: true },
  { keyPrefix: 'purchase.expenses', label: 'Cash Purchases', href: '/purchase/expenses', module: 'purchase', writeable: true },
  { keyPrefix: 'purchase.import', label: 'Import Purchases', href: '/purchase/import', module: 'purchase', writeable: true },
  { keyPrefix: 'purchase.returns', label: 'Purchase Returns', href: '/purchase/returns', module: 'purchase', writeable: true },
  { keyPrefix: 'purchase.payments', label: 'Pay Vendors', href: '/purchase/payments', module: 'purchase', writeable: true },
  { keyPrefix: 'purchase.aging', label: 'AP Aging', href: '/purchase/aging', module: 'purchase', writeable: false },
  { keyPrefix: 'purchase.inbox', label: 'Document Inbox', href: '/purchase/inbox', module: 'purchase', writeable: true },
  { keyPrefix: 'inventory.products', label: 'Products', href: '/inventory/products', module: 'inventory', writeable: true },
  { keyPrefix: 'inventory.categories', label: 'Categories', href: '/inventory/categories', module: 'inventory', writeable: true },
  { keyPrefix: 'inventory.levels', label: 'Stock Levels', href: '/inventory/levels', module: 'inventory', writeable: false },
  { keyPrefix: 'inventory.ledger', label: 'Stock Ledger', href: '/inventory/ledger', module: 'inventory', writeable: false },
  { keyPrefix: 'inventory.transfers', label: 'Stock Transfers', href: '/inventory/transfers', module: 'inventory', writeable: true },
  { keyPrefix: 'inventory.adjustments', label: 'Stock Adjustments', href: '/inventory/adjustments', module: 'inventory', writeable: true },
  { keyPrefix: 'inventory.stocktakes', label: 'Stocktakes', href: '/inventory/stocktakes', module: 'inventory', writeable: true },
  { keyPrefix: 'rental.calendar', label: 'Rental calendar', href: '/inventory/calendar', module: 'rental', writeable: true },
  { keyPrefix: 'rental.dispatch', label: 'Dispatch / returns', href: '/inventory/on-rent', module: 'rental', writeable: true },
  { keyPrefix: 'assets.register', label: 'Fixed assets', href: '/assets', module: 'assets', writeable: true },
  { keyPrefix: 'company.details', label: 'Company Details', href: '/company/details', module: 'company', writeable: true },
  { keyPrefix: 'company.tax', label: 'Tax Info', href: '/tax/registrations', module: 'company', writeable: true },
  { keyPrefix: 'company.sales_settings', label: 'Sales Settings', href: '/company/sales', module: 'company', writeable: true },
  { keyPrefix: 'company.document_styles', label: 'Document styles', href: '/company/document-styles', module: 'company', writeable: true },
  { keyPrefix: 'company.purchase_settings', label: 'Purchase Settings', href: '/company/purchase', module: 'company', writeable: true },
  { keyPrefix: 'company.commerce', label: 'Commerce API', href: '/ecommerce', module: 'company', writeable: true },
  { keyPrefix: 'company.inventory_settings', label: 'Inventory Settings', href: '/company/inventory', module: 'company', writeable: true },
  { keyPrefix: 'company.rental_settings', label: 'Rental Settings', href: '/company/rental', module: 'company', writeable: true },
  { keyPrefix: 'company.ai_settings', label: 'AI Settings', href: '/company/ai', module: 'company', writeable: true },
  { keyPrefix: 'company.brands', label: 'Brands', href: '/company/brands', module: 'company', writeable: true },
  { keyPrefix: 'company.locations', label: 'Locations', href: '/company/locations', module: 'company', writeable: true },
  { keyPrefix: 'company.departments', label: 'Departments', href: '/company/departments', module: 'company', writeable: true },
  { keyPrefix: 'company.accounting', label: 'Accounting Standard', href: '/company/accounting', module: 'company', writeable: true },
  { keyPrefix: 'company.domains', label: 'Domain Verification', href: '/company/domains', module: 'company', writeable: true },
  { keyPrefix: 'company.backup', label: 'Backup', href: '/company/backup', module: 'company', writeable: true },
  { keyPrefix: 'team.people', label: 'Team', href: '/company/team', module: 'team', writeable: true },
  { keyPrefix: 'team.jobs', label: 'Jobs', href: '/company/team/jobs', module: 'team', writeable: true },
];

const HREF_ALIASES: Record<string, string> = {
  '/company/team/groups': 'team.people',
  '/company/agent-bridge': 'company.purchase_settings',
  '/company/print-designs': 'company.document_styles',
  '/company/commerce': 'company.commerce',
  '/purchase/inbox/connections': 'company.purchase_settings',
  '/purchase/suppliers': 'parties.vendors',
  '/journal/audit': 'accounting.journal',
  '/advances': 'accounting.accounts',
  '/accounts/new': 'accounting.accounts',
  '/accounts/opening': 'accounting.accounts',
  '/accounts/import': 'accounting.accounts',
  '/cashbook/summary': 'accounting.cashbook',
  '/cashbook/settings': 'accounting.cashbook',
  '/cashbook/import': 'accounting.cashbook',
  '/cashbook/import-studio': 'accounting.cashbook',
  '/cashbook/bank-imports': 'accounting.cashbook',
  '/cashbook/match': 'accounting.cashbook',
  '/cashbook/recon': 'accounting.reconciliation',
};

export function isPermissionKey(raw: string): raw is PermissionKey {
  return (PERMISSION_KEYS as readonly string[]).includes(raw);
}

export function isPrivilegedKey(key: string): boolean {
  return (PRIVILEGED_KEYS as readonly string[]).includes(key);
}

/** Write actions that are catalog keys without a `.read` / `.write` suffix. */
export function isActionPermissionKey(key: string): boolean {
  return isPermissionKey(key) && !key.endsWith('.read') && !key.endsWith('.write');
}

/**
 * Stored `agent_bridge.approve` and `agent_bridge.approve.write` are the same
 * grant. Unknown keys are never aliased or granted.
 */
export function permissionGrantAliases(key: string): string[] {
  const raw = String(key);
  const prefix = raw.replace(/\.(read|write)$/, '');
  if (isActionPermissionKey(prefix)) {
    return [...new Set([prefix, `${prefix}.write`])];
  }
  return [raw];
}

/** Map a persisted `.write` suffix back to the catalog action key. */
export function canonicalPermissionKey(raw: string): string {
  const prefix = String(raw).replace(/\.(read|write)$/, '');
  if (isActionPermissionKey(prefix) && raw === `${prefix}.write`) return prefix;
  return raw;
}

export const ACTION_PERMISSIONS: {
  key: PermissionKey;
  label: string;
  module: (typeof SCREEN_DEFS)[number]['module'];
}[] = [
  { key: 'agent_bridge.approve', label: 'Approve inbox proposals', module: 'purchase' },
  { key: 'agent_bridge.post', label: 'Post approved inbox bills', module: 'purchase' },
  { key: 'sales.third_party_refund.approve', label: 'Approve a refund to someone who did not pay', module: 'sales' },
  { key: 'agent_bridge.commerce_read', label: 'Read commerce catalog for mapping', module: 'company' },
  { key: 'agent_bridge.commerce_propose', label: 'Propose commerce SKU mappings', module: 'company' },
  { key: 'agent_bridge.design_read', label: 'Let assistants read print designs', module: 'company' },
  { key: 'agent_bridge.design_write', label: 'Let assistants create print designs', module: 'company' },
  { key: 'agent_bridge.cheque_read', label: 'Let assistants read the cheque register', module: 'sales' },
  { key: 'agent_bridge.cheque_write', label: 'Let assistants write received cheques', module: 'sales' },
  { key: 'inventory.stocktakes.count', label: 'Enter stocktake counts (without seeing expected quantities)', module: 'inventory' },
  { key: 'inventory.stocktakes.approve', label: 'Approve and post a stocktake (stock and money change)', module: 'inventory' },
  { key: 'agent_bridge.stocktake_read', label: 'Let assistants read stocktakes and their differences', module: 'inventory' },
  { key: 'assets.verification.count', label: 'Count assets in a verification round', module: 'assets' },
  { key: 'assets.verification.approve', label: 'Approve and close an asset verification round (write-offs and moves post)', module: 'assets' },
  { key: 'ai.assistant.use', label: 'Use the AI assistant (Ask the books reads only what this job can read)', module: 'company' },
  { key: 'ai.reconcile.run', label: 'Start the reconciliation agent (it suggests matches; a person confirms each one)', module: 'accounting' },
];

export function moduleOfKey(key: string): string {
  const top = key.split('.')[0] ?? '';
  // Print designs are company settings, not purchase work: every company type may use them.
  if (key.startsWith('agent_bridge.design_')) return 'company';
  if (top === 'agent_bridge') return 'purchase';
  return top;
}

export function screenKeyFromHref(href: string): string | null {
  const path = href.split('?')[0] ?? href;
  if (HREF_ALIASES[path]) return HREF_ALIASES[path];
  if (path.startsWith('/cashbook/recon')) return 'accounting.reconciliation';
  // Cheques and customer debit notes are part of receiving payments.
  if (path.startsWith('/sales/cheques') || path.startsWith('/sales/debit-notes')) return 'sales.payments';
  // Releasing revenue and valuing foreign money are month-end work, like closing a month.
  if (path.startsWith('/sales/deferred-revenue') || path.startsWith('/foreign-currency')) return 'accounting.accounts';
  // Withholding tax is kept when suppliers are paid and paid to the IRD from the same job (Tax menu from v2.66.0).
  if (path.startsWith('/tax/withholding') || path.startsWith('/purchase/withholding')) return 'purchase.payments';
  // Input VAT on shared costs is read with Purchases; the year-end adjustment also needs Sales settings.
  if (path.startsWith('/tax/input-vat') || path.startsWith('/purchase/input-vat')) return 'purchase.bills';
  // VAT settings moved out of Sales settings and keep its permission; the overview and tax numbers use Tax Info.
  if (path.startsWith('/tax/vat')) return 'company.sales_settings';
  if (path === '/tax' || path.startsWith('/tax/registrations') || path === '/company/tax') return 'company.tax';
  // Every E-commerce screen is CommerceBridge and keeps its one permission.
  if (path.startsWith('/ecommerce/payouts')) return 'sales.payments';
  if (path === '/ecommerce' || path.startsWith('/ecommerce/')) return 'company.commerce';
  // Loyalty points are a promotion like discounts; saving settings, adjusting and expiring points also need Sales settings.
  if (path.startsWith('/sales/loyalty')) return 'sales.discounts';
  // The Fixed assets menu and its company settings share one permission.
  if (path === '/company/assets' || path.startsWith('/assets')) return 'assets.register';
  if (path.startsWith('/company/print-designs/')) return 'company.document_styles';
  if (path.startsWith('/inventory/on-rent')) return 'rental.dispatch';
  if (path === '/inventory/levels' || path.startsWith('/inventory/levels')) return 'inventory.levels';
  const exact = SCREEN_DEFS.find((s) => s.href === path);
  if (exact) return exact.keyPrefix;
  const prefix = SCREEN_DEFS.filter((s) => s.href !== '/' && path.startsWith(s.href + '/')).sort(
    (a, b) => b.href.length - a.href.length,
  )[0];
  return prefix?.keyPrefix ?? (path === '/' ? 'accounting.simple_entry' : null);
}

export function navHrefToPermissionPrefix(href: string, label?: string): string | null {
  if (label === 'Documentation') return null;
  if (label === 'Low Stock') return 'inventory.levels';
  if (label === 'On rent') return 'inventory.levels';
  if (label === 'Suppliers') return 'parties.vendors';
  if (label === 'Jobs') return 'team.jobs';
  if (label === 'Groups') return 'team.people';
  if (label === 'Activity') return 'accounting.journal';
  if (label === 'Advances') return 'accounting.accounts';
  if (label === 'Cheques') return 'sales.payments';
  if (label === 'Withholding tax') return 'purchase.payments';
  if (label === 'Input VAT') return 'purchase.bills';
  if (label === 'VAT settings') return 'company.sales_settings';
  if (label === 'Tax overview' || label === 'Tax numbers') return 'company.tax';
  if (['E-commerce overview', 'Online orders', 'Online catalogue', 'Online prices', 'Payments and delivery', 'Channels', 'Developer API'].includes(label ?? '')) return 'company.commerce';
  if (label === 'Loyalty points') return 'sales.discounts';
  if (['Asset register', 'Add asset', 'Depreciation', 'Disposals', 'Asset categories', 'Areas and departments', 'Scan asset', 'Asset Settings', 'Asset verification'].includes(label ?? '')) return 'assets.register';
  return screenKeyFromHref(href);
}

export function writeKey(prefix: string): PermissionKey {
  return `${prefix}.write` as PermissionKey;
}

export function readKey(prefix: string): PermissionKey {
  return `${prefix}.read` as PermissionKey;
}
