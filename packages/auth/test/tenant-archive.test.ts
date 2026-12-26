import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
import { decryptArchivePayload, encryptArchivePayload, sha256Hex } from '../../db/src/archive/crypto';
import {
  ARCHIVE_FORMAT,
  ARCHIVE_SCHEMA_VERSION,
  isArchiveObjectKey,
  isOperationallyEmpty,
  TRADING_COUNT_KEYS,
} from '../../db/src/archive/format';
import {
  ARCHIVE_DATA_TABLE_NAMES,
  ARCHIVE_EXCLUDED_TABLES,
  ARCHIVE_RESTORE_INSERT_ORDER,
} from '../../db/src/archive/format';
import { dbBackedAgentBridgeBlobKeys, missingOwnedAttachmentKeys } from '../../db/src/archive/format';
import {
  applyAiRestoreSafety,
  arApMatchesDocuments,
  invoiceTotalsFromTables,
  journalsAreBalanced,
  parseArchiveEnvelope,
  remapArchiveTables,
  stockMatchesLayers,
  stockOnHandFromTables,
  trialBalanceHashFromTables,
  validateDataEnvelope,
} from '../../db/src/archive/remap';
import {
  applyArchiveObjects,
  assertFilesApplyComplete,
  assertFilesPackMatchesDataRestore,
  filesManifestChecksum,
  parsePackedObjects,
  validateFilesEnvelope,
  type ArchiveObjectStore,
} from '../../db/src/archive/files';
import { rewriteTenantPrefix } from '../../db/src/archive/format';
import { ARCHIVE_TRANSFORMERS, transformArchiveToCurrent } from '../../db/src/archive/transform';
import { keepNavItem } from '../../../apps/web/src/lib/nav-visibility';
import { allows, type ResolveInput } from '../src/permissions/resolve';
import { templateByKey } from '../src/permissions/templates';

const modules = {
  sales: true,
  purchase: true,
  inventory: true,
  pos: true,
  rental: true,
};

function input(over: Partial<ResolveInput> = {}): ResolveInput {
  const templateKey = over.primaryTemplateKey ?? 'viewer';
  const tmpl = templateByKey(templateKey);
  const grants =
    over.grants ??
    (tmpl?.grants ?? []).map((key) => ({
      key,
      level: (key.endsWith('.write') ? 'write' : 'read') as 'read' | 'write',
    }));
  return {
    platformRole: 'user',
    rbacEnforced: true,
    primaryTemplateKey: templateKey,
    extraTemplateKey: null,
    grants,
    overrides: [],
    entityKind: 'company',
    capabilityTier: 'full',
    modules,
    ...over,
  };
}

describe('archive crypto', () => {
  it('round-trips gzip JSON with the owner password', () => {
    const payload = JSON.stringify({ format: ARCHIVE_FORMAT, hello: 'Garden Banquet' });
    const file = encryptArchivePayload(payload, 'correct horse');
    expect(file.subarray(0, 5).toString()).toBe('B1AR1');
    expect(decryptArchivePayload(file, 'correct horse')).toBe(payload);
  });

  it('rejects the wrong password', () => {
    const file = encryptArchivePayload('{"ok":true}', 'one-password');
    expect(() => decryptArchivePayload(file, 'other-password')).toThrow();
  });

  it('hashes content stably', () => {
    expect(sha256Hex('abc')).toBe(sha256Hex(Buffer.from('abc')));
  });
});

describe('empty tenant helper', () => {
  it('is empty only when every trading table is zero', () => {
    const zeros = Object.fromEntries(TRADING_COUNT_KEYS.map((k) => [k, 0]));
    expect(isOperationallyEmpty(zeros)).toBe(true);
    expect(isOperationallyEmpty({ ...zeros, parties: 1 })).toBe(false);
    expect(isOperationallyEmpty({ ...zeros, business_documents: 2 })).toBe(false);
  });
});

