import { describe, expect, it } from 'vitest';
import {
  ACTION_PERMISSIONS,
  canonicalPermissionKey,
  isActionPermissionKey,
  permissionGrantAliases,
} from '../src/permissions/catalog';
import { grantsFromTemplateKey } from '../src/permissions/grants';
import { actionPermissionLevel, persistedGrantsFromJobForm } from '../src/permissions/job-matrix';
import { allows, type ResolveInput } from '../src/permissions/resolve';
import { templateByKey } from '../src/permissions/templates';

function role(key: 'owner' | 'accountant' | 'purchasing' | 'viewer' | 'sales' | 'admin'): ResolveInput {
  return {
    platformRole: 'user',
    rbacEnforced: true,
    primaryTemplateKey: key,
    extraTemplateKey: null,
    grants: grantsFromTemplateKey(key),
    overrides: [],
    entityKind: 'company',
    capabilityTier: null,
    modules: { purchase: true, sales: true, inventory: true, pos: true, rental: true },
    legacyRole: key,
    jobSlug: key,
  };
}

describe('AB-04 AgentBridge action keys through the actual resolver', () => {
  it.each(['owner', 'accountant', 'purchasing'] as const)(
    '%s template approval and post grants work through the real permission resolver',
    (key) => {
      const access = role(key);
      expect(access.grants.some((g) => g.key === 'agent_bridge.approve' && g.level === 'write')).toBe(true);
      expect(access.grants.some((g) => g.key === 'agent_bridge.post' && g.level === 'write')).toBe(true);
      expect(allows(access, 'agent_bridge.approve', 'write')).toBe(true);
      expect(allows(access, 'agent_bridge.post', 'write')).toBe(true);
      expect(allows(access, 'agent_bridge.approve.write', 'write')).toBe(true);
      expect(allows(access, 'agent_bridge.post.write', 'write')).toBe(true);
    },
  );

  it('Viewer stays denied even when capability grants are copied into its job', () => {
    const access = role('viewer');
    access.grants.push(
      { key: 'agent_bridge.approve', level: 'write' },
      { key: 'agent_bridge.post', level: 'write' },
    );
    expect(allows(access, 'agent_bridge.approve', 'write')).toBe(false);
    expect(allows(access, 'agent_bridge.post', 'write')).toBe(false);
  });

  it('Viewer default template has no approve/post write', () => {
    const access = role('viewer');
    expect(allows(access, 'agent_bridge.approve', 'write')).toBe(false);
    expect(allows(access, 'agent_bridge.post', 'write')).toBe(false);
    expect(templateByKey('viewer')!.grants).not.toContain('agent_bridge.post');
  });

  it('Sales job without those grants cannot approve or post', () => {
    const access = role('sales');
    expect(allows(access, 'agent_bridge.approve', 'write')).toBe(false);
    expect(allows(access, 'agent_bridge.post', 'write')).toBe(false);
  });

  it('deny override refuses even when the template granted write', () => {
    const access = role('purchasing');
    access.overrides = [{ key: 'agent_bridge.approve', effect: 'deny' }];
    expect(allows(access, 'agent_bridge.approve', 'write')).toBe(false);
    expect(allows(access, 'agent_bridge.post', 'write')).toBe(true);
  });

  it('deny override on the persisted .write alias also refuses', () => {
    const access = role('owner');
    access.overrides = [{ key: 'agent_bridge.post.write', effect: 'deny' }];
    expect(allows(access, 'agent_bridge.post', 'write')).toBe(false);
  });

  it('custom persisted .write suffix still authorizes the catalog action key', () => {
    const access = role('sales');
    access.grants = [
      { key: 'agent_bridge.approve.write', level: 'write' },
      { key: 'agent_bridge.post.write', level: 'write' },
    ];
    expect(allows(access, 'agent_bridge.approve', 'write')).toBe(true);
    expect(allows(access, 'agent_bridge.post', 'write')).toBe(true);
  });

  it('RBAC off keeps Owner/Admin write and Viewer/empty read-only', () => {
    expect(allows({ ...role('owner'), rbacEnforced: false }, 'agent_bridge.approve', 'write')).toBe(true);
    expect(allows({ ...role('admin'), rbacEnforced: false }, 'agent_bridge.post', 'write')).toBe(true);
    expect(allows({ ...role('viewer'), rbacEnforced: false }, 'agent_bridge.approve', 'write')).toBe(false);
    expect(
      allows(
        { ...role('viewer'), primaryTemplateKey: null, legacyRole: 'member', grants: [], rbacEnforced: false },
        'agent_bridge.post',
        'write',
      ),
    ).toBe(false);
  });

  it('purchase module ceiling denies AgentBridge write when purchase is off', () => {
    const access = { ...role('owner'), modules: { purchase: false, sales: true } };
    expect(allows(access, 'agent_bridge.approve', 'write')).toBe(false);
    expect(allows(access, 'purchase.bills.write', 'write')).toBe(false);
    expect(allows(access, 'accounting.accounts.write', 'write')).toBe(true);
  });

  it('does not grant unknown keys', () => {
    const access = role('owner');
    expect(isActionPermissionKey('agent_bridge.hack')).toBe(false);
    expect(permissionGrantAliases('agent_bridge.hack')).toEqual(['agent_bridge.hack']);
    expect(allows(access, 'agent_bridge.hack', 'write')).toBe(false);
    expect(canonicalPermissionKey('agent_bridge.approve.write')).toBe('agent_bridge.approve');
    expect(canonicalPermissionKey('purchase.bills.write')).toBe('purchase.bills.write');
  });

  it('job matrix persists exact action keys and reads the .write alias', () => {
    const grants = persistedGrantsFromJobForm((name) => {
      if (name === 'perm_purchase.inbox') return 'write';
      if (name === 'perm_agent_bridge.approve') return 'write';
      if (name === 'perm_agent_bridge.post') return 'write';
      return 'none';
    });
    expect(grants).toEqual(
      expect.arrayContaining([
        { key: 'purchase.inbox.write', level: 'write' },
        { key: 'agent_bridge.approve', level: 'write' },
        { key: 'agent_bridge.post', level: 'write' },
      ]),
    );
    expect(grants.some((g) => g.key === 'agent_bridge.approve.write')).toBe(false);
    const saved = new Set(grants.map((g) => g.key));
    expect(actionPermissionLevel(saved, 'agent_bridge.approve')).toBe('write');
    expect(actionPermissionLevel(new Set(['agent_bridge.post.write']), 'agent_bridge.post')).toBe('write');
    expect(actionPermissionLevel(new Set(), 'agent_bridge.approve')).toBe('none');
    expect(ACTION_PERMISSIONS.map((a) => a.key)).toEqual([
      'agent_bridge.approve',
      'agent_bridge.post',
      'sales.third_party_refund.approve',
      'agent_bridge.commerce_read',
      'agent_bridge.commerce_propose',
      // Print designs (v2.26.0): assistants read and save drafts; approve/use/delete stay human.
      'agent_bridge.design_read',
      'agent_bridge.design_write',
      // Cheque register (v2.48.0): assistants read the register and write received cheques; deposit, return and cancel stay human.
      'agent_bridge.cheque_read',
      'agent_bridge.cheque_write',
      // Stocktake (v2.50.0): a counter enters counts blind; starting, review and closing need inventory.stocktakes.write.
      'inventory.stocktakes.count',
      // Stocktake posting (v2.51.0): approving a count's stock and money changes is an Owner/Admin decision.
      'inventory.stocktakes.approve',
      // Stocktake read tools (v2.60.0): assistants read counts and differences; starting, counting, approving, posting and undoing stay human.
      'agent_bridge.stocktake_read',
      // Asset verification (v2.61.0): counters count; approving and closing a round posts write-offs and moves.
      'assets.verification.count',
      'assets.verification.approve',
      // AI (v2.63.0): Ask the books reads only what the job can read; owner, admin and accountant get it.
      'ai.assistant.use',
      // Reconciliation agent (v2.64.0): starts a run that only suggests; owner, admin and accountant get it.
      'ai.reconcile.run',
    ]);
  });

  it('only an owner or an admin approves and posts a stocktake (STOCKTAKE_DESIGN 11.2)', () => {
    const key = 'inventory.stocktakes.approve';
    const can = (['owner', 'admin', 'accountant', 'purchasing', 'sales', 'viewer'] as const).filter((r) => allows(role(r), key, 'write'));
    expect(can).toEqual(['owner', 'admin']);
    expect(templateByKey('warehouse')!.grants).not.toContain(key);
  });

  it('only an owner or an admin approves and closes an asset verification round (ASSETS_MODULE_DESIGN 13.5)', () => {
    const key = 'assets.verification.approve';
    const withAssets = (r: Parameters<typeof role>[0]): ResolveInput => ({ ...role(r), modules: { ...role(r).modules, assets: true } });
    const can = (['owner', 'admin', 'accountant', 'purchasing', 'sales', 'viewer'] as const).filter((r) => allows(withAssets(r), key, 'write'));
    expect(can).toEqual(['owner', 'admin']);
    expect((['owner', 'admin'] as const).every((r) => allows(withAssets(r), 'assets.verification.count', 'write'))).toBe(true);
  });

  it('only an owner or an admin approves a refund to someone who did not pay (BR-2)', () => {
    const key = 'sales.third_party_refund.approve';
    const can = (['owner', 'admin', 'accountant', 'purchasing', 'sales', 'viewer'] as const).filter((r) => allows(role(r), key, 'write'));
    expect(can).toEqual(['owner', 'admin']);
    expect(templateByKey('cashier')!.grants).not.toContain(key);
  });
});
