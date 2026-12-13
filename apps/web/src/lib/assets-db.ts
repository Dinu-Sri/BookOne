import 'server-only';
import { db, sql, withTenantContext } from '@bookone/db';
import { assetNow, depreciationFor, monthsToRun, type AssetMethod, type AssetState, type DepreciationStartRule } from '@/lib/assets';

/** Fixed assets, phase A (docs/ASSETS_MODULE_DESIGN.md): reads of the register (migration 078). Writes are in app/actions/assets.ts. */

type Row = Record<string, unknown>;
export async function rows<T = Row>(query: ReturnType<typeof sql>): Promise<T[]> {
  return (await db().execute(query)) as unknown as T[];
}
const n = (v: unknown) => (v == null ? 0 : Number(v));
const str = (v: unknown) => (v == null ? null : String(v));

export type AssetSettings = { depreciationStart: DepreciationStartRule; tagPrefix: string; verifyEveryMonths: number };

export async function assetSettings(tenantId: string): Promise<AssetSettings> {
  const [r] = await rows(sql`SELECT depreciation_start, tag_prefix, verify_every_months FROM asset_settings WHERE tenant_id = ${tenantId}::uuid`);
  return {
    depreciationStart: (r?.depreciation_start as DepreciationStartRule) ?? 'next_month',
    tagPrefix: String(r?.tag_prefix ?? 'AST'),
    verifyEveryMonths: r?.verify_every_months == null ? 12 : n(r.verify_every_months),
  };
}

export type AssetCategory = {
  id: string;
  name: string;
  kind: string;
  method: AssetMethod;
  lifeMonths: number | null;
  rateBp: number | null;
  cost: { id: string; code: string; name: string };
  accumulated: { id: string; code: string; name: string } | null;
  expense: { id: string; code: string; name: string } | null;
  disposal: { id: string; code: string; name: string };
  assets: number;
};

export async function assetCategories(tenantId: string): Promise<AssetCategory[]> {
  const found = await rows(sql`
    SELECT c.id, c.name, c.kind, c.method, c.life_months, c.rate_bp,
           ca.id AS cost_id, ca.code AS cost_code, ca.name AS cost_name,
           aa.id AS acc_id, aa.code AS acc_code, aa.name AS acc_name,
           ea.id AS exp_id, ea.code AS exp_code, ea.name AS exp_name,
           da.id AS dis_id, da.code AS dis_code, da.name AS dis_name,
           (SELECT count(*) FROM assets a WHERE a.category_id = c.id)::int AS assets
      FROM asset_categories c
      JOIN accounts ca ON ca.id = c.cost_account_id
      LEFT JOIN accounts aa ON aa.id = c.accumulated_account_id
      LEFT JOIN accounts ea ON ea.id = c.expense_account_id
      JOIN accounts da ON da.id = c.disposal_account_id
     WHERE c.tenant_id = ${tenantId}::uuid AND c.archived_at IS NULL
     ORDER BY c.name`);
  const acc = (id: unknown, code: unknown, name: unknown) => (id ? { id: String(id), code: String(code), name: String(name) } : null);
  return found.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    kind: String(r.kind),
    method: r.method as AssetMethod,
    lifeMonths: r.life_months == null ? null : n(r.life_months),
    rateBp: r.rate_bp == null ? null : n(r.rate_bp),
    cost: acc(r.cost_id, r.cost_code, r.cost_name)!,
    accumulated: acc(r.acc_id, r.acc_code, r.acc_name),
    expense: acc(r.exp_id, r.exp_code, r.exp_name),
    disposal: acc(r.dis_id, r.dis_code, r.dis_name)!,
    assets: n(r.assets),
  }));
}