describe('archive table whitelist', () => {
  it('does not dump users, ops, platform audit, or invite tokens', () => {
    for (const blocked of ARCHIVE_EXCLUDED_TABLES) {
      expect(ARCHIVE_DATA_TABLE_NAMES as readonly string[]).not.toContain(blocked);
    }
    expect(ARCHIVE_DATA_TABLE_NAMES).toContain('business_documents');
    expect(ARCHIVE_DATA_TABLE_NAMES).toContain('journal_lines');
    expect(ARCHIVE_DATA_TABLE_NAMES).toContain('inventory_products');
    expect(ARCHIVE_DATA_TABLE_NAMES).toContain('agent_bridge_documents');
    expect(ARCHIVE_DATA_TABLE_NAMES).toContain('agent_bridge_blobs');
    expect(ARCHIVE_DATA_TABLE_NAMES as readonly string[]).not.toContain('agent_bridge_connections');
    expect(ARCHIVE_DATA_TABLE_NAMES as readonly string[]).not.toContain('agent_bridge_upload_sessions');
    expect(ARCHIVE_DATA_TABLE_NAMES as readonly string[]).not.toContain('agent_bridge_oauth_codes');
    expect(ARCHIVE_DATA_TABLE_NAMES).toContain('agent_bridge_batches');
    expect(ARCHIVE_DATA_TABLE_NAMES).toContain('agent_bridge_facts_keys');
    const backed = dbBackedAgentBridgeBlobKeys({
      agent_bridge_blobs: [
        { key: 'tenants/t/agent-bridge/a.pdf', content: 'JVBERi0x' },
        { key: 'tenants/t/agent-bridge/missing.pdf', content: '' },
      ],
    });
    expect(backed.has('tenants/t/agent-bridge/a.pdf')).toBe(true);
    expect(backed.has('tenants/t/agent-bridge/missing.pdf')).toBe(false);
    const tenantId = 't';
    const missing = missingOwnedAttachmentKeys({
      pointers: [
        'tenants/t/agent-bridge/a.pdf',
        'tenants/t/agent-bridge/missing.pdf',
        'tenants/t/agent-bridge/s3-only.pdf',
        'tenants/t/receipts/other.pdf',
      ],
      listed: ['tenants/t/receipts/other.pdf'],
      dbBackedKeys: backed,
      tenantId,
      isOwned: (tid, key) => key.startsWith(`tenants/${tid}/`),
    });
    expect(missing).toEqual(['tenants/t/agent-bridge/missing.pdf', 'tenants/t/agent-bridge/s3-only.pdf']);
    expect(missing).not.toContain('tenants/t/agent-bridge/a.pdf');
  });

  it('keeps prepared archives out of the files pack prefix', () => {
    const tenantId = '11111111-1111-1111-1111-111111111111';
    expect(isArchiveObjectKey(tenantId, `tenants/${tenantId}/_archive/latest.json`)).toBe(true);
    expect(isArchiveObjectKey(tenantId, `tenants/${tenantId}/receipts/x`)).toBe(false);
  });

  it('starts at schema version 1', () => {
    expect(ARCHIVE_SCHEMA_VERSION).toBe(1);
  });
});

describe('company.backup permission', () => {
  it('lets the owner export and denies Viewer and Admin', () => {
    expect(allows(input({ primaryTemplateKey: 'owner' }), 'company.backup.write', 'write')).toBe(true);
    expect(allows(input({ primaryTemplateKey: 'owner' }), 'company.backup.read', 'read')).toBe(true);
    expect(allows(input({ primaryTemplateKey: 'viewer' }), 'company.backup.write', 'write')).toBe(false);
    expect(allows(input({ primaryTemplateKey: 'admin' }), 'company.backup.write', 'write')).toBe(false);
    expect(allows(input({ primaryTemplateKey: 'admin' }), 'company.backup.read', 'read')).toBe(false);
  });

  it('denies Viewer backup in both RBAC modes despite extra Owner grant and override', () => {
    for (const enforced of [true, false]) {
      for (const key of ['company.backup.read', 'company.backup.write'] as const) {
        const need = key.endsWith('.write') ? 'write' : 'read';
        expect(
          allows(
            input({
              primaryTemplateKey: 'viewer',
              rbacEnforced: enforced,
              extraTemplateKey: 'owner',
              grants: [{ key, level: need }],
              overrides: [{ key, effect: 'allow' }],
            }),
            key,
            need,
          ),
        ).toBe(false);
      }
    }
  });

  it('denies Admin backup in both RBAC modes even with extra Owner, grant, and override', () => {
    for (const key of ['company.backup.read', 'company.backup.write'] as const) {
      const need = key.endsWith('.write') ? 'write' : 'read';
      expect(allows(input({ primaryTemplateKey: 'owner' }), key, need)).toBe(true);
      expect(allows(input({ primaryTemplateKey: 'owner', rbacEnforced: false }), key, need)).toBe(true);
      for (const enforced of [true, false]) {
        expect(allows(input({ primaryTemplateKey: 'admin', rbacEnforced: enforced }), key, need)).toBe(
          false,
        );
        expect(
          allows(
            input({
              primaryTemplateKey: 'admin',
              rbacEnforced: enforced,
              extraTemplateKey: 'owner',
              grants: [{ key, level: need }],
              overrides: [{ key, effect: 'allow' }],
            }),
            key,
            need,
          ),
        ).toBe(false);
      }
    }
  });

  it('keeps Admin financial and team writes when RBAC is off, without Owner-only backup', () => {
    const admin = input({ primaryTemplateKey: 'admin', rbacEnforced: false });
    expect(allows(admin, 'sales.invoices.write', 'write')).toBe(true);
    expect(allows(admin, 'team.people.write', 'write')).toBe(true);
    expect(allows(admin, 'company.backup.write', 'write')).toBe(false);
    expect(allows(admin, 'company.lifecycle.write', 'write')).toBe(false);
  });
});

