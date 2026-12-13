import 'server-only';
import { db, sql, withTenantContext } from '@bookone/db';
import {
  NO_RATIO_MESSAGE,
  apportionInputVat,
  claimableNet,
  ratioForPosting,
  trueUpInputVat,
  type InputVatUse,
  type RatioBasis,
  type RatioMethod,
} from '@bookone/accounting';

/**
 * Input VAT apportionment (docs/INPUT_VAT_APPORTIONMENT_DESIGN.md, migration 083, guard G20). Reads, the plan a purchase is
 * posted with, and the writes that run inside the purchase's own database transaction, so the claim and the entry commit
 * together. CoreGuard CG-T04 proves each entry claims what its row says; CG-T05 checks the year-end adjustment.
 */

type Row = Record<string, unknown>;
async function rows<T = Row>(query: ReturnType<typeof sql>): Promise<T[]> {
  return (await db().execute(query)) as unknown as T[];
}
const n = (v: unknown) => (v == null ? 0 : Number(v));
const cents = (v: number | string) => BigInt(Math.round(Number(v) * 100));
const money = (c: bigint) => (Number(c) / 100).toFixed(2);

export type InputVatSettings = {
  saved: boolean;
  enabled: boolean;
  ratioMethod: RatioMethod;
  provisionalRatioBp: number | null;
  deMinimis: number;
  blockedTo: 'cost' | 'account';
  blockedAccountCode: string | null;
  adjustmentAccountCode: string;
};

export const INPUT_VAT_DEFAULTS: InputVatSettings = {
  saved: false,
  enabled: false,
  ratioMethod: 'fixed',
  provisionalRatioBp: null,
  deMinimis: 0,
  blockedTo: 'cost',
  blockedAccountCode: null,
  adjustmentAccountCode: '6970',
};

export async function inputVatSettings(tenantId: string): Promise<InputVatSettings> {
  const [r] = await rows(sql`SELECT * FROM input_vat_settings WHERE tenant_id = ${tenantId}::uuid`);
  if (!r) return INPUT_VAT_DEFAULTS;
  return {
    saved: true,
    enabled: Boolean(r.enabled),
    ratioMethod: r.ratio_method === 'month_to_date' ? 'month_to_date' : 'fixed',
    provisionalRatioBp: r.provisional_ratio_bp == null ? null : n(r.provisional_ratio_bp),
    deMinimis: n(r.de_minimis),
    blockedTo: r.blocked_to === 'account' ? 'account' : 'cost',
    blockedAccountCode: (r.blocked_account_code as string | null) ?? null,
    adjustmentAccountCode: String(r.adjustment_account_code ?? '6970'),
  };
}

export async function saveInputVatSettings(tenantId: string, userId: string, s: Omit<InputVatSettings, 'saved'>): Promise<void> {
  await db().execute(sql`
    INSERT INTO input_vat_settings(tenant_id,enabled,ratio_method,provisional_ratio_bp,de_minimis,blocked_to,blocked_account_code,adjustment_account_code,updated_at,updated_by)
    VALUES (${tenantId}::uuid, ${s.enabled}, ${s.ratioMethod}, ${s.provisionalRatioBp}, ${s.deMinimis.toFixed(2)}, ${s.blockedTo},
            ${s.blockedTo === 'account' ? s.blockedAccountCode : null}, ${s.adjustmentAccountCode}, now(), ${userId}::uuid)
    ON CONFLICT (tenant_id) DO UPDATE SET enabled = EXCLUDED.enabled, ratio_method = EXCLUDED.ratio_method,
      provisional_ratio_bp = EXCLUDED.provisional_ratio_bp, de_minimis = EXCLUDED.de_minimis, blocked_to = EXCLUDED.blocked_to,
      blocked_account_code = EXCLUDED.blocked_account_code, adjustment_account_code = EXCLUDED.adjustment_account_code,
      updated_at = now(), updated_by = EXCLUDED.updated_by`);
}

const SALES_TYPES = ['sales_invoice', 'customer_invoice', 'pos_sale'];

/**
 * Supplies dated from `from` to `to` (inclusive): the net after line and header discounts, before VAT, of posted sales
 * documents less sales returns (design section 3). Taxable = lines whose product is not exempt (zero-rated exports count as
 * taxable); total = taxable + exempt. Documents whose entry was undone are left out.
 */