export type AssetRow = {
  id: string;
  tag: string;
  name: string;
  categoryId: string;
  category: string;
  kind: string;
  quantity: number;
  acquiredOn: string;
  source: 'purchase' | 'opening' | 'in_books';
  sourceTransactionId: string | null;
  sourceDocument: string | null;
  status: 'active' | 'disposed';
  disposedOn: string | null;
  serialNumber: string | null;
  note: string | null;
  /** Phase B (migration 079): where it is and who has it. */
  brandId: string | null;
  brand: string | null;
  locationId: string | null;
  location: string | null;
  areaId: string | null;
  area: string | null;
  custodianPartyId: string | null;
  custodianDepartmentId: string | null;
  custodian: string | null;
  assignedOn: string | null;
  /** Signature state of the current assignment: none asked, waiting, or signed. */
  acceptance: 'none' | 'waiting' | 'signed';
  code: string | null;
  /** Phase C (migration 082): condition and the day it was last verified in a closed round. */
  condition: 'good' | 'damaged' | 'under_repair';
  lastVerifiedOn: string | null;
  state: AssetState;
  postedMonths: string[];
  hasHistory: boolean;
  now: ReturnType<typeof assetNow>;
};

/** Every asset of the company with its depreciation and disposals, oldest tag first. */
export async function assetRows(tenantId: string, filter: { id?: string } = {}): Promise<AssetRow[]> {
  const found = await rows(sql`
    SELECT a.*, c.name AS category, c.kind,
           bd.document_number AS source_document,
           br.name AS brand_name, lo.name AS location_name, ar.name AS area_name, COALESCE(pa.name, de.name) AS custodian_name,
           (SELECT ac.code FROM asset_codes ac WHERE ac.asset_id = a.id AND ac.retired_at IS NULL LIMIT 1) AS code,
           (SELECT CASE WHEN e.acceptance_id IS NULL THEN 'none' WHEN acc.accepted_at IS NULL THEN 'waiting' ELSE 'signed' END
              FROM asset_events e LEFT JOIN asset_acceptances acc ON acc.id = e.acceptance_id
             WHERE e.asset_id = a.id AND e.kind = 'assigned' ORDER BY e.created_at DESC LIMIT 1) AS acceptance,
           COALESCE((SELECT SUM(l.amount) FROM asset_depreciation_lines l WHERE l.asset_id = a.id), 0) AS depreciated,
           COALESCE((SELECT string_agg(l.month, ',' ORDER BY l.month) FROM asset_depreciation_lines l WHERE l.asset_id = a.id), '') AS months,
           COALESCE(d.units, 0) AS units_out, COALESCE(d.cost, 0) AS cost_out, COALESCE(d.acc, 0) AS acc_out, COALESCE(d.n, 0) AS disposals
      FROM assets a
      JOIN asset_categories c ON c.id = a.category_id
      LEFT JOIN business_documents bd ON bd.id = a.source_document_id
      LEFT JOIN brands br ON br.id = a.brand_id
      LEFT JOIN locations lo ON lo.id = a.location_id
      LEFT JOIN asset_areas ar ON ar.id = a.area_id
      LEFT JOIN parties pa ON pa.id = a.custodian_party_id
      LEFT JOIN asset_departments de ON de.id = a.custodian_department_id
      LEFT JOIN (SELECT asset_id, SUM(units) AS units, SUM(cost_removed) AS cost, SUM(accumulated_removed) AS acc, count(*) AS n
                   FROM asset_disposals GROUP BY asset_id) d ON d.asset_id = a.id
     WHERE a.tenant_id = ${tenantId}::uuid ${filter.id ? sql`AND a.id = ${filter.id}::uuid` : sql``}
     ORDER BY a.tag`);
  return found.map((r) => {
    const state: AssetState = {
      cost: n(r.cost),
      quantity: n(r.quantity),
      residual: n(r.residual),
      lifeMonths: r.life_months == null ? null : n(r.life_months),
      method: r.method as AssetMethod,
      rateBp: r.rate_bp == null ? null : n(r.rate_bp),
      startMonth: String(r.start_month),
      openingAccumulated: n(r.opening_accumulated),
      depreciatedThrough: str(r.depreciated_through),
      depreciated: n(r.depreciated),
      disposed: { units: n(r.units_out), cost: n(r.cost_out), accumulated: n(r.acc_out) },
    };
    const postedMonths = String(r.months || '').split(',').filter(Boolean);
    return {
      id: String(r.id),
      tag: String(r.tag),
      name: String(r.name),
      categoryId: String(r.category_id),
      category: String(r.category),
      kind: String(r.kind),
      quantity: n(r.quantity),
      acquiredOn: String(r.acquired_on),
      source: r.source as AssetRow['source'],
      sourceTransactionId: str(r.source_transaction_id),
      sourceDocument: str(r.source_document),
      status: r.status as AssetRow['status'],
      disposedOn: str(r.disposed_on),
      serialNumber: str(r.serial_number),
      note: str(r.note),
      brandId: str(r.brand_id),
      brand: str(r.brand_name),
      condition: ((r.condition as string) ?? 'good') as AssetRow['condition'],
      lastVerifiedOn: str(r.last_verified_on),
      locationId: str(r.location_id),
      location: str(r.location_name),
      areaId: str(r.area_id),
      area: str(r.area_name),
      custodianPartyId: str(r.custodian_party_id),
      custodianDepartmentId: str(r.custodian_department_id),
      custodian: str(r.custodian_name),
      assignedOn: str(r.assigned_on),
      acceptance: r.custodian_party_id || r.custodian_department_id ? ((r.acceptance as AssetRow['acceptance']) ?? 'none') : 'none',
      code: str(r.code),
      state,
      postedMonths,
      hasHistory: postedMonths.length > 0 || n(r.disposals) > 0,
      now: assetNow(state),
    };
  });
}