describe('archive restore remap', () => {
  const sourceTenant = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const targetTenant = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  const restorer = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
  const ownerUser = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
  const extraUser = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
  const ownerMembership = '11111111-1111-1111-1111-111111111111';
  const extraMembership = '22222222-2222-2222-2222-222222222222';
  const txnId = '33333333-3333-3333-3333-333333333333';
  const entryId = '44444444-4444-4444-4444-444444444444';
  const cashId = '55555555-5555-5555-5555-555555555555';
  const debitId = '77777777-7777-7777-7777-777777777777';
  const creditId = '88888888-8888-8888-8888-888888888888';

  it('remaps tenant and owner, skips extra memberships, and rewrites storage keys', () => {
    const { tables } = remapArchiveTables({
      sourceTenantId: sourceTenant,
      targetTenantId: targetTenant,
      restorerUserId: restorer,
      tables: {
        tenant_memberships: [
          { id: ownerMembership, tenantId: sourceTenant, userId: ownerUser, role: 'owner', voidedAt: null },
          { id: extraMembership, tenantId: sourceTenant, userId: extraUser, role: 'viewer', voidedAt: null },
        ],
        tenant_membership_roles: [
          { id: '99999999-9999-9999-9999-999999999999', tenantId: sourceTenant, membershipId: extraMembership },
        ],
        transactions: [
          {
            id: txnId,
            tenantId: sourceTenant,
            userId: extraUser,
            receiptRef: `tenants/${sourceTenant}/receipts/${extraUser}/scan.png`,
          },
        ],
      },
    });
    expect(tables.tenant_memberships).toHaveLength(1);
    expect(tables.tenant_memberships[0]?.userId).toBe(restorer);
    expect(tables.tenant_memberships[0]?.tenantId).toBe(targetTenant);
    expect(tables.tenant_membership_roles).toHaveLength(0);
    expect(tables.transactions[0]?.tenantId).toBe(targetTenant);
    expect(tables.transactions[0]?.userId).toBe(restorer);
    expect(String(tables.transactions[0]?.receiptRef)).toBe(
      `tenants/${targetTenant}/receipts/${extraUser}/scan.png`,
    );
    expect(String(tables.transactions[0]?.receiptRef)).not.toContain(sourceTenant);
  });

  it('rewrites AgentBridge blob keys with the shared storage-pointer rule', () => {
    const docId = '99999999-9999-9999-9999-999999999999';
    const pointer = `tenants/${sourceTenant}/agent-bridge/${docId}-scan.pdf`;
    const { tables } = remapArchiveTables({
      sourceTenantId: sourceTenant,
      targetTenantId: targetTenant,
      restorerUserId: restorer,
      tables: {
        tenant_memberships: [
          { id: ownerMembership, tenantId: sourceTenant, userId: ownerUser, role: 'owner', voidedAt: null },
        ],
        agent_bridge_documents: [
          { id: docId, tenantId: sourceTenant, storageKey: pointer, filename: 'scan.pdf', status: 'posted' },
        ],
        agent_bridge_blobs: [
          { key: pointer, tenantId: sourceTenant, filename: 'scan.pdf', mime: 'application/pdf', content: 'Zg==' },
        ],
        agent_bridge_settings: [{ tenantId: sourceTenant, enabled: '1', draftOnly: '0', postingDisabled: '0' }],
        agent_bridge_approvals: [
          { id: '12121212-1212-1212-1212-121212121212', tenantId: sourceTenant, proposalId: docId, revokedAt: null },
        ],
      },
    });
    const restoredKey = `tenants/${targetTenant}/agent-bridge/${docId}-scan.pdf`;
    expect(tables.agent_bridge_documents[0]?.storageKey).toBe(restoredKey);
    expect(tables.agent_bridge_blobs[0]?.key).toBe(restoredKey);
    expect(String(tables.agent_bridge_blobs[0]?.key)).toContain(docId);
    expect(tables.agent_bridge_settings[0]?.draftOnly).toBe('1');
    expect(tables.agent_bridge_settings[0]?.postingDisabled).toBe('1');
    expect(tables.agent_bridge_approvals[0]?.revokedAt).toBeTruthy();
  });

  it('accepts balanced journals and rejects unbalanced ones', () => {
    const balanced = {
      journal_entries: [{ id: entryId }],
      journal_lines: [
        { id: debitId, journalEntryId: entryId, side: 'debit', amount: '100.00' },
        { id: creditId, journalEntryId: entryId, side: 'credit', amount: '100.00' },
      ],
    };
    expect(journalsAreBalanced(balanced).ok).toBe(true);
    expect(
      journalsAreBalanced({
        ...balanced,
        journal_lines: [{ id: debitId, journalEntryId: entryId, side: 'debit', amount: '100.00' }],
      }).ok,
    ).toBe(false);
    expect(
      journalsAreBalanced({
        journal_entries: [{ id: entryId }],
        journal_lines: [],
      }).ok,
    ).toBe(false);
    expect(journalsAreBalanced({ journal_entries: [], journal_lines: [] }).ok).toBe(true);
  });

  it('insert order is every dump table except tenants', () => {
    const dump = new Set<string>(ARCHIVE_DATA_TABLE_NAMES);
    const insert = new Set<string>(ARCHIVE_RESTORE_INSERT_ORDER);
    expect(insert.has('tenants')).toBe(false);
    expect(dump.has('tenants')).toBe(true);
    expect(insert.size).toBe(dump.size - 1);
    for (const name of insert) expect(dump.has(name)).toBe(true);
  });

  it('rejects a files pack and a tampered checksum', () => {
    const tables = { accounts: [{ id: cashId, code: '1000' }] };
    const envelope = {
      format: ARCHIVE_FORMAT,
      kind: 'data' as const,
      manifest: {
        format: ARCHIVE_FORMAT,
        exportId: sourceTenant,
        schemaVersion: ARCHIVE_SCHEMA_VERSION,
        appVersion: '2.4.0',
        appCommit: 'dev',
        exportedAt: new Date().toISOString(),
        sourceTenantId: sourceTenant,
        sourceName: 'Garden',
        sourceSlug: 'garden',
        kind: 'data' as const,
        dataSha256: sha256Hex(JSON.stringify(tables)),
        filesSha256: 'abc',
        fileCount: 0,
        rowCounts: { accounts: 1 },
        integrity: { trialBalanceHash: '' },
      },
      tables,
      objects: [],
    };
    expect(() => validateDataEnvelope(envelope)).not.toThrow();
    expect(() => validateDataEnvelope({ ...envelope, kind: 'files' })).toThrow(/data file/i);
    expect(() =>
      validateDataEnvelope({
        ...envelope,
        manifest: { ...envelope.manifest, dataSha256: '0'.repeat(64) },
      }),
    ).toThrow(/damaged/i);
    expect(parseArchiveEnvelope(JSON.stringify(envelope)).kind).toBe('data');
  });
});

