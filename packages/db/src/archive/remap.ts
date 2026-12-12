import { randomBytes, randomUUID } from 'node:crypto';
import {
  AP_BALANCE_TYPES as AP_BALANCE_TYPE_LIST,
  AR_BALANCE_TYPES as AR_BALANCE_TYPE_LIST,
  AR_INVOICE_TYPES,
  NON_POSTED_STATUSES,
} from '@bookone/coreguard/src/constants';
import {
  ARCHIVE_FORMAT,
  ARCHIVE_SCHEMA_VERSION,
  ARCHIVE_USER_FK_KEYS,
  STORAGE_POINTER_KEYS,
  rewriteTenantPrefix,
  type ArchiveKind,
  type ArchiveManifest,
} from './format';
import { sha256Hex } from './crypto';

const STORAGE_POINTER_KEY_SET = new Set<string>(STORAGE_POINTER_KEYS);

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_IN_STRING =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

const USER_FK_KEYS = new Set<string>(ARCHIVE_USER_FK_KEYS);

export type ArchiveEnvelope = {
  format: string;
  kind: ArchiveKind | string;
  manifest: ArchiveManifest;
  tables: Record<string, Record<string, unknown>[]>;
  objects: unknown[];
};

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

export function parseArchiveEnvelope(json: string): ArchiveEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('That backup file is damaged or incomplete.');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('That backup file is damaged or incomplete.');
  }
  const row = parsed as Record<string, unknown>;
  const manifest = row.manifest;
  if (!manifest || typeof manifest !== 'object') {
    throw new Error('That backup file is damaged or incomplete.');
  }
  const tables =
    row.tables && typeof row.tables === 'object' && !Array.isArray(row.tables)
      ? (row.tables as Record<string, Record<string, unknown>[]>)
      : {};
  return {
    format: String(row.format ?? ''),
    kind: String(row.kind ?? '') as ArchiveKind,
    manifest: manifest as ArchiveManifest,
    tables,
    objects: Array.isArray(row.objects) ? row.objects : [],
  };
}

export function validateDataEnvelope(envelope: ArchiveEnvelope): void {
  if (envelope.format !== ARCHIVE_FORMAT) {
    throw new Error('That backup file is not a BookOne archive.');
  }
  if (envelope.kind !== 'data') {
    throw new Error('Upload the company data file (.bookone-data), not the attachments pack.');
  }
  const m = envelope.manifest;
  if (m.format !== ARCHIVE_FORMAT) {
    throw new Error('That backup file is not a BookOne archive.');
  }
  if (typeof m.schemaVersion !== 'number' || m.schemaVersion < 1) {
    throw new Error('That backup file is not a BookOne archive.');
  }
  if (m.schemaVersion > ARCHIVE_SCHEMA_VERSION) {
    throw new Error('This backup needs a newer BookOne.');
  }
  if (!isUuid(m.exportId) || !isUuid(m.sourceTenantId)) {
    throw new Error('That backup file is damaged or incomplete.');
  }
  const actual = sha256Hex(JSON.stringify(envelope.tables));
  if (actual !== m.dataSha256) {
    throw new Error('That backup file is damaged or incomplete.');
  }
}

function collectUserIds(tables: Record<string, Record<string, unknown>[]>): Set<string> {
  const ids = new Set<string>();
  const take = (value: unknown) => {
    if (isUuid(value)) ids.add(value);
  };
  for (const rows of Object.values(tables)) {
    for (const row of rows ?? []) {
      for (const key of USER_FK_KEYS) take(row[key]);
    }
  }
  return ids;
}

export function pickOwnerMembership(
  memberships: Record<string, unknown>[],
): Record<string, unknown> | null {
  const alive = memberships.filter((row) => row.voidedAt == null);
  const owner =
    alive.find((row) => String(row.role ?? '').toLowerCase() === 'owner') ?? alive[0] ?? null;
  return owner;
}