/** The depreciation of `month` for each asset in use, and the earliest month still to run before it. */
export function depreciationPlan(assets: AssetRow[], month: string) {
  const lines: Array<{ asset: AssetRow; amount: number }> = [];
  let earlier: { month: string; tag: string } | null = null;
  for (const a of assets) {
    if (a.status !== 'active') continue;
    const due = monthsToRun(a.state, new Set(a.postedMonths), month);
    const before = due.find((m) => m < month);
    if (before && (!earlier || before < earlier.month)) earlier = { month: before, tag: a.tag };
    if (!due.includes(month)) continue;
    const amount = depreciationFor(a.state, month);
    if (amount > 0) lines.push({ asset: a, amount });
  }
  return { lines, earlier };
}

/** Purchases and cash purchases that put money on an asset cost account, with what is not in the register yet. */
export async function purchasesToAdd(tenantId: string) {
  const found = await rows(sql`
    WITH cost_accounts AS (SELECT DISTINCT cost_account_id AS id FROM asset_categories WHERE tenant_id = ${tenantId}::uuid AND archived_at IS NULL),
    debits AS (
      SELECT je.transaction_id, jl.account_id, SUM(jl.amount) AS amount, MIN(je.entry_date) AS entry_date
        FROM journal_lines jl
        JOIN journal_entries je ON je.id = jl.journal_entry_id
        JOIN transactions t ON t.id = je.transaction_id
       WHERE jl.tenant_id = ${tenantId}::uuid AND jl.side = 'debit' AND jl.voided_at IS NULL AND je.voided_at IS NULL
         AND t.voided_at IS NULL AND t.reversed_by_transaction_id IS NULL AND t.reverses_transaction_id IS NULL
         AND jl.account_id IN (SELECT id FROM cost_accounts)
       GROUP BY 1, 2
    )
    SELECT d.transaction_id, d.account_id, a.code, a.name AS account_name, d.amount, d.entry_date,
           COALESCE((SELECT SUM(x.cost) FROM assets x JOIN asset_categories c ON c.id = x.category_id
                      WHERE x.source_transaction_id = d.transaction_id AND c.cost_account_id = d.account_id), 0) AS added,
           bd.id AS document_id, bd.document_number, bd.document_type, p.name AS party, t.description
      FROM debits d
      JOIN accounts a ON a.id = d.account_id
      JOIN transactions t ON t.id = d.transaction_id
      LEFT JOIN business_documents bd ON bd.transaction_id = d.transaction_id
      LEFT JOIN parties p ON p.id = bd.party_id
     WHERE NOT EXISTS (SELECT 1 FROM assets x WHERE x.source = 'opening' AND x.source_transaction_id = d.transaction_id)
     ORDER BY d.entry_date DESC`);
  return found
    .map((r) => ({
      transactionId: String(r.transaction_id),
      accountId: String(r.account_id),
      accountCode: String(r.code),
      accountName: String(r.account_name),
      date: String(r.entry_date).slice(0, 10),
      amount: n(r.amount),
      added: n(r.added),
      left: Math.round((n(r.amount) - n(r.added)) * 100) / 100,
      documentId: str(r.document_id),
      document: str(r.document_number),
      party: str(r.party),
      description: str(r.description),
    }))
    .filter((p) => p.left > 0);
}

