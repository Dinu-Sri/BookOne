/** The access gate in permissions (docs/PARTNER_PROGRAMME_DESIGN.md 6.10): a read-only company works like the Viewer job. */
import { describe, expect, it } from 'vitest';
import { templateByKey } from '../src/permissions/templates';
import { allows, isReadOnlyJob, type ResolveInput } from '../src/permissions/resolve';

function owner(over: Partial<ResolveInput> = {}): ResolveInput {
  const tmpl = templateByKey('owner');
  return {
    platformRole: 'user',
    rbacEnforced: true,
    primaryTemplateKey: 'owner',
    extraTemplateKey: null,
    grants: (tmpl?.grants ?? []).map((key) => ({ key, level: (key.endsWith('.read') ? 'read' : 'write') as 'read' | 'write' })),
    overrides: [],
    entityKind: 'company',
    capabilityTier: 'full',
    modules: { sales: true, purchase: true, inventory: true, pos: true, rental: true },
    ...over,
  };
}

describe('access gate in permissions', () => {
  it('leaves a full company as it was', () => {
    expect(isReadOnlyJob(owner({ accessState: 'full' }))).toBe(false);
    expect(allows(owner({ accessState: 'full' }), 'sales.invoices.write', 'write')).toBe(true);
    expect(allows(owner(), 'sales.invoices.write', 'write')).toBe(true);
  });

  it('refuses every write in a read-only company, for the owner too, and keeps reading', () => {
    const o = owner({ accessState: 'read_only' });
    expect(isReadOnlyJob(o)).toBe(true);
    for (const key of ['sales.invoices.write', 'purchase.bills.write', 'parties.customers.write', 'inventory.products.write', 'company.backup.write']) {
      expect(allows(o, key, 'write'), key).toBe(false);
    }
    expect(allows(o, 'sales.invoices.read', 'read')).toBe(true);
    expect(allows(o, 'company.backup.read', 'read')).toBe(true);
  });

  it('refuses writes when access rules are not enforced, and for BookOne staff', () => {
    expect(allows(owner({ accessState: 'read_only', rbacEnforced: false }), 'sales.invoices.write', 'write')).toBe(false);
    expect(allows(owner({ accessState: 'read_only', platformRole: 'super_admin' }), 'sales.invoices.write', 'write')).toBe(false);
  });

  it('treats suspended as read-only too', () => {
    expect(isReadOnlyJob({ jobSlug: 'owner', accessState: 'suspended' })).toBe(true);
  });
});
