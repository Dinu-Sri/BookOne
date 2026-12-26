import {
  Archive,
  Armchair,
  Banknote,
  BookOpen,
  BookOpenCheck,
  Bot,
  Building2,
  CalendarDays,
  Calculator,
  CalendarCheck,
  CalendarClock,
  CircleMinus,
  CirclePlus,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  CreditCard,
  FileText,
  Globe,
  Globe2,
  History,
  Landmark,
  LayoutDashboard,
  LineChart,
  Package,
  Percent,
  Plug,
  Printer,
  ReceiptText,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Tags,
  Users,
  type LucideIcon,
  MapPin,
  ScanLine,
  Gift,
  Sparkles,
  Store,
  Truck,
  Code2, Handshake, Gauge, KeyRound, LifeBuoy, Search } from 'lucide-react';

export type NavItem = {
  label: string;
  icon: LucideIcon;
  href?: string;
};

export type NavSuite = {
  id: string;
  label: string;
  icon: LucideIcon;
  items: NavItem[];
  superAdminOnly?: boolean;
};

export const CASHBOOK_NAV_ITEM: NavItem = {
  label: 'Cashbook',
  icon: BookOpen,
  href: '/cashbook',
};

export const DOCS_HREF = '/docs';

export function isDocumentationItem(item: Pick<NavItem, 'label' | 'href'>): boolean {
  return item.label === 'Documentation' || item.href === DOCS_HREF;
}