export async function suppliesBetween(tenantId: string, from: string, to: string): Promise<{ taxableCents: bigint; totalCents: bigint }> {
  const [r] = await rows(sql`
    WITH docs AS (
      SELECT bd.id, COALESCE(bd.discount_total, 0) AS discount, CASE WHEN bd.document_type = 'sales_return' THEN -1 ELSE 1 END AS sign
        FROM business_documents bd
        JOIN transactions t ON t.id = bd.transaction_id AND t.voided_at IS NULL
       WHERE bd.tenant_id = ${tenantId}::uuid AND bd.posted_at IS NOT NULL AND bd.voided_at IS NULL
         AND lower(bd.status) NOT IN ('draft', 'void', 'rejected', 'pending_approval')
         AND bd.document_type IN (${sql.join([...SALES_TYPES, 'sales_return'].map((t) => sql`${t}`), sql`, `)})
         AND bd.issue_date >= ${from} AND bd.issue_date <= ${to}
         AND NOT EXISTS (SELECT 1 FROM transactions r WHERE r.reverses_transaction_id = bd.transaction_id AND r.voided_at IS NULL)
    ),
    lines AS (
      SELECT l.document_id, l.line_total::numeric AS net, COALESCE(p.tax_status, '') <> 'exempt' AS taxable
        FROM business_document_lines l
        JOIN docs d ON d.id = l.document_id
        LEFT JOIN inventory_products p ON p.id = l.product_id
       WHERE l.voided_at IS NULL
    ),
    sums AS (SELECT document_id, SUM(net) AS s FROM lines GROUP BY document_id),
    shared AS (
      SELECT d.sign, x.taxable, round(GREATEST(0, x.net - d.discount * x.net / NULLIF(s.s, 0)), 2) AS net
        FROM lines x JOIN docs d ON d.id = x.document_id JOIN sums s ON s.document_id = x.document_id
    )
    SELECT COALESCE(SUM(sign * net) FILTER (WHERE taxable), 0) AS taxable, COALESCE(SUM(sign * net), 0) AS total FROM shared`);
  return { taxableCents: cents(n(r?.taxable)), totalCents: cents(n(r?.total)) };
}

export type ApportionmentPlan = {
  use: Exclude<InputVatUse, 'taxable'>;
  basis: RatioBasis;
  num: bigint;
  den: bigint;
  vatCents: bigint;
  claimable: bigint;
  blocked: bigint;
  claimableNet: bigint;
  blockedNet: bigint;
  blockedAccountCode: string | null;
};

export const STOCK_REFUSED =
  'VAT on stock items is claimed in full for now. Choose "Taxable sales" for a bill with stock items, or enter the stock on its own bill. Nothing is posted.';

/**
 * The claim a purchase is posted with, worked out inside its transaction. Null when all its VAT is claimed (taxable use, or no
 * VAT). A purchase return follows the original: its use and the share the original claimed (basis source_document).
 */
export async function planApportionment(input: {
  tenantId: string;
  use: InputVatUse;
  documentType: string;
  vatAmount: number;
  stdNet: number;
  issueDate: string;
  hasStock: boolean;
  source?: { documentId: string; transactionId: string | null } | null;
}): Promise<ApportionmentPlan | null> {
  const vatCents = cents(input.vatAmount);
  const settings = await inputVatSettings(input.tenantId);
  if (input.documentType === 'purchase_return' && input.source?.transactionId) {
    const [orig] = await rows(sql`
      SELECT use, vat_amount, claimable FROM input_vat_apportionments
       WHERE tenant_id = ${input.tenantId}::uuid AND transaction_id = ${input.source.transactionId}::uuid AND reversed_transaction_id IS NULL`);
    if (!orig || vatCents <= 0n) return null;
    const use = orig.use === 'exempt' ? 'exempt' : 'common';
    const num = cents(n(orig.claimable));
    const den = cents(n(orig.vat_amount));
    const share = use === 'exempt' || den <= 0n ? { claimable: 0n, blocked: vatCents } : apportionInputVat({ vatCents, use, num, den });
    const net = claimableNet(cents(input.stdNet), share.claimable, vatCents);
    return {
      use,
      basis: use === 'exempt' ? 'none' : 'source_document',
      num: use === 'exempt' ? 0n : num,
      den: use === 'exempt' ? 1n : den,
      vatCents,
      ...share,
      claimableNet: net.claimable,
      blockedNet: net.blocked,
      blockedAccountCode: settings.blockedTo === 'account' ? settings.blockedAccountCode : null,
    };
  }
  if (input.use === 'taxable' || vatCents <= 0n) return null;
  if (!settings.enabled) throw new Error('VAT on shared costs is off for this company. Turn it on in Company → Sales, or choose "Taxable sales". Nothing is posted.');
  if (input.hasStock) throw new Error(STOCK_REFUSED);

  let ratio: { num: bigint; den: bigint; basis: RatioBasis };
  if (input.use === 'exempt') ratio = { num: 0n, den: 1n, basis: 'none' };
  else {
    const month = input.issueDate.slice(0, 7);
    const deMinimis = cents(settings.deMinimis);
    if (deMinimis > 0n) {
      const [m] = await rows(sql`
        SELECT COALESCE(SUM(vat_amount), 0) AS vat FROM input_vat_apportionments
         WHERE tenant_id = ${input.tenantId}::uuid AND month = ${month} AND use = 'common' AND reversed_transaction_id IS NULL`);
      if (cents(n(m?.vat)) + vatCents < deMinimis) ratio = { num: 1n, den: 1n, basis: 'de_minimis' };
    }
    ratio ??= await (async () => {
      const s = settings.ratioMethod === 'month_to_date' ? await suppliesBetween(input.tenantId, `${month}-01`, input.issueDate) : { taxableCents: 0n, totalCents: 0n };
      return ratioForPosting({ method: settings.ratioMethod, monthTaxableCents: s.taxableCents, monthTotalCents: s.totalCents, provisionalBp: settings.provisionalRatioBp });
    })();
  }
  const share = ratio.basis === 'de_minimis' ? { claimable: vatCents, blocked: 0n } : apportionInputVat({ vatCents, use: input.use, num: ratio.num, den: ratio.den });
  const net = claimableNet(cents(input.stdNet), share.claimable, vatCents);
  return {
    use: input.use,
    ...ratio,
    vatCents,
    ...share,
    claimableNet: net.claimable,
    blockedNet: net.blocked,
    blockedAccountCode: settings.blockedTo === 'account' ? settings.blockedAccountCode : null,
  };
}