describe('archive files pack', () => {
  const sourceTenant = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const targetTenant = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  const extraUser = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
  const exportId = 'ffffffff-ffff-ffff-ffff-ffffffffffff';

  function memoryStore(seed?: Record<string, Buffer>): ArchiveObjectStore & { map: Map<string, Buffer> } {
    const map = new Map<string, Buffer>(Object.entries(seed ?? {}));
    return {
      map,
      async exists(key) {
        return map.has(key);
      },
      async put(key, body) {
        map.set(key, body);
      },
    };
  }

  it('rewrites only the tenant prefix on storage keys', () => {
    const key = `tenants/${sourceTenant}/receipts/${extraUser}/scan.png`;
    expect(rewriteTenantPrefix(key, sourceTenant, targetTenant)).toBe(
      `tenants/${targetTenant}/receipts/${extraUser}/scan.png`,
    );
  });

  it('validates a files envelope, rejects a data file, and applies blobs once', async () => {
    const body = Buffer.from('png-bytes');
    const objects = [
      {
        key: `tenants/${sourceTenant}/receipts/${extraUser}/scan.png`,
        contentType: 'image/png',
        sha256: sha256Hex(body),
        size: body.length,
        bodyBase64: body.toString('base64'),
      },
    ];
    const envelope = {
      format: ARCHIVE_FORMAT,
      kind: 'files' as const,
      manifest: {
        format: ARCHIVE_FORMAT,
        exportId,
        schemaVersion: ARCHIVE_SCHEMA_VERSION,
        appVersion: '2.5.0',
        appCommit: 'dev',
        exportedAt: new Date().toISOString(),
        sourceTenantId: sourceTenant,
        sourceName: 'Garden',
        sourceSlug: 'garden',
        kind: 'files' as const,
        dataSha256: 'abc',
        filesSha256: filesManifestChecksum(objects),
        fileCount: 1,
        rowCounts: {},
        integrity: { trialBalanceHash: '' },
      },
      tables: {},
      objects,
    };
    expect(() => validateFilesEnvelope(envelope)).not.toThrow();
    expect(() => validateFilesEnvelope({ ...envelope, kind: 'data' })).toThrow(/attachments pack/i);
    expect(parsePackedObjects(envelope.objects)).toHaveLength(1);

    const store = memoryStore();
    const first = await applyArchiveObjects({
      targetTenantId: targetTenant,
      sourceTenantId: sourceTenant,
      objects,
      store,
    });
    expect(first.applied).toBe(1);
    expect(() => assertFilesApplyComplete(first)).not.toThrow();
    expect(store.map.has(`tenants/${targetTenant}/receipts/${extraUser}/scan.png`)).toBe(true);

    const second = await applyArchiveObjects({
      targetTenantId: targetTenant,
      sourceTenantId: sourceTenant,
      objects,
      store,
    });
    expect(second.applied).toBe(0);
    expect(second.skippedExisting).toBe(1);
  });

  it('pairs files pack to the restored exportId', () => {
    expect(() =>
      assertFilesPackMatchesDataRestore({
        packExportId: exportId,
        packFilesSha256: 'aaa',
        lastRestore: null,
        filesAlreadyApplied: false,
      }),
    ).toThrow(/data file first/i);
    expect(() =>
      assertFilesPackMatchesDataRestore({
        packExportId: exportId,
        packFilesSha256: 'aaa',
        lastRestore: { exportId: sourceTenant, filesSha256: 'aaa' },
        filesAlreadyApplied: false,
      }),
    ).toThrow(/does not match/i);
    expect(() =>
      assertFilesPackMatchesDataRestore({
        packExportId: exportId,
        packFilesSha256: 'bbb',
        lastRestore: { exportId, filesSha256: 'aaa' },
        filesAlreadyApplied: false,
      }),
    ).toThrow(/does not match/i);
    expect(() =>
      assertFilesPackMatchesDataRestore({
        packExportId: exportId,
        packFilesSha256: 'aaa',
        lastRestore: { exportId, filesSha256: 'aaa' },
        filesAlreadyApplied: true,
      }),
    ).toThrow(/already applied/i);
    expect(
      assertFilesPackMatchesDataRestore({
        packExportId: exportId,
        packFilesSha256: 'aaa',
        lastRestore: { exportId, filesSha256: 'aaa' },
        filesAlreadyApplied: false,
      }),
    ).toBe('checksum');
    expect(
      assertFilesPackMatchesDataRestore({
        packExportId: exportId,
        packFilesSha256: 'aaa',
        lastRestore: { exportId },
        filesAlreadyApplied: false,
      }),
    ).toBe('legacy-export-id');
    expect(() =>
      assertFilesPackMatchesDataRestore({
        packExportId: exportId,
        packFilesSha256: 'aaa',
        packDataSha256: 'wrong-data',
        lastRestore: { exportId, filesSha256: 'aaa', dataSha256: 'right-data' },
        filesAlreadyApplied: false,
      }),
    ).toThrow(/does not match/i);
    expect(
      assertFilesPackMatchesDataRestore({
        packExportId: exportId,
        packFilesSha256: 'aaa',
        packDataSha256: 'right-data',
        lastRestore: { exportId, filesSha256: 'aaa', dataSha256: 'right-data' },
        filesAlreadyApplied: false,
      }),
    ).toBe('checksum');
    expect(() =>
      assertFilesPackMatchesDataRestore({
        packExportId: exportId,
        packFilesSha256: 'aaa',
        lastRestore: { exportId, filesSha256: 'aaa', dataSha256: 'right-data' },
        filesAlreadyApplied: false,
      }),
    ).toThrow(/does not match/i);
    expect(() =>
      assertFilesPackMatchesDataRestore({
        packExportId: exportId,
        packFilesSha256: 'aaa',
        packDataSha256: '',
        lastRestore: { exportId, filesSha256: 'aaa', dataSha256: 'right-data' },
        filesAlreadyApplied: false,
      }),
    ).toThrow(/does not match/i);
    expect(
      assertFilesPackMatchesDataRestore({
        packExportId: exportId,
        packFilesSha256: 'aaa',
        lastRestore: { exportId },
        filesAlreadyApplied: false,
      }),
    ).toBe('legacy-export-id');
  });

  it('refuses to mark a files pack complete when objects were invalid', async () => {
    const body = Buffer.from('synthetic bytes');
    const store = memoryStore();
    const result = await applyArchiveObjects({
      targetTenantId: targetTenant,
      sourceTenantId: sourceTenant,
      objects: [
        {
          key: `tenants/${sourceTenant}/_archive/latest.json`,
          contentType: 'application/json',
          sha256: sha256Hex(body),
          size: body.length,
          bodyBase64: body.toString('base64'),
        },
      ],
      store,
    });
    expect(result.skippedInvalid).toBe(1);
    expect(result.applied).toBe(0);
    expect(() => assertFilesApplyComplete(result)).toThrow(/incomplete or contains invalid/i);
    expect(store.map.size).toBe(0);
  });
});