/** Canonical workspace suites. Filter with `filterVisibleSuites` before render. */
export const NAV_SUITES: NavSuite[] = [
  {
    id: 'accounting',
    label: 'Accounting',
    icon: Landmark,
    items: [
      { label: 'Simple Entry', icon: ReceiptText, href: '/' },
      { label: 'Dashboard', icon: LayoutDashboard, href: '/dashboard' },
      { label: 'Transactions', icon: ClipboardList, href: '/transactions' },
      { label: 'Journal', icon: BookOpenCheck, href: '/journal' },
      { label: 'Foreign currency', icon: Globe2, href: '/foreign-currency' },
      { label: 'Activity', icon: History, href: '/journal/audit' },
      { label: 'Reports', icon: LineChart, href: '/reports' },
      { label: 'Accounts', icon: Landmark, href: '/accounts' },
      { label: 'Advances', icon: ReceiptText, href: '/advances' },
      { label: 'Reconciliation', icon: ShieldCheck, href: '/reconciliation' },
    ],
  },
  {
    id: 'parties',
    label: 'Parties',
    icon: Users,
    items: [
      { label: 'Customers', icon: Users, href: '/parties/customers' },
      { label: 'Vendors', icon: Building2, href: '/parties/vendors' },
    ],
  },
  {
    id: 'sales',
    label: 'Sales',
    icon: ShoppingCart,
    items: [
      { label: 'Quotations', icon: FileText, href: '/sales/quotations' },
      { label: 'Sales Orders', icon: ClipboardList, href: '/sales/orders' },
      { label: 'Sales Invoices', icon: ReceiptText, href: '/sales/invoices' },
      { label: 'Receive Payments', icon: Landmark, href: '/sales/payments' },
      { label: 'Cheques', icon: Banknote, href: '/sales/cheques' },
      { label: 'AR Aging', icon: CalendarDays, href: '/sales/aging' },
      { label: 'Sales Returns', icon: BookOpenCheck, href: '/sales/returns' },
      { label: 'Deferred revenue', icon: CalendarClock, href: '/sales/deferred-revenue' },
      { label: 'POS', icon: ShoppingCart, href: '/pos' },
      { label: 'POS History', icon: ReceiptText, href: '/sales/pos' },
      { label: 'Discounts', icon: Calculator, href: '/sales/discounts' },
      { label: 'Loyalty points', icon: Gift, href: '/sales/loyalty' },
    ],
  },
  {
    id: 'purchase',
    label: 'Purchase',
    icon: Package,
    items: [
      { label: 'Purchase Orders', icon: ClipboardList, href: '/purchase/orders' },
      { label: 'Goods Received', icon: Package, href: '/purchase/receipts' },
      { label: 'Purchases', icon: ReceiptText, href: '/purchase/purchases' },
      { label: 'Document Inbox', icon: FileText, href: '/purchase/inbox' },
      { label: 'Cash Purchases', icon: ShoppingCart, href: '/purchase/expenses' },
      { label: 'Import Purchases', icon: Globe2, href: '/purchase/import' },
      { label: 'Purchase Returns', icon: BookOpenCheck, href: '/purchase/returns' },
      { label: 'Pay Vendors', icon: Landmark, href: '/purchase/payments' },
      { label: 'AP Aging', icon: CalendarDays, href: '/purchase/aging' },
      { label: 'Suppliers', icon: Building2, href: '/purchase/suppliers' },
    ],
  },
  {
    id: 'tax',
    label: 'Tax',
    icon: Percent,
    items: [
      { label: 'Tax overview', icon: LayoutDashboard, href: '/tax' },
      { label: 'VAT settings', icon: SlidersHorizontal, href: '/tax/vat' },
      { label: 'Input VAT', icon: Percent, href: '/tax/input-vat' },
      { label: 'Withholding tax', icon: Percent, href: '/tax/withholding' },
      { label: 'Tax numbers', icon: FileText, href: '/tax/registrations' },
    ],
  },
  {
    id: 'inventory',
    label: 'Inventory',
    icon: Package,
    items: [
      { label: 'Products', icon: Package, href: '/inventory/products' },
      { label: 'Categories', icon: Tags, href: '/inventory/categories' },
      { label: 'Stock Levels', icon: Landmark, href: '/inventory/levels' },
      { label: 'Low Stock', icon: SlidersHorizontal, href: '/inventory/levels?low=1' },
      { label: 'Stock Ledger', icon: BookOpenCheck, href: '/inventory/ledger' },
      { label: 'Stock Transfers', icon: ClipboardList, href: '/inventory/transfers' },
      { label: 'Stock Adjustments', icon: SlidersHorizontal, href: '/inventory/adjustments' },
      { label: 'Stocktakes', icon: ClipboardList, href: '/inventory/stocktakes' },
      { label: 'Rental calendar', icon: CalendarDays, href: '/inventory/calendar' },
      { label: 'Dispatch / returns', icon: ClipboardList, href: '/inventory/on-rent' },
      { label: 'On rent', icon: CalendarDays, href: '/inventory/levels?fleet=on_rent' },
    ],
  },
  {
    id: 'assets',
    label: 'Fixed assets',
    icon: Armchair,
    items: [
      { label: 'Asset register', icon: ClipboardList, href: '/assets' },
      { label: 'Add asset', icon: CirclePlus, href: '/assets/new' },
      { label: 'Depreciation', icon: CalendarCheck, href: '/assets/depreciation' },
      { label: 'Disposals', icon: CircleMinus, href: '/assets/disposals' },
      { label: 'Asset verification', icon: ClipboardCheck, href: '/assets/verification' },
      { label: 'Asset categories', icon: Tags, href: '/assets/categories' },
      { label: 'Areas and departments', icon: MapPin, href: '/assets/places' },
      { label: 'Scan asset', icon: ScanLine, href: '/assets/scan' },
    ],
  },
  {
    id: 'ecommerce',
    label: 'E-commerce',
    icon: Store,
    items: [
      { label: 'E-commerce overview', icon: LayoutDashboard, href: '/ecommerce' },
      { label: 'Online orders', icon: ClipboardList, href: '/ecommerce/orders' },
      { label: 'Websites', icon: Globe, href: '/ecommerce/websites' },
      { label: 'Online catalogue', icon: Package, href: '/ecommerce/catalogue' },
      { label: 'Online prices', icon: Tags, href: '/ecommerce/prices' },
      { label: 'Payouts', icon: Landmark, href: '/ecommerce/payouts' },
      { label: 'Payments and delivery', icon: Truck, href: '/ecommerce/payments' },
      { label: 'Channels', icon: Plug, href: '/ecommerce/channels' },
      { label: 'Developer API', icon: Code2, href: '/ecommerce/developer' },
    ],
  },
  // The services marketplace (docs/PARTNER_PROGRAMME_DESIGN.md 12.2): its own section, not a kind of purchase document.
  {
    id: 'services',
    label: 'Services',
    icon: Handshake,
    items: [
      { label: 'Find a service', icon: Search, href: '/services' },
      { label: 'Service orders', icon: ClipboardList, href: '/services/orders' },
    ],
  },
  {
    id: 'company',
    label: 'Company',
    icon: Building2,
    items: [
      { label: 'Company Details', icon: Building2, href: '/company/details' },
      { label: 'Sales Settings', icon: ReceiptText, href: '/company/sales' },
      { label: 'Print designs', icon: Printer, href: '/company/print-designs' },
      { label: 'Purchase Settings', icon: ShoppingCart, href: '/company/purchase' },
      { label: 'AgentBridge', icon: Bot, href: '/company/agent-bridge' },
      { label: 'Inventory Settings', icon: Package, href: '/company/inventory' },
      { label: 'Rental Settings', icon: CalendarDays, href: '/company/rental' },
      { label: 'Asset Settings', icon: Armchair, href: '/company/assets' },
      { label: 'AI Settings', icon: Sparkles, href: '/company/ai' },
      { label: 'Backup', icon: Archive, href: '/company/backup' },
      { label: 'Subscription', icon: CreditCard, href: '/company/subscription' },
      { label: 'Access', icon: KeyRound, href: '/company/access' },
      { label: 'Support partner', icon: LifeBuoy, href: '/company/support-partner' },
    ],
  },
  {
    id: 'control-room',
    label: 'Control Room',
    icon: SlidersHorizontal,
    superAdminOnly: true,
    items: [
      { label: 'Overview', icon: LayoutDashboard, href: '/control-room' },
      { label: 'Companies', icon: Building2, href: '/control-room/companies' },
      { label: 'Modules', icon: SlidersHorizontal, href: '/control-room/modules' },
      { label: 'Access', icon: ShieldCheck, href: '/control-room/access' },
      { label: 'AI', icon: Sparkles, href: '/control-room/ai' },
      { label: 'Billing', icon: CreditCard, href: '/control-room/billing' },
      { label: 'Partners', icon: Handshake, href: '/control-room/partners' },
      { label: 'Marketplace', icon: ShoppingCart, href: '/control-room/marketplace' },
      { label: 'Support', icon: LifeBuoy, href: '/control-room/support' },
      { label: 'ERP Health Check', icon: CheckCircle2, href: '/control-room/health-check' },
      { label: 'Server', icon: Gauge, href: '/control-room/server' },
    ],
  },
];


