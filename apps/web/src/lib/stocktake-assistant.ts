import 'server-only';
import { db, sql, withTenantContext } from '@bookone/db';
import { DEFAULT_PLACE, NO_LOCATION, lineOutcome, summarise, type StocktakeLineInput } from '@/lib/stocktake';
import { dueState } from '@/lib/stocktake-schedule';

/**
 * AgentBridge stocktake read tools (docs/STOCKTAKE_DESIGN.md section 14), behind the opt-in stocktake_read ability.
 * Read only, the caller's company only (tenant context on every query). Assistants never start, count, approve, post or undo.
 */

type Row = Record<string, string | number | boolean | null>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATES = ['counting', 'in_review', 'awaiting_posting', 'posted', 'closed', 'cancelled', 'reversed'];
const NOTE = 'A person starts, counts, approves, posts or undoes stocktakes in BookOne (Inventory > Stocktakes).';

async function rows<T = Row>(query: ReturnType<typeof sql>): Promise<T[]> {
  return (await db().execute(query)) as unknown as T[];
}

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo' }).format(new Date());

async function linesOf(tenantId: string, sessionId: string): Promise<(StocktakeLineInput & { excludeReason: string | null })[]> {
  const lines = await rows<Row>(sql`
    SELECT x.id, x.source, x.resolution, x.exclude_reason, x.current_baseline, x.found_description, p.name AS product_name, p.sku,
           b.expected_qty::text AS expected_qty, b.unit_cost_estimate::text AS unit_cost
      FROM stocktake_lines x
      LEFT JOIN inventory_products p ON p.id = x.product_id
      JOIN stocktake_baselines b ON b.line_id = x.id AND b.revision = x.current_baseline
     WHERE x.session_id = ${sessionId}::uuid AND x.tenant_id = ${tenantId}::uuid
     ORDER BY coalesce(p.name, x.found_description), p.sku`);
  const attempts = await rows<Row>(sql`
    SELECT a.line_id, a.baseline_revision, a.qty_good::text AS qty_good, a.qty_damaged::text AS qty_damaged, a.observed_at::text AS observed_at
      FROM stocktake_count_attempts a JOIN stocktake_lines x ON x.id = a.line_id
     WHERE x.session_id = ${sessionId}::uuid AND a.tenant_id = ${tenantId}::uuid`);
  const byLine = new Map<string, StocktakeLineInput['attempts']>();
  for (const a of attempts) {
    const list = byLine.get(String(a.line_id)) ?? [];
    list.push({ baselineRevision: Number(a.baseline_revision), qtyGood: String(a.qty_good), qtyDamaged: String(a.qty_damaged), observedAt: String(a.observed_at) });
    byLine.set(String(a.line_id), list);
  }
  return lines.map((l) => ({
    id: String(l.id),
    productName: l.product_name ? String(l.product_name) : null,
    sku: l.sku ? String(l.sku) : null,
    foundDescription: l.found_description ? String(l.found_description) : null,
    source: l.source === 'found' ? 'found' : 'expected',
    resolution: l.resolution === 'excluded' ? 'excluded' : 'open',
    excludeReason: l.exclude_reason ? String(l.exclude_reason) : null,
    currentBaseline: Number(l.current_baseline),
    expectedQty: String(l.expected_qty),
    unitCostEstimate: String(l.unit_cost ?? '0'),
    attempts: byLine.get(String(l.id)) ?? [],
  }));
}

async function session(tenantId: string, id: string) {
  const [s] = await rows<Row>(sql`
    SELECT s.id, s.reference, s.count_type, s.state, s.accounting_date, s.scope, s.reversal_reason, s.cancel_reason,
           s.posted_at::text AS posted_at, s.reversed_at::text AS reversed_at, coalesce(l.name, ${DEFAULT_PLACE}) AS location, c.reference AS campaign
      FROM stocktake_sessions s LEFT JOIN locations l ON l.id = s.location_id LEFT JOIN stocktake_campaigns c ON c.id = s.campaign_id
     WHERE s.id = ${id}::uuid AND s.tenant_id = ${tenantId}::uuid`);
  return s ?? null;
}

const notFound = { ok: false, code: 'NOT_FOUND', error: 'No stocktake with this id in this company. Use list_stocktakes for ids.' };