export function dropExtraUserRows(
  tables: Record<string, Record<string, unknown>[]>,
): Record<string, Record<string, unknown>[]> {
  const memberships = tables.tenant_memberships ?? [];
  const owner = pickOwnerMembership(memberships);
  const ownerMembershipId = owner && isUuid(owner.id) ? owner.id : null;
  const ownerUserId = owner && isUuid(owner.userId) ? owner.userId : null;

  const next: Record<string, Record<string, unknown>[]> = { ...tables };
  next.tenant_memberships = owner ? [owner] : [];
  next.tenant_membership_roles = (tables.tenant_membership_roles ?? []).filter(
    (row) => ownerMembershipId != null && row.membershipId === ownerMembershipId,
  );
  next.tenant_membership_scopes = (tables.tenant_membership_scopes ?? []).filter(
    (row) => ownerMembershipId != null && row.membershipId === ownerMembershipId,
  );
  next.tenant_team_members = (tables.tenant_team_members ?? []).filter(
    (row) => ownerUserId != null && row.userId === ownerUserId,
  );
  next.tenant_permission_overrides = (tables.tenant_permission_overrides ?? []).filter(
    (row) => ownerUserId != null && row.userId === ownerUserId,
  );
  return next;
}

function remapString(value: string, map: Map<string, string>): string {
  return value.replace(UUID_IN_STRING, (match) => {
    const existing = map.get(match);
    if (existing) return existing;
    const next = randomUUID();
    map.set(match, next);
    return next;
  });
}

function remapValue(value: unknown, map: Map<string, string>): unknown {
  if (value == null) return value;
  if (typeof value === 'string') return remapString(value, map);
  if (Array.isArray(value)) return value.map((item) => remapValue(item, map));
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if (typeof rec.$binary === 'string') return value;
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(rec)) {
      out[key] = remapValue(inner, map);
    }
    return out;
  }
  return value;
}

function isStoragePointerField(field: string, value: unknown): value is string {
  return STORAGE_POINTER_KEY_SET.has(field) && typeof value === 'string' && value.startsWith('tenants/');
}

function remapRow(
  row: Record<string, unknown>,
  map: Map<string, string>,
  sourceTenantId: string,
  targetTenantId: string,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(row)) {
    if (isStoragePointerField(key, inner)) {
      out[key] = rewriteTenantPrefix(inner, sourceTenantId, targetTenantId);
    } else {
      out[key] = remapValue(inner, map);
    }
  }
  return out;
}

export function remapArchiveTables(args: {
  tables: Record<string, Record<string, unknown>[]>;
  sourceTenantId: string;
  targetTenantId: string;
  restorerUserId: string;
}): {
  tables: Record<string, Record<string, unknown>[]>;
  uuidMap: Map<string, string>;
} {
  const filtered = dropExtraUserRows(args.tables);
  const map = new Map<string, string>();
  map.set(args.sourceTenantId, args.targetTenantId);
  map.set(args.restorerUserId, args.restorerUserId);
  for (const userId of collectUserIds(filtered)) {
    map.set(userId, args.restorerUserId);
  }

  const tables: Record<string, Record<string, unknown>[]> = {};
  for (const [name, rows] of Object.entries(filtered)) {
    tables[name] = (rows ?? []).map((row) =>
      remapRow(row, map, args.sourceTenantId, args.targetTenantId),
    );
  }

  if (!tables.tenant_memberships?.length) {
    const ownerRole = (tables.tenant_roles ?? []).find(
      (row) => String(row.slug ?? '').toLowerCase() === 'owner',
    );
    tables.tenant_memberships = [
      {
        id: randomUUID(),
        tenantId: args.targetTenantId,
        userId: args.restorerUserId,
        role: 'owner',
        primaryRoleId: ownerRole && isUuid(ownerRole.id) ? ownerRole.id : null,
        status: 'active',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        voidedAt: null,
      },
    ];
  }

  applyAgentBridgeRestoreSafety(tables);
  applyAssetRestoreSafety(tables);
  applyAiRestoreSafety(tables);
  return { tables, uuidMap: map };
}