/** AgentBridge port: read the register. It never adds, depreciates or disposes; a person does that in BookOne. */
export function webAssetPort() {
  return {
    async list(tenantId: string, filter: { status?: string }) {
      const all = await withTenantContext(tenantId, () => assetRows(tenantId));
      const items = all
        .filter((a) => !filter.status || filter.status === 'all' || a.status === filter.status)
        .slice(0, 500)
        .map((a) => ({
          tag: a.tag,
          name: a.name,
          category: a.category,
          acquiredOn: a.acquiredOn,
          units: a.now.units,
          costMinor: Math.round(a.now.cost * 100),
          accumulatedDepreciationMinor: Math.round(a.now.accumulated * 100),
          bookValueMinor: Math.round(a.now.bookValue * 100),
          status: a.status,
          disposedOn: a.disposedOn,
          brand: a.brand,
          location: a.location,
          area: a.area,
          custodian: a.custodian,
          lastDepreciatedMonth: a.postedMonths.at(-1) ?? a.state.depreciatedThrough,
          condition: a.condition,
          lastVerifiedOn: a.lastVerifiedOn,
        }));
      return { ok: true, items, note: 'A person adds, depreciates and disposes assets in BookOne (Fixed assets).' };
    },
    async verifications(tenantId: string, filter: { status?: string }) {
      const status = filter.status ?? 'open';
      const statuses = status === 'all' ? ['counting', 'review', 'closed', 'cancelled'] : status === 'open' ? ['counting', 'review'] : [status];
      return withTenantContext(tenantId, async () => {
        const rounds = await rows(sql`
          SELECT r.id, r.number, r.name, r.status, r.started_on, r.deadline, r.closed_on, r.approver_name, r.cancel_reason
            FROM asset_verification_rounds r
           WHERE r.tenant_id = ${tenantId}::uuid AND r.status = ANY(${`{${statuses.join(',')}}`}::text[])
           ORDER BY r.created_at DESC LIMIT 50`);
        const items = rounds.length
          ? await rows(sql`
              SELECT round_id, asset_id, COALESCE(tag, scanned_text) AS tag, name, result, decision, note
                FROM asset_verification_items WHERE round_id = ANY(${`{${rounds.map((r) => String(r.id)).join(',')}}`}::uuid[])`)
          : [];
        return {
          ok: true,
          rounds: rounds.map((r) => {
            const mine = items.filter((i) => String(i.round_id) === String(r.id));
            const assets = mine.filter((i) => i.asset_id);
            const by = (x: string | null) => assets.filter((i) => (i.result ?? null) === x).length;
            return {
              number: String(r.number),
              name: String(r.name),
              status: String(r.status),
              startedOn: String(r.started_on),
              deadline: str(r.deadline),
              closedOn: str(r.closed_on),
              approvedBy: str(r.approver_name),
              cancelReason: str(r.cancel_reason),
              counts: {
                assets: assets.length, found: by('found'), elsewhere: by('elsewhere'), damaged: by('damaged'), notFound: by('not_found'),
                notCounted: by(null), notOnList: mine.length - assets.length,
              },
              differences: mine
                .filter((i) => !i.asset_id || (i.result && i.result !== 'found'))
                .slice(0, 200)
                .map((i) => ({ tag: str(i.tag), name: str(i.name), result: i.asset_id ? str(i.result) : 'not_on_list', decision: str(i.decision), note: str(i.note) })),
            };
          }),
          note: 'Read only. A person counts, decides and closes verification rounds in BookOne (Fixed assets → Asset verification).',
        };
      });
    },
  };
}