describe('archive schema transformers and golden restore', () => {
  const sourceTenant = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const targetTenant = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  const restorer = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
  const ownerUser = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
  const extraUser = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
  const cashId = '55555555-5555-5555-5555-555555555555';
  const revenueId = '66666666-6666-6666-6666-666666666666';
  const entryId = '44444444-4444-4444-4444-444444444444';
  const debitId = '77777777-7777-7777-7777-777777777777';
  const creditId = '88888888-8888-8888-8888-888888888888';
  const invoiceId = '99999999-9999-9999-9999-999999999999';
  const productId = '12121212-1212-1212-1212-121212121212';
  const levelId = '13131313-1313-1313-1313-131313131313';

  it('is a no-op at schema version 1 and refuses unknown windows', () => {
    expect(ARCHIVE_TRANSFORMERS).toEqual([]);
    const envelope = {
      format: ARCHIVE_FORMAT,
      kind: 'data' as const,
      manifest: {
        format: ARCHIVE_FORMAT,
        exportId: sourceTenant,
        schemaVersion: ARCHIVE_SCHEMA_VERSION,
        appVersion: '2.5.0',
        appCommit: 'dev',
        exportedAt: new Date().toISOString(),
        sourceTenantId: sourceTenant,
        sourceName: 'Garden',
        sourceSlug: 'garden',
        kind: 'data' as const,
        dataSha256: 'x',
        filesSha256: 'y',
        fileCount: 0,
        rowCounts: {},
        integrity: { trialBalanceHash: '' },
      },
      tables: {},
      objects: [],
    };
    expect(transformArchiveToCurrent(envelope)).toBe(envelope);
    expect(() =>
      transformArchiveToCurrent({
        ...envelope,
        manifest: { ...envelope.manifest, schemaVersion: ARCHIVE_SCHEMA_VERSION + 1 },
      }),
    ).toThrow(/newer BookOne/i);
    expect(() =>
      transformArchiveToCurrent({
        ...envelope,
        manifest: { ...envelope.manifest, schemaVersion: 0 },
      }),
    ).toThrow(/not a BookOne archive/i);
  });

  it('golden: trial balance, invoice totals, stock on hand, receipt key remapped', () => {
    const tables = {
      tenant_memberships: [
        { id: '11111111-1111-1111-1111-111111111111', tenantId: sourceTenant, userId: ownerUser, role: 'owner', voidedAt: null },
      ],
      accounts: [
        { id: cashId, tenantId: sourceTenant, code: '1000', voidedAt: null },
        { id: revenueId, tenantId: sourceTenant, code: '4000', voidedAt: null },
      ],
      journal_entries: [{ id: entryId, tenantId: sourceTenant }],
      journal_lines: [
        { id: debitId, tenantId: sourceTenant, journalEntryId: entryId, accountId: cashId, side: 'debit', amount: '250.00', voidedAt: null },
        { id: creditId, tenantId: sourceTenant, journalEntryId: entryId, accountId: revenueId, side: 'credit', amount: '250.00', voidedAt: null },
      ],
      business_documents: [
        {
          id: invoiceId,
          tenantId: sourceTenant,
          documentType: 'sales_invoice',
          total: '250.00',
          voidedAt: null,
        },
      ],
      inventory_stock_levels: [{ id: levelId, tenantId: sourceTenant, productId, qtyOnHand: '4.0000' }],
      inventory_cost_layers: [
        {
          id: '14141414-1414-1414-1414-141414141414',
          tenantId: sourceTenant,
          productId,
          qtyReceived: '4.0000',
          qtyRemaining: '4.0000',
          voidedAt: null,
        },
      ],
      transactions: [
        {
          id: '33333333-3333-3333-3333-333333333333',
          tenantId: sourceTenant,
          userId: extraUser,
          receiptRef: `tenants/${sourceTenant}/receipts/${extraUser}/scan.png`,
        },
      ],
    };
    expect(journalsAreBalanced(tables).ok).toBe(true);
    const tb = trialBalanceHashFromTables(tables);
    expect(tb).toBe(trialBalanceHashFromTables(tables));
    expect(invoiceTotalsFromTables(tables)).toEqual({ count: 1, total: 250 });
    expect(stockOnHandFromTables(tables)).toBe(4);
    expect(stockMatchesLayers(tables).ok).toBe(true);
    expect(arApMatchesDocuments(tables).ok).toBe(true);

    const { tables: remapped } = remapArchiveTables({
      tables,
      sourceTenantId: sourceTenant,
      targetTenantId: targetTenant,
      restorerUserId: restorer,
    });
    expect(invoiceTotalsFromTables(remapped)).toEqual({ count: 1, total: 250 });
    expect(stockOnHandFromTables(remapped)).toBe(4);
    expect(trialBalanceHashFromTables(remapped)).toBe(tb);
    expect(String(remapped.transactions[0]?.receiptRef)).toBe(
      `tenants/${targetTenant}/receipts/${extraUser}/scan.png`,
    );
    expect(stockMatchesLayers(remapped).ok).toBe(true);
    expect(arApMatchesDocuments(remapped).ok).toBe(true);
  });

  it('rejects stock that does not match remaining cost layers', () => {
    const productId = '12121212-1212-1212-1212-121212121212';
    expect(
      stockMatchesLayers({
        inventory_stock_levels: [{ productId, qtyOnHand: '4.0000' }],
        inventory_cost_layers: [{ productId, qtyRemaining: '3.0000', voidedAt: null }],
      }).ok,
    ).toBe(false);
    expect(
      stockMatchesLayers({
        inventory_stock_levels: [{ productId, qtyOnHand: '4.0000' }],
        inventory_cost_layers: [{ productId, qtyRemaining: '4.0000', voidedAt: null }],
      }).ok,
    ).toBe(true);
  });

  it('rejects posted AR/AP that does not match control accounts or document totals', () => {
    const arId = '55555555-5555-5555-5555-555555555555';
    const cashId = '66666666-6666-6666-6666-666666666666';
    const entryId = '44444444-4444-4444-4444-444444444444';
    const txId = '77777777-7777-7777-7777-777777777777';
    const posted = {
      accounts: [
        { id: arId, code: '1300', voidedAt: null },
        { id: cashId, code: '1000', voidedAt: null },
      ],
      transactions: [{ id: txId, voidedAt: null }],
      journal_entries: [{ id: entryId }],
      journal_lines: [
        { journalEntryId: entryId, accountId: arId, side: 'debit', amount: '250.00', voidedAt: null },
        { journalEntryId: entryId, accountId: cashId, side: 'credit', amount: '250.00', voidedAt: null },
      ],
      business_documents: [
        {
          documentType: 'sales_invoice',
          postedAt: '2026-10-01T00:00:00.000Z',
          status: 'open',
          total: '250.00',
          paidAmount: '0.00',
          balanceDue: '250.00',
          transactionId: txId,
          voidedAt: null,
        },
      ],
    };
    expect(arApMatchesDocuments(posted).ok).toBe(true);
    expect(
      arApMatchesDocuments({
        ...posted,
        business_documents: [
          { ...posted.business_documents[0], balanceDue: '999.00', paidAmount: '0.00', total: '250.00' },
        ],
      }).ok,
    ).toBe(false);
    expect(
      arApMatchesDocuments({
        ...posted,
        journal_lines: [
          { journalEntryId: entryId, accountId: arId, side: 'debit', amount: '1.00', voidedAt: null },
          { journalEntryId: entryId, accountId: cashId, side: 'credit', amount: '1.00', voidedAt: null },
        ],
      }).ok,
    ).toBe(false);
    expect(
      arApMatchesDocuments({
        ...posted,
        business_documents: [{ ...posted.business_documents[0], transactionId: null }],
      }).ok,
    ).toBe(false);
    expect(
      arApMatchesDocuments({
        journal_entries: [{ id: entryId }],
        journal_lines: [],
        business_documents: [
          {
            documentType: 'sales_invoice',
            postedAt: '2026-10-01T00:00:00.000Z',
            status: 'open',
            total: '600.00',
            paidAmount: '0.00',
            balanceDue: '600.00',
            voidedAt: null,
          },
        ],
      }).ok,
    ).toBe(false);
  });
});