export async function recordApportionment(input: {
  tenantId: string;
  userId: string;
  documentId: string;
  transactionId: string;
  issueDate: string;
  plan: ApportionmentPlan;
}): Promise<void> {
  const p = input.plan;
  await db().execute(sql`
    INSERT INTO input_vat_apportionments(tenant_id,document_id,transaction_id,month,use,basis,ratio_num,ratio_den,vat_amount,claimable,blocked,claimable_net,blocked_net,created_by)
    VALUES (${input.tenantId}::uuid, ${input.documentId}::uuid, ${input.transactionId}::uuid, ${input.issueDate.slice(0, 7)}, ${p.use}, ${p.basis},
            ${p.num.toString()}::bigint, ${p.den.toString()}::bigint, ${money(p.vatCents)}, ${money(p.claimable)}, ${money(p.blocked)},
            ${money(p.claimableNet)}, ${money(p.blockedNet)}, ${input.userId}::uuid)`);
}

/** After an entry is undone: its apportionment or year-end adjustment records the undo (guard G20 allows this once). */
export async function markInputVatReversed(tenantId: string, transactionId: string, reversalTransactionId: string): Promise<void> {
  await db().execute(sql`
    UPDATE input_vat_apportionments SET reversed_transaction_id = ${reversalTransactionId}::uuid
     WHERE tenant_id = ${tenantId}::uuid AND transaction_id = ${transactionId}::uuid AND reversed_transaction_id IS NULL`);
  await db().execute(sql`
    UPDATE input_vat_true_ups SET reversed_transaction_id = ${reversalTransactionId}::uuid
     WHERE tenant_id = ${tenantId}::uuid AND transaction_id = ${transactionId}::uuid AND reversed_transaction_id IS NULL`);
}

/** A purchase return of an apportioned purchase must be undone first: undoing the purchase alone would leave the return claiming its share. */
export async function inputVatReversalProblem(tenantId: string, transactionId: string): Promise<string | null> {
  const [r] = await rows(sql`
    SELECT 1 FROM input_vat_apportionments ret
      JOIN business_documents rd ON rd.id = ret.document_id AND rd.document_type = 'purchase_return'
      JOIN business_documents od ON od.id = rd.source_document_id AND od.transaction_id = ${transactionId}::uuid
     WHERE ret.tenant_id = ${tenantId}::uuid AND ret.reversed_transaction_id IS NULL LIMIT 1`);
  return r ? 'A purchase return took back part of the VAT claimed on this purchase. Undo the return first.' : null;
}

// ---------- Reads for Purchase → Input VAT, the VAT summary and AgentBridge ----------

export type ApportionmentRow = {
  id: string;
  documentId: string;
  documentNumber: string;
  documentType: string;
  issueDate: string;
  partyName: string;
  month: string;
  use: 'exempt' | 'common';
  basis: RatioBasis;
  num: string;
  den: string;
  vat: number;
  claimable: number;
  blocked: number;
  reversed: boolean;
};