export function webStocktakePort() {
  return {
    async list(tenantId: string, filter: { state?: string }) {
      if (filter.state === 'scheduled') {
        const list = await withTenantContext(tenantId, () =>
          rows<Row>(sql`
            SELECT s.id, s.name, s.location_ids, s.count_type, c.name AS category, s.repeat_every, s.next_due, s.remind_days, s.active
              FROM stocktake_schedules s LEFT JOIN inventory_product_categories c ON c.id = s.category_id
             WHERE s.tenant_id = ${tenantId}::uuid ORDER BY s.active DESC, s.next_due NULLS LAST LIMIT 100`),
        );
        const places = await withTenantContext(tenantId, () => rows<Row>(sql`SELECT id, name FROM locations WHERE tenant_id = ${tenantId}::uuid`));
        const nameOf = new Map(places.map((p) => [String(p.id), String(p.name)]));
        const now = today();
        return {
          ok: true,
          items: list.map((s) => {
            const ids = (typeof s.location_ids === 'string' ? JSON.parse(s.location_ids) : s.location_ids) as string[];
            return {
              id: String(s.id),
              name: String(s.name),
              locations: (Array.isArray(ids) ? ids : []).map((i) => (i === NO_LOCATION ? DEFAULT_PLACE : (nameOf.get(String(i)) ?? 'Removed location'))),
              count: s.count_type === 'category' ? `Category: ${String(s.category ?? '')}` : 'Full count',
              repeat: String(s.repeat_every),
              nextDue: s.active ? (s.next_due ? String(s.next_due) : null) : null,
              status: s.active && s.next_due ? dueState(String(s.next_due), Number(s.remind_days), now) : 'stopped',
            };
          }),
          note: NOTE,
        };
      }
      const state = filter.state && filter.state !== 'open' ? filter.state : null;
      const list = await withTenantContext(tenantId, () =>
        rows<Row>(sql`
          SELECT s.id, s.reference, s.count_type, s.state, s.accounting_date, coalesce(l.name, ${DEFAULT_PLACE}) AS location, c.reference AS campaign,
                 (SELECT count(*) FROM stocktake_lines x WHERE x.session_id = s.id)::int AS lines
            FROM stocktake_sessions s LEFT JOIN locations l ON l.id = s.location_id LEFT JOIN stocktake_campaigns c ON c.id = s.campaign_id
           WHERE s.tenant_id = ${tenantId}::uuid
             AND (${filter.state === 'open'} = false OR s.state IN ('counting', 'in_review'))
             AND (${state}::text IS NULL OR s.state = ${state})
           ORDER BY s.created_at DESC LIMIT 100`),
      );
      return {
        ok: true,
        items: list.map((s) => ({
          id: String(s.id),
          reference: String(s.reference),
          location: String(s.location),
          countDate: String(s.accounting_date),
          state: STATES.includes(String(s.state)) ? String(s.state) : 'unknown',
          lines: Number(s.lines),
          campaign: s.campaign ? String(s.campaign) : null,
        })),
        note: NOTE,
      };
    },

    async summary(tenantId: string, stocktakeId: string) {
      if (!UUID.test(stocktakeId)) return notFound;
      return withTenantContext(tenantId, async () => {
        const s = await session(tenantId, stocktakeId);
        if (!s) return notFound;
        const sum = summarise(await linesOf(tenantId, stocktakeId));
        const docs = await rows<Row>(sql`
          SELECT d.document_number, p.purpose FROM stocktake_postings p JOIN inventory_stock_docs d ON d.id = p.stock_doc_id
           WHERE p.session_id = ${stocktakeId}::uuid AND p.tenant_id = ${tenantId}::uuid ORDER BY p.created_at, d.document_number`);
        const scope = (typeof s.scope === 'string' ? JSON.parse(s.scope) : s.scope) as { categoryName?: string } | null;
        return {
          ok: true,
          id: String(s.id),
          reference: String(s.reference),
          state: String(s.state),
          location: String(s.location),
          countDate: String(s.accounting_date),
          count: scope?.categoryName ? `Category: ${scope.categoryName}` : String(s.count_type),
          campaign: s.campaign ? String(s.campaign) : null,
          lines: sum.lines,
          notCountedYet: sum.toCount,
          matched: sum.matched,
          differences: sum.differences,
          countedZero: sum.zeroCounts,
          leftOut: sum.excluded,
          estimatedDifferenceValue: sum.differenceValue,
          postedAt: s.posted_at ? String(s.posted_at) : null,
          undoneAt: s.reversed_at ? String(s.reversed_at) : null,
          undoReason: s.reversal_reason ? String(s.reversal_reason) : null,
          cancelReason: s.cancel_reason ? String(s.cancel_reason) : null,
          documents: docs.map((d) => ({ number: String(d.document_number), purpose: String(d.purpose) })),
          note: NOTE,
        };
      });
    },

    async exceptions(tenantId: string, stocktakeId: string) {
      if (!UUID.test(stocktakeId)) return notFound;
      return withTenantContext(tenantId, async () => {
        const s = await session(tenantId, stocktakeId);
        if (!s) return notFound;
        const items = (await linesOf(tenantId, stocktakeId))
          .map((l) => ({ l, o: lineOutcome(l) }))
          .filter(({ o }) => o.status !== 'matched' || o.zeroCount)
          .map(({ l, o }) => ({
            item: l.productName || l.foundDescription || l.sku || 'Item',
            sku: l.sku,
            found: l.source === 'found',
            issue: o.status === 'to_count' ? 'not_counted' : o.status === 'excluded' ? 'left_out' : o.zeroCount ? 'counted_zero' : 'difference',
            expected: o.expected,
            good: o.saleable,
            damaged: o.damaged,
            difference: o.difference,
            estimatedValue: o.differenceValue,
            recounts: l.currentBaseline - 1,
            leftOutReason: l.excludeReason,
          }));
        return { ok: true, reference: String(s.reference), state: String(s.state), items, note: NOTE };
      });
    },
  };
}