/** An entry the asset register depends on is not reversed from the journal: depreciation, disposals, opening assets, or a purchase with assets. */
export async function assetReversalProblem(tenantId: string, transactionId: string): Promise<string | null> {
  const [r] = await rows(sql`
    SELECT (SELECT month FROM asset_depreciation_runs WHERE transaction_id = ${transactionId}::uuid LIMIT 1) AS run_month,
           (SELECT a.tag FROM asset_disposals d JOIN assets a ON a.id = d.asset_id WHERE d.transaction_id = ${transactionId}::uuid LIMIT 1) AS disposed,
           (SELECT string_agg(tag, ', ' ORDER BY tag) FROM assets WHERE tenant_id = ${tenantId}::uuid AND source_transaction_id = ${transactionId}::uuid) AS assets,
           (SELECT bool_or(source = 'opening') FROM assets WHERE tenant_id = ${tenantId}::uuid AND source_transaction_id = ${transactionId}::uuid) AS opening,
           (SELECT a.tag FROM asset_events e JOIN assets a ON a.id = e.asset_id WHERE e.transaction_id = ${transactionId}::uuid LIMIT 1) AS transferred`);
  if (!r) return null;
  if (r.transferred) return `This entry moved asset ${String(r.transferred)} to another brand. It stays as it is; move the asset back in Fixed assets instead.`;
  if (r.run_month) return `This is the depreciation of ${String(r.run_month)} from Fixed assets. It stays as it is; ask your accountant to correct depreciation with a new entry.`;
  if (r.disposed) return `This entry disposed of asset ${String(r.disposed)} in Fixed assets. It stays as it is; record a correction as a new entry.`;
  if (r.assets && r.opening) return `This is the opening entry of asset ${String(r.assets)}. Dispose of the asset in Fixed assets instead.`;
  if (r.assets) return `Assets ${String(r.assets)} in Fixed assets come from this purchase. Remove them from the register first (only possible before depreciation), then undo it.`;
  return null;
}

/**
 * What the books hold on an asset cost or accumulated depreciation account that the register does not: the books' balance
 * (debit for cost, credit for accumulated) less the register's cost or depreciation left after disposals, as CG-F01/F02 count it.
 */
export async function notInRegister(tenantId: string, accountId: string, kind: 'cost' | 'accumulated'): Promise<number> {
  const sign = kind === 'cost' ? sql`CASE WHEN jl.side = 'debit' THEN jl.amount ELSE -jl.amount END` : sql`CASE WHEN jl.side = 'credit' THEN jl.amount ELSE -jl.amount END`;
  const register =
    kind === 'cost'
      ? sql`SELECT COALESCE(SUM(a.cost - COALESCE((SELECT SUM(d.cost_removed) FROM asset_disposals d WHERE d.asset_id = a.id), 0)), 0)
              FROM assets a JOIN asset_categories c ON c.id = a.category_id
             WHERE a.tenant_id = ${tenantId}::uuid AND c.cost_account_id = ${accountId}::uuid`
      : sql`SELECT COALESCE(SUM(a.opening_accumulated
                 + COALESCE((SELECT SUM(l.amount) FROM asset_depreciation_lines l WHERE l.asset_id = a.id), 0)
                 - COALESCE((SELECT SUM(d.accumulated_removed) FROM asset_disposals d WHERE d.asset_id = a.id), 0)), 0)
              FROM assets a JOIN asset_categories c ON c.id = a.category_id
             WHERE a.tenant_id = ${tenantId}::uuid AND c.accumulated_account_id = ${accountId}::uuid`;
  const [r] = await rows(sql`
    SELECT (SELECT COALESCE(SUM(${sign}), 0)
              FROM journal_lines jl
              JOIN journal_entries je ON je.id = jl.journal_entry_id
              JOIN transactions t ON t.id = je.transaction_id
             WHERE jl.tenant_id = ${tenantId}::uuid AND jl.account_id = ${accountId}::uuid
               AND jl.voided_at IS NULL AND je.voided_at IS NULL AND t.voided_at IS NULL)
         - (${register}) AS room`);
  return n(r?.room);
}