export async function listApportionments(tenantId: string, filter: { month?: string; from?: string; to?: string } = {}): Promise<ApportionmentRow[]> {
  const found = await rows(sql`
    SELECT r.id, r.document_id, bd.document_number, bd.document_type, bd.issue_date, COALESCE(p.name, '') AS party_name, r.month, r.use, r.basis,
           r.ratio_num, r.ratio_den, r.vat_amount, r.claimable, r.blocked, r.reversed_transaction_id IS NOT NULL AS reversed
      FROM input_vat_apportionments r
      JOIN business_documents bd ON bd.id = r.document_id
      LEFT JOIN parties p ON p.id = bd.party_id
     WHERE r.tenant_id = ${tenantId}::uuid
       ${filter.month ? sql`AND r.month = ${filter.month}` : sql``}
       ${filter.from ? sql`AND r.month >= ${filter.from.slice(0, 7)}` : sql``}
       ${filter.to ? sql`AND r.month <= ${filter.to.slice(0, 7)}` : sql``}
     ORDER BY bd.issue_date DESC, bd.document_number DESC`);
  return found.map((r) => ({
    id: String(r.id),
    documentId: String(r.document_id),
    documentNumber: String(r.document_number ?? ''),
    documentType: String(r.document_type),
    issueDate: String(r.issue_date),
    partyName: String(r.party_name),
    month: String(r.month),
    use: r.use === 'exempt' ? 'exempt' : 'common',
    basis: String(r.basis) as RatioBasis,
    num: String(r.ratio_num),
    den: String(r.ratio_den),
    // A return takes VAT back: shown negative so months add up.
    vat: (r.document_type === 'purchase_return' ? -1 : 1) * n(r.vat_amount),
    claimable: (r.document_type === 'purchase_return' ? -1 : 1) * n(r.claimable),
    blocked: (r.document_type === 'purchase_return' ? -1 : 1) * n(r.blocked),
    reversed: Boolean(r.reversed),
  }));
}

export type MonthSummary = { month: string; vat: number; claimed: number; notClaimed: number; commonVat: number; commonClaimed: number; documents: number };

export function summariseByMonth(list: readonly ApportionmentRow[]): MonthSummary[] {
  const by = new Map<string, MonthSummary>();
  for (const r of list) {
    if (r.reversed) continue;
    const m = by.get(r.month) ?? { month: r.month, vat: 0, claimed: 0, notClaimed: 0, commonVat: 0, commonClaimed: 0, documents: 0 };
    m.vat += r.vat;
    m.claimed += r.claimable;
    m.notClaimed += r.blocked;
    if (r.use === 'common') {
      m.commonVat += r.vat;
      m.commonClaimed += r.claimable;
    }
    m.documents += 1;
    by.set(r.month, m);
  }
  const round = (v: number) => Math.round(v * 100) / 100;
  return [...by.values()]
    .map((m) => ({ ...m, vat: round(m.vat), claimed: round(m.claimed), notClaimed: round(m.notClaimed), commonVat: round(m.commonVat), commonClaimed: round(m.commonClaimed) }))
    .sort((a, b) => b.month.localeCompare(a.month));
}

/** VAT summary: input VAT not claimed (added to cost) for documents dated in the range. */
export async function notClaimableBetween(tenantId: string, from: string, to: string): Promise<number> {
  const [r] = await rows(sql`
    SELECT COALESCE(SUM(CASE WHEN bd.document_type = 'purchase_return' THEN -r.blocked ELSE r.blocked END), 0) AS blocked
      FROM input_vat_apportionments r JOIN business_documents bd ON bd.id = r.document_id
     WHERE r.tenant_id = ${tenantId}::uuid AND r.reversed_transaction_id IS NULL AND bd.issue_date >= ${from} AND bd.issue_date <= ${to}`);
  return Math.round(n(r?.blocked) * 100) / 100;
}

export type TrueUpPlan = {
  yearStart: string;
  yearEnd: string;
  taxableSupplies: number;
  totalSupplies: number;
  commonVat: number;
  claimed: number;
  entitlement: number;
  adjustment: number;
};