describe('control room nav visibility', () => {
  const access = { Overview: 'none' as const, Dashboard: 'write' as const };

  it('keeps Control Room children for platform super_admin', () => {
    expect(
      keepNavItem({
        label: 'Overview',
        href: '/control-room',
        accessByLabel: access,
        suiteSuperAdminOnly: true,
        isSuperAdmin: true,
      }),
    ).toBe(true);
    expect(
      keepNavItem({
        label: 'Companies',
        href: '/control-room/companies',
        accessByLabel: access,
        suiteSuperAdminOnly: true,
        isSuperAdmin: true,
      }),
    ).toBe(true);
  });

  it('hides unknown labels for a company Admin job', () => {
    expect(
      keepNavItem({
        label: 'Overview',
        href: '/control-room',
        accessByLabel: access,
        suiteSuperAdminOnly: true,
        isSuperAdmin: false,
      }),
    ).toBe(false);
    expect(
      keepNavItem({
        label: 'Dashboard',
        href: '/dashboard',
        accessByLabel: access,
        isSuperAdmin: false,
      }),
    ).toBe(true);
  });
});

describe('backup covers cheques, withholding, stocktakes and fixed assets (v2.58.1)', () => {
  const modules = [
    'cheques',
    'withholding_deductions',
    'stocktake_sessions',
    'stocktake_lines',
    'stocktake_events',
    'stocktake_postings',
    'stocktake_write_downs',
    'assets',
    'asset_categories',
    'asset_codes',
    'asset_acceptances',
    'asset_events',
    'asset_files',
    'asset_depreciation_runs',
    'asset_depreciation_lines',
    'asset_disposals',
    'asset_verification_rounds',
    'asset_verification_items',
    'loyalty_settings',
    'loyalty_entries',
    'loyalty_consumptions',
    'input_vat_settings',
    'input_vat_apportionments',
    'input_vat_true_ups',
  ];

  it('dumps and restores every table of the four modules, parents first', async () => {
    const { ARCHIVE_SQL_TABLES } = await import('../../db/src/archive/format');
    const order = ARCHIVE_RESTORE_INSERT_ORDER as readonly string[];
    for (const t of modules) {
      expect(ARCHIVE_DATA_TABLE_NAMES as readonly string[]).toContain(t);
      expect(order).toContain(t);
    }
    for (const t of ARCHIVE_SQL_TABLES) expect(ARCHIVE_DATA_TABLE_NAMES as readonly string[]).toContain(t);
    const before = (a: string, b: string) => expect(order.indexOf(a), `${a} before ${b}`).toBeLessThan(order.indexOf(b));
    before('transactions', 'withholding_deductions');
    before('business_documents', 'cheques');
    before('inventory_stock_docs', 'stocktake_postings');
    before('stocktake_sessions', 'stocktake_lines');
    before('stocktake_lines', 'stocktake_events');
    before('asset_categories', 'assets');
    before('asset_areas', 'assets');
    before('assets', 'asset_codes');
    before('asset_acceptances', 'asset_events');
    before('asset_depreciation_runs', 'asset_depreciation_lines');
  });

  it('saves every table it restores, so nothing is restored empty', async () => {
    const { ARCHIVE_DUMP_TABLES } = await import('../../db/src/archive/snapshot');
    const { ARCHIVE_SQL_TABLES } = await import('../../db/src/archive/format');
    const { getTableName } = await import('drizzle-orm');
    const saved = new Set<string>([...ARCHIVE_DUMP_TABLES.map((e) => getTableName(e.table)), ...ARCHIVE_SQL_TABLES]);
    expect((ARCHIVE_RESTORE_INSERT_ORDER as readonly string[]).filter((t) => !saved.has(t))).toEqual([]);
    expect((ARCHIVE_DATA_TABLE_NAMES as readonly string[]).filter((t) => !saved.has(t))).toEqual([]);
  });

  it('restores departments before the places, people, documents and lines that name one', () => {
    const order = ARCHIVE_RESTORE_INSERT_ORDER as readonly string[];
    for (const t of ['locations', 'business_documents', 'business_document_lines', 'journal_lines']) expect(order.indexOf('departments'), t).toBeLessThan(order.indexOf(t));
  });

  it('turns SQL column names into file keys and back', async () => {
    const { camelKey, camelRow, snakeKey } = await import('../../db/src/archive/format');
    expect(camelKey('custodian_party_id')).toBe('custodianPartyId');
    expect(snakeKey('custodianPartyId')).toBe('custodian_party_id');
    for (const c of ['tenant_id', 'signature_key', 'size_bytes', 'rate_bp', 'from_area_id']) expect(snakeKey(camelKey(c))).toBe(c);
    expect(camelRow({ storage_key: 'k', id: 'x' })).toEqual({ storageKey: 'k', id: 'x' });
  });

  it('gives the people who counted, posted and asked to the person restoring; new links; files follow the company', () => {
    const src = '11111111-1111-4111-8111-111111111111';
    const dst = '22222222-2222-4222-8222-222222222222';
    const counter = '33333333-3333-4333-8333-333333333333';
    const restorer = '44444444-4444-4444-8444-444444444444';
    const { tables } = remapArchiveTables({
      sourceTenantId: src,
      targetTenantId: dst,
      restorerUserId: restorer,
      tables: {
        stocktake_sessions: [{ id: '55555555-5555-4555-8555-555555555555', tenantId: src, startedBy: counter, postedBy: counter }],
        stocktake_count_attempts: [{ id: '66666666-6666-4666-8666-666666666666', tenantId: src, countedBy: counter }],
        stocktake_events: [{ id: '77777777-7777-4777-8777-777777777777', tenantId: src, actor: counter }],
        asset_acceptances: [
          { id: '88888888-8888-4888-8888-888888888888', tenantId: src, token: 'a'.repeat(40), requestedBy: counter, signatureKey: `tenants/${src}/assets/signatures/s.png` },
        ],
        asset_files: [{ id: '99999999-9999-4999-8999-999999999999', tenantId: src, storageKey: `tenants/${src}/assets/photos/p.jpg`, removedBy: counter }],
      },
    });
    expect(tables.stocktake_sessions![0]).toMatchObject({ tenantId: dst, startedBy: restorer, postedBy: restorer });
    expect(tables.stocktake_count_attempts![0]!.countedBy).toBe(restorer);
    expect(tables.stocktake_events![0]!.actor).toBe(restorer);
    const acc = tables.asset_acceptances![0]!;
    expect(acc.requestedBy).toBe(restorer);
    expect(acc.token).toMatch(/^[0-9a-f]{40}$/);
    expect(acc.token).not.toBe('a'.repeat(40));
    expect(acc.signatureKey).toBe(`tenants/${dst}/assets/signatures/s.png`);
    expect(tables.asset_files![0]).toMatchObject({ storageKey: `tenants/${dst}/assets/photos/p.jpg`, removedBy: restorer });
  });

  it('packs asset photos, documents and signatures into the attachments file', async () => {
    const { collectStoragePointers } = await import('../../db/src/archive/snapshot');
    const keys = collectStoragePointers({
      asset_files: [{ storageKey: 'tenants/t/assets/photos/a.jpg' }],
      asset_acceptances: [{ signatureKey: 'tenants/t/assets/signatures/s.png' }, { signatureKey: null }],
    });
    expect(keys.sort()).toEqual(['tenants/t/assets/photos/a.jpg', 'tenants/t/assets/signatures/s.png']);
  });
});

