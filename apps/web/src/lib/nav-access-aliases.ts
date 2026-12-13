/**
 * Menu items that are not screens of their own in the permission catalog (packages/auth SCREEN_DEFS) take the access of
 * the screen they belong to. A menu item that is in neither list is hidden from everyone (Withholding tax from v2.52, Print designs from v2.26),
 * so packages/auth/test/nav-access.test.ts checks every menu item.
 */
export const NAV_ACCESS_ALIASES: Record<string, string> = {
  'Low Stock': 'Stock Levels',
  'On rent': 'Stock Levels',
  Suppliers: 'Vendors',
  Groups: 'Team',
  Activity: 'Journal',
  Advances: 'Accounts',
  Cheques: 'Receive Payments',
  'Withholding tax': 'Pay Vendors',
  'Input VAT': 'Purchases',
  'Loyalty points': 'Discounts',
  'Print designs': 'Document styles',
  'Asset register': 'Fixed assets',
  'Add asset': 'Fixed assets',
  Depreciation: 'Fixed assets',
  Disposals: 'Fixed assets',
  'Asset categories': 'Fixed assets',
  'Areas and departments': 'Fixed assets',
  'Scan asset': 'Fixed assets',
  'Asset verification': 'Fixed assets',
  'Asset Settings': 'Fixed assets',
};