/**
 * Acceptance links are unique across companies and the original company still answers its own: a restored
 * request gets a new link (its signature, if signed, is kept). QR codes are handled at insert (restore.ts).
 */
export function applyAssetRestoreSafety(tables: Record<string, Record<string, unknown>[]>): void {
  if (tables.asset_acceptances) {
    tables.asset_acceptances = tables.asset_acceptances.map((row) => ({ ...row, token: randomBytes(20).toString('hex') }));
  }
  // Counters of a verification round are users of the original company; in the restored company anyone with count access may count.
  if (tables.asset_verification_rounds) {
    tables.asset_verification_rounds = tables.asset_verification_rounds.map((row) => ({ ...row, counterIds: [] }));
  }
}

/**
 * AI runs stay with the original company (ARCHIVE_EXCLUDED_TABLES), so a reconciliation case the agent suggested is restored as
 * plain history: no run, no AI detail, and the method 'ai_restored' (guard G24 keeps 'ai' for cases that name their run).
 */
export function applyAiRestoreSafety(tables: Record<string, Record<string, unknown>[]>): void {
  if (!tables.bank_reconciliation_cases) return;
  tables.bank_reconciliation_cases = tables.bank_reconciliation_cases.map((row) =>
    row.aiRunId == null && row.matchMethod !== 'ai'
      ? row
      : { ...row, aiRunId: null, aiXact: null, aiDetail: null, matchMethod: row.matchMethod === 'ai' ? 'ai_restored' : row.matchMethod },
  );
}

/** Restored connections stay excluded. Force posting stop and revoke approvals. */
export function applyAgentBridgeRestoreSafety(tables: Record<string, Record<string, unknown>[]>): void {
  const now = new Date().toISOString();
  if (tables.agent_bridge_settings) {
    tables.agent_bridge_settings = tables.agent_bridge_settings.map((row) => ({
      ...row,
      draftOnly: '1',
      postingDisabled: '1',
    }));
  }
  if (tables.agent_bridge_approvals) {
    tables.agent_bridge_approvals = tables.agent_bridge_approvals.map((row) => ({
      ...row,
      revokedAt: row.revokedAt ?? now,
    }));
  }
}

export function journalsAreBalanced(
  tables: Record<string, Record<string, unknown>[]>,
): { ok: true } | { ok: false; error: string } {
  const lines = tables.journal_lines ?? [];
  const entries = tables.journal_entries ?? [];
  const byEntry = new Map<string, { debit: number; credit: number }>();
  for (const line of lines) {
    const entryId = String(line.journalEntryId ?? '');
    const side = String(line.side ?? '');
    const amount = Number(line.amount ?? 0);
    if (!entryId || !Number.isFinite(amount)) {
      return { ok: false, error: 'This backup failed integrity checks (journals not balanced).' };
    }
    const slot = byEntry.get(entryId) ?? { debit: 0, credit: 0 };
    if (side === 'debit') slot.debit += amount;
    else if (side === 'credit') slot.credit += amount;
    else return { ok: false, error: 'This backup failed integrity checks (journals not balanced).' };
    byEntry.set(entryId, slot);
  }
  for (const entry of entries) {
    const id = String(entry.id ?? '');
    const slot = byEntry.get(id);
    if (!slot || (slot.debit === 0 && slot.credit === 0)) {
      return { ok: false, error: 'This backup failed integrity checks (journals not balanced).' };
    }
    if (Math.abs(slot.debit - slot.credit) > 0.009) {
      return { ok: false, error: 'This backup failed integrity checks (journals not balanced).' };
    }
  }
  for (const [entryId] of byEntry) {
    if (!entries.some((entry) => entry.id === entryId)) {
      return { ok: false, error: 'This backup failed integrity checks (journals not balanced).' };
    }
  }
  return { ok: true };
}