describe('cases the reconciliation agent suggested restore as plain history (migration 088)', () => {
  it('drops the run and AI detail and keeps the case', () => {
    const tables: Record<string, Record<string, unknown>[]> = {
      bank_reconciliation_cases: [
        { id: 'a', matchMethod: 'ai', aiRunId: 'run-1', aiXact: '9', aiDetail: { kind: 'create', accountCode: '6600' }, state: 'confirmed' },
        { id: 'b', matchMethod: 'fuzzy', aiRunId: null, aiDetail: null, state: 'suggested' },
        { id: 'c', matchMethod: 'rule', aiRunId: null, aiDetail: { kind: 'create', accountCode: '6600', ruleId: 'r' }, state: 'needs_review' },
      ],
    };
    applyAiRestoreSafety(tables);
    const [a, b, c] = tables.bank_reconciliation_cases!;
    expect(a).toMatchObject({ id: 'a', matchMethod: 'ai_restored', aiRunId: null, aiXact: null, aiDetail: null, state: 'confirmed' });
    expect(b).toEqual({ id: 'b', matchMethod: 'fuzzy', aiRunId: null, aiDetail: null, state: 'suggested' });
    expect(c!.matchMethod).toBe('rule');
  });

  it('AI runs, trial suggestions and saved rules stay with the original company', () => {
    for (const t of ['ai_runs', 'ai_recon_shadow', 'bank_reconciliation_rules']) {
      expect(ARCHIVE_EXCLUDED_TABLES as readonly string[]).toContain(t);
    }
  });
});

describe('brand websites stay with the original company (migration 089)', () => {
  it('a site name and an address are unique across BookOne, so a restored copy carries neither', () => {
    for (const t of ['storefront_sites', 'storefront_site_hosts', 'storefront_gateways', 'storefront_payments']) {
      expect(ARCHIVE_EXCLUDED_TABLES as readonly string[]).toContain(t);
      expect(ARCHIVE_RESTORE_INSERT_ORDER as readonly string[]).not.toContain(t);
    }
  });
});