/** The year-end adjustment as the server works it out: the year's common VAT and claims from the rows, supplies from the sales. */
export async function planTrueUp(tenantId: string, yearStart: string, yearEnd: string): Promise<TrueUpPlan> {
  const [c] = await rows(sql`
    SELECT COALESCE(SUM(CASE WHEN bd.document_type = 'purchase_return' THEN -r.vat_amount ELSE r.vat_amount END), 0) AS vat,
           COALESCE(SUM(CASE WHEN bd.document_type = 'purchase_return' THEN -r.claimable ELSE r.claimable END), 0) AS claimed
      FROM input_vat_apportionments r JOIN business_documents bd ON bd.id = r.document_id
     WHERE r.tenant_id = ${tenantId}::uuid AND r.use = 'common' AND r.reversed_transaction_id IS NULL
       AND r.month BETWEEN ${yearStart.slice(0, 7)} AND ${yearEnd.slice(0, 7)}`);
  const s = await suppliesBetween(tenantId, yearStart, yearEnd);
  const commonVat = cents(n(c?.vat));
  const claimed = cents(n(c?.claimed));
  const t = s.totalCents > 0n && commonVat >= 0n ? trueUpInputVat({ commonVatCents: commonVat, claimedCents: claimed, taxableCents: s.taxableCents, totalCents: s.totalCents }) : null;
  return {
    yearStart,
    yearEnd,
    taxableSupplies: Number(s.taxableCents) / 100,
    totalSupplies: Number(s.totalCents) / 100,
    commonVat: Number(commonVat) / 100,
    claimed: Number(claimed) / 100,
    entitlement: t ? Number(t.entitlement) / 100 : 0,
    adjustment: t ? Number(t.adjustment) / 100 : 0,
  };
}

export type TrueUpRow = TrueUpPlan & { id: string; transactionId: string | null; reversed: boolean; accountCode: string; createdAt: string };

export async function listTrueUps(tenantId: string): Promise<TrueUpRow[]> {
  const found = await rows(sql`SELECT * FROM input_vat_true_ups WHERE tenant_id = ${tenantId}::uuid ORDER BY year_end DESC, created_at DESC`);
  return found.map((r) => ({
    id: String(r.id),
    yearStart: String(r.year_start),
    yearEnd: String(r.year_end),
    taxableSupplies: n(r.taxable_supplies),
    totalSupplies: n(r.total_supplies),
    commonVat: n(r.common_vat),
    claimed: n(r.claimed),
    entitlement: n(r.entitlement),
    adjustment: n(r.adjustment),
    transactionId: (r.transaction_id as string | null) ?? null,
    reversed: r.reversed_transaction_id != null,
    accountCode: String(r.adjustment_account_code),
    createdAt: String(r.created_at),
  }));
}

export { NO_RATIO_MESSAGE };

const minor = (v: number) => Math.round(v * 100);

/** AgentBridge list_input_vat (design section 9): read only, amounts in cents (`*Minor`). */
export function webInputVatPort() {
  return {
    async list(tenantId: string, filter: { month?: string }) {
      return withTenantContext(tenantId, async () => {
        const [settings, docs, trueUps] = await Promise.all([inputVatSettings(tenantId), listApportionments(tenantId, filter.month ? { month: filter.month } : {}), listTrueUps(tenantId)]);
        return {
          ok: true,
          settings: {
            enabled: settings.enabled,
            ratioMethod: settings.ratioMethod,
            provisionalRatioBp: settings.provisionalRatioBp,
            deMinimisMinor: minor(settings.deMinimis),
            blockedTo: settings.blockedTo,
            adjustmentAccountCode: settings.adjustmentAccountCode,
          },
          months: summariseByMonth(docs).map((m) => ({
            month: m.month,
            documents: m.documents,
            vatMinor: minor(m.vat),
            claimedMinor: minor(m.claimed),
            notClaimedMinor: minor(m.notClaimed),
          })),
          documents: docs.slice(0, 500).map((d) => ({
            document: d.documentNumber,
            documentType: d.documentType,
            date: d.issueDate,
            supplier: d.partyName,
            use: d.use,
            ratio: { num: d.num, den: d.den, basis: d.basis },
            vatMinor: minor(d.vat),
            claimedMinor: minor(d.claimable),
            notClaimedMinor: minor(d.blocked),
            undone: d.reversed,
          })),
          yearEndAdjustments: trueUps.map((t) => ({
            yearStart: t.yearStart,
            yearEnd: t.yearEnd,
            taxableSuppliesMinor: minor(t.taxableSupplies),
            totalSuppliesMinor: minor(t.totalSupplies),
            claimedMinor: minor(t.claimed),
            entitlementMinor: minor(t.entitlement),
            adjustmentMinor: minor(t.adjustment),
            undone: t.reversed,
          })),
          note: 'Read only. The claim is made when a person posts each purchase; a person posts the year-end adjustment in Purchase → Input VAT.',
        };
      });
    },
  };
}