export function trialBalanceHashFromTables(
  tables: Record<string, Record<string, unknown>[]>,
): string {
  const accountsById = new Map<string, string>();
  for (const row of tables.accounts ?? []) {
    if (row.voidedAt != null) continue;
    if (isUuid(row.id) && typeof row.code === 'string') accountsById.set(row.id, row.code);
  }
  const totals = new Map<string, { debit: number; credit: number }>();
  for (const line of tables.journal_lines ?? []) {
    if (line.voidedAt != null) continue;
    const code = isUuid(line.accountId) ? accountsById.get(line.accountId) : undefined;
    if (!code) continue;
    const slot = totals.get(code) ?? { debit: 0, credit: 0 };
    const amount = Number(line.amount ?? 0);
    if (String(line.side) === 'debit') slot.debit += amount;
    else slot.credit += amount;
    totals.set(code, slot);
  }
  const lines = [...totals.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([code, slot]) => `${code}|${slot.debit.toFixed(2)}|${slot.credit.toFixed(2)}`);
  return sha256Hex(lines.join('\n'));
}

// CoreGuard Step 3: the backup validator and the Sentinel (CG-A01/A02/A03) share these definitions.
const INVOICE_DOC_TYPES = new Set<string>(AR_INVOICE_TYPES);

/** Golden restore helper: posted sales invoice totals from the archive tables. */
export function invoiceTotalsFromTables(tables: Record<string, Record<string, unknown>[]>): {
  count: number;
  total: number;
} {
  let count = 0;
  let total = 0;
  for (const row of tables.business_documents ?? []) {
    if (row.voidedAt != null) continue;
    if (!INVOICE_DOC_TYPES.has(String(row.documentType ?? ''))) continue;
    const amount = Number(row.total ?? 0);
    if (!Number.isFinite(amount)) continue;
    count += 1;
    total += amount;
  }
  return { count, total };
}

/** Golden restore helper: sum of qty on hand. */
export function stockOnHandFromTables(tables: Record<string, Record<string, unknown>[]>): number {
  let qty = 0;
  for (const row of tables.inventory_stock_levels ?? []) {
    const n = Number(row.qtyOnHand ?? 0);
    if (Number.isFinite(n)) qty += n;
  }
  return qty;
}

const AR_BALANCE_TYPES = new Set<string>(AR_BALANCE_TYPE_LIST);
const AP_BALANCE_TYPES = new Set<string>(AP_BALANCE_TYPE_LIST);
const NON_POSTED_STATUS = new Set<string>(NON_POSTED_STATUSES);

function money(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : Number.NaN;
}

function nearlyEqual(a: number, b: number, eps: number): boolean {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
}

function locationBucket(productId: unknown, locationId: unknown): string {
  return `${String(productId ?? '')}|${locationId == null || locationId === '' ? '' : String(locationId)}`;
}

function isPostedObligation(row: Record<string, unknown>): boolean {
  if (row.voidedAt != null) return false;
  if (row.postedAt == null || row.postedAt === '') return false;
  return !NON_POSTED_STATUS.has(String(row.status ?? '').toLowerCase());
}

function accountNet(
  tables: Record<string, Record<string, unknown>[]>,
  code: string,
): { present: boolean; debit: number; credit: number } {
  const ids = new Set<string>();
  for (const row of tables.accounts ?? []) {
    if (row.voidedAt != null) continue;
    if (String(row.code ?? '') === code && isUuid(row.id)) ids.add(row.id);
  }
  let debit = 0;
  let credit = 0;
  for (const line of tables.journal_lines ?? []) {
    if (line.voidedAt != null) continue;
    if (!isUuid(line.accountId) || !ids.has(line.accountId)) continue;
    const amount = money(line.amount);
    if (!Number.isFinite(amount)) continue;
    if (String(line.side) === 'debit') debit += amount;
    else if (String(line.side) === 'credit') credit += amount;
  }
  return { present: ids.size > 0, debit, credit };
}

/**
 * Restore integrity: qty on hand per product/location equals remaining cost-layer qty.
 * Empty inventory (no levels and no layers) passes.
 */
export function stockMatchesLayers(
  tables: Record<string, Record<string, unknown>[]>,
): { ok: true } | { ok: false; error: string } {
  const onHand = new Map<string, number>();
  for (const row of tables.inventory_stock_levels ?? []) {
    const productId = String(row.productId ?? '');
    if (!productId) {
      return { ok: false, error: 'This backup failed integrity checks (stock vs layers).' };
    }
    const key = locationBucket(productId, row.locationId);
    onHand.set(key, (onHand.get(key) ?? 0) + money(row.qtyOnHand));
  }
  const remaining = new Map<string, number>();
  for (const row of tables.inventory_cost_layers ?? []) {
    if (row.voidedAt != null) continue;
    const productId = String(row.productId ?? '');
    if (!productId) {
      return { ok: false, error: 'This backup failed integrity checks (stock vs layers).' };
    }
    const key = locationBucket(productId, row.locationId);
    remaining.set(key, (remaining.get(key) ?? 0) + money(row.qtyRemaining));
  }
  const keys = new Set([...onHand.keys(), ...remaining.keys()]);
  for (const key of keys) {
    const a = onHand.get(key) ?? 0;
    const b = remaining.get(key) ?? 0;
    if (!nearlyEqual(a, b, 0.00015)) {
      return { ok: false, error: 'This backup failed integrity checks (stock vs layers).' };
    }
  }
  return { ok: true };
}

/**
 * Restore integrity: posted AR/AP document balances match control accounts 1300/2100,
 * and paidAmount + balanceDue equals document total.
 */
export function arApMatchesDocuments(
  tables: Record<string, Record<string, unknown>[]>,
): { ok: true } | { ok: false; error: string } {
  const txnIds = new Set(
    (tables.transactions ?? [])
      .filter((row) => row.voidedAt == null)
      .map((row) => String(row.id ?? ''))
      .filter((id) => isUuid(id)),
  );
  let arDocs = 0;
  let apDocs = 0;
  for (const row of tables.business_documents ?? []) {
    if (!isPostedObligation(row)) continue;
    const kind = String(row.documentType ?? '');
    const isAr = AR_BALANCE_TYPES.has(kind);
    const isAp = AP_BALANCE_TYPES.has(kind);
    if (!isAr && !isAp) continue;
    if (!isUuid(row.transactionId) || !txnIds.has(row.transactionId)) {
      return { ok: false, error: 'This backup failed integrity checks (AR/AP vs documents).' };
    }
    const total = money(row.total);
    const paid = money(row.paidAmount);
    const due = money(row.balanceDue);
    if (!nearlyEqual(paid + due, total, 0.015)) {
      return { ok: false, error: 'This backup failed integrity checks (AR/AP vs documents).' };
    }
    if (isAr) arDocs += due;
    else apDocs += due;
  }
  const ar = accountNet(tables, '1300');
  const ap = accountNet(tables, '2100');
  const arGl = ar.debit - ar.credit;
  const apGl = ap.credit - ap.debit;
  if (!nearlyEqual(arDocs, ar.present || Math.abs(arDocs) > 0.015 ? arGl : 0, 0.015)) {
    return { ok: false, error: 'This backup failed integrity checks (AR/AP vs documents).' };
  }
  if (!nearlyEqual(apDocs, ap.present || Math.abs(apDocs) > 0.015 ? apGl : 0, 0.015)) {
    return { ok: false, error: 'This backup failed integrity checks (AR/AP vs documents).' };
  }
  return { ok: true };
}
