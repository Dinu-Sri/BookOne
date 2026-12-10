import { randomUUID } from 'node:crypto';
import { buildStockAdjustmentPosting, type PostingLine } from '@bookone/accounting';
import { db, inventoryStockDocLines, inventoryStockDocs, sql } from '@bookone/db';
import { childKey, postOperation, recordCostConsumption, recordMovements, reverseOperation } from '@bookone/ledger-core';
import { consumeCostLayers, lockProductStock, receiveCostLayer, syncFifoMasterCost, transferCostLayers } from '@/lib/inventory-costing';
import { ledgerLines } from '@/lib/ledger-lines';
import { applyQtyDelta, lockLocationsForUpdate, lockTransferStock } from '@/lib/stock-moves';
import {
  DEFAULT_PLACE,
  lineOutcome,
  parseNrvUnit,
  postingBlockers,
  postingPlan,
  quarantineName,
  type StocktakeLineInput,
} from '@/lib/stocktake';

/**
 * Stocktake Release B (docs/STOCKTAKE_DESIGN.md 11.2): post a handed-over count. One operation writes
 *  1. ADJ at the counted place: shortage at FIFO (or average) cost Dr shortage / Cr inventory; surplus at the baseline estimate Dr inventory / Cr surplus;
 *  2. TRF of the damaged quantity to the place's quarantine ("<place> · Damaged") at cost, no journal;
 *  3. WDN at quarantine (FIFO only) when the value per unit is below cost: the lots leave at cost and come back at that value, Dr write-down / Cr inventory.
 * The stock and lot writers are the ones stock documents use (inventory-costing, stock-moves); the journal goes through ledger-core.
 * CoreGuard: G14/G15 in the database, CG-I08 compares the documents with the count; CG-I01/02/03/06 stay silent.
 */

type Row = Record<string, string | number | boolean | null>;
const rows = async <T = Row>(query: ReturnType<typeof sql>) => (await db().execute(query)) as unknown as T[];

export type PostingAccounts = { shortage: string; surplus: string; writeDown: string };

export type PostingLineInput = StocktakeLineInput & { productId: string | null; inventoryAccountCode: string; productCost: string; counters: string[] };

export async function loadPostingLines(tenantId: string, sessionId: string): Promise<PostingLineInput[]> {
  const lines = await rows<Row>(sql`
    SELECT x.id, x.product_id, x.source, x.resolution, x.current_baseline, x.found_description, p.name AS product_name, p.sku,
           coalesce(p.inventory_account_code, '5100') AS inv_acct, coalesce(p.unit_cost, 0)::text AS product_cost,
           b.expected_qty::text AS expected_qty, b.unit_cost_estimate::text AS unit_cost
      FROM stocktake_lines x
      LEFT JOIN inventory_products p ON p.id = x.product_id
      JOIN stocktake_baselines b ON b.line_id = x.id AND b.revision = x.current_baseline
     WHERE x.session_id = ${sessionId}::uuid AND x.tenant_id = ${tenantId}::uuid
     ORDER BY x.source, coalesce(p.name, x.found_description), p.sku`);
  const attempts = await rows<Row>(sql`
    SELECT a.line_id, a.baseline_revision, a.qty_good::text AS qty_good, a.qty_damaged::text AS qty_damaged, a.observed_at::text AS observed_at,
           a.counted_by::text AS counted_by
      FROM stocktake_count_attempts a JOIN stocktake_lines x ON x.id = a.line_id
     WHERE x.session_id = ${sessionId}::uuid AND a.tenant_id = ${tenantId}::uuid`);
  return lines.map((l) => {
    const mine = attempts.filter((a) => a.line_id === l.id);
    return {
      id: String(l.id),
      productId: l.product_id ? String(l.product_id) : null,
      productName: l.product_name ? String(l.product_name) : null,
      sku: l.sku ? String(l.sku) : null,
      foundDescription: l.found_description ? String(l.found_description) : null,
      source: l.source === 'found' ? 'found' : 'expected',
      resolution: l.resolution === 'excluded' ? 'excluded' : 'open',
      currentBaseline: Number(l.current_baseline),
      expectedQty: String(l.expected_qty),
      unitCostEstimate: String(l.unit_cost ?? '0'),
      inventoryAccountCode: String(l.inv_acct || '5100'),
      productCost: String(l.product_cost ?? '0'),
      attempts: mine.map((a) => ({
        baselineRevision: Number(a.baseline_revision),
        qtyGood: String(a.qty_good),
        qtyDamaged: String(a.qty_damaged),
        observedAt: String(a.observed_at),
      })),
      counters: [...new Set(mine.map((a) => (a.counted_by ? String(a.counted_by) : '')).filter(Boolean))],
    };
  });
}

async function account(tenantId: string, code: string, allowed: string[], what: string) {
  const [a] = await rows<Row>(sql`
    SELECT id, code, type FROM accounts WHERE tenant_id = ${tenantId}::uuid AND code = ${code} AND voided_at IS NULL LIMIT 1`);
  if (!a) throw new Error(`Account ${code} was not found. Choose the ${what} account.`);
  if (!allowed.includes(String(a.type))) throw new Error(`Account ${code} cannot take the ${what}: choose ${allowed.join(' or ')} account.`);
}

async function quarantineFor(tenantId: string, placeId: string | null): Promise<string> {
  const [found] = await rows<Row>(sql`
    SELECT id FROM locations
     WHERE tenant_id = ${tenantId}::uuid AND location_type = 'quarantine' AND voided_at IS NULL
       AND quarantine_for_location_id IS NOT DISTINCT FROM ${placeId}::uuid LIMIT 1`);
  if (found) return String(found.id);
  const [place] = placeId ? await rows<Row>(sql`SELECT name, brand_id FROM locations WHERE id = ${placeId}::uuid`) : [];
  const [made] = await rows<Row>(sql`
    INSERT INTO locations(tenant_id, brand_id, name, location_type, quarantine_for_location_id)
    VALUES (${tenantId}::uuid, ${place?.brand_id ?? null}::uuid, ${quarantineName(place ? String(place.name) : null)}, 'quarantine', ${placeId}::uuid)
    RETURNING id`);
  return String(made!.id);
}

async function nextNumber(tenantId: string, docType: string, prefix: string, date: string): Promise<string> {
  const [n] = await rows<Row>(sql`
    SELECT count(*)::int AS n FROM inventory_stock_docs WHERE tenant_id = ${tenantId}::uuid AND doc_type = ${docType} AND voided_at IS NULL`);
  return `${prefix}-${date.replace(/-/g, '')}-${String(Number(n?.n ?? 0) + 1).padStart(4, '0')}`;
}

const money = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

export type PostResult = { adjustment: string | null; transfer: string | null; writeDown: string | null; ownCount: boolean };

/** Runs inside the caller's tenant context and operation. The caller checked the approve permission. */
export async function postCountedStocktake(input: {
  tenantId: string;
  user: { id: string; jobSlug?: string | null; role?: string | null };
  isOwner: boolean;
  sessionId: string;
  expectedVersion: number;
  accounts: PostingAccounts;
  writeDowns: { lineId: string; nrvUnit: string }[];
  settings: { costingMethod: string; negativeStockPolicy: string };
}): Promise<PostResult> {
  const { tenantId, user } = input;
  const [s] = await rows<Row>(sql`
    SELECT s.id, s.reference, s.state, s.version, s.location_id, s.accounting_date, s.costing_method, l.name AS place_name
      FROM stocktake_sessions s LEFT JOIN locations l ON l.id = s.location_id
     WHERE s.id = ${input.sessionId}::uuid AND s.tenant_id = ${tenantId}::uuid FOR UPDATE OF s`);
  if (!s) throw new Error('This stocktake was not found.');
  if (Number(s.version) !== input.expectedVersion) throw new Error('This stocktake was changed by someone else. Reload the page and try again.');
  if (s.state !== 'awaiting_posting') throw new Error('Only a stocktake whose differences were handed over can be posted.');
  const placeId = s.location_id ? String(s.location_id) : null;
  const date = String(s.accounting_date);
  const reference = String(s.reference);
  const placeName = s.place_name ? String(s.place_name) : DEFAULT_PLACE;

  const lines = await loadPostingLines(tenantId, input.sessionId);
  const counted = lines.some((l) => l.counters.includes(user.id));
  if (counted && !input.isOwner) throw new Error('You counted this stocktake. Someone else with approval must post it (the company owner may approve their own count).');

  const typed: Record<string, string> = {};
  for (const w of input.writeDowns) if (w.nrvUnit.trim()) typed[w.lineId] = w.nrvUnit;
  const blockers = postingBlockers({ costingMethod: input.settings.costingMethod, startedWith: String(s.costing_method), lines, writeDowns: typed });
  if (blockers.length) throw new Error(blockers.join(' '));

  await account(tenantId, input.accounts.shortage, ['expense'], 'shortage');
  await account(tenantId, input.accounts.surplus, ['expense', 'revenue', 'income'], 'surplus');
  const fifo = input.settings.costingMethod === 'fifo';
  if (Object.keys(typed).length) await account(tenantId, input.accounts.writeDown, ['expense'], 'write-down');
  const blockNegative = input.settings.negativeStockPolicy === 'block';

  const plan = postingPlan(lines);
  const byId = new Map(lines.map((l) => [l.id, l]));
  const productIds = [...new Set(plan.map((p) => byId.get(p.lineId)!.productId!))];
  const damagedLines = plan.filter((p) => Number(p.damaged) > 0);
  const quarantineId = damagedLines.length ? await quarantineFor(tenantId, placeId) : null;
  const lockAt = [placeId, quarantineId].filter((x): x is string => Boolean(x));
  if (lockAt.length) {
    await lockLocationsForUpdate(tenantId, lockAt);
    await lockTransferStock(tenantId, productIds, lockAt);
  }

  const journal: PostingLine[] = [];
  type DocLine = { productId: string; quantity: number; unitCost: number; from: string | null; to: string | null; kind: 'adjustment' | 'transfer' };
  const docs: { id: string; type: 'adjustment' | 'transfer' | 'write_down'; purpose: 'difference' | 'damaged_move' | 'write_down'; number: string; from: string | null; to: string | null; lines: DocLine[]; posts: boolean }[] = [];
  const writeDownRows: { lineId: string; productId: string; qty: string; cost: string; nrvUnit: string; nrvTotal: string; amount: string }[] = [];

  // 1. Differences at the counted place.
  const diffs = plan.filter((p) => Number(p.difference) !== 0);
  if (diffs.length) {
    const id = randomUUID();
    const number = await nextNumber(tenantId, 'adjustment', 'ADJ', date);
    const out: DocLine[] = [];
    for (const p of diffs) {
      const l = byId.get(p.lineId)!;
      const qty = Number(p.difference);
      let unitCost = qty > 0 ? Number(l.unitCostEstimate) : Number(l.productCost);
      let totalCost: number | undefined;
      if (qty > 0) {
        await receiveCostLayer({ tenantId, productId: l.productId!, locationId: placeId, qty, unitCost, date, sourceType: 'adjustment', sourceId: id });
      } else {
        const used = await consumeCostLayers({
          tenantId, productId: l.productId!, locationId: placeId, qty: -qty, date, sourceType: 'adjustment', sourceId: id, fallbackUnitCost: unitCost, blockNegative,
        });
        if (fifo) ({ unitCost, totalCost } = used);
      }
      await applyQtyDelta(tenantId, l.productId!, qty, placeId, { blockNegative });
      if (fifo && qty < 0) await syncFifoMasterCost(tenantId, l.productId!);
      journal.push(
        ...buildStockAdjustmentPosting({
          quantityDelta: qty, unitCost, totalCost,
          expenseAccountCode: qty < 0 ? input.accounts.shortage : input.accounts.surplus,
          inventoryAccountCode: l.inventoryAccountCode,
          memo: `${number} ${reference} ${l.productName ?? ''}`.trim(),
        }),
      );
      out.push({ productId: l.productId!, quantity: qty, unitCost, from: qty < 0 ? placeId : null, to: qty > 0 ? placeId : null, kind: 'adjustment' });
    }
    docs.push({ id, type: 'adjustment', purpose: 'difference', number, from: placeId, to: null, lines: out, posts: true });
  }

  // 2. Damaged stock to quarantine, at cost (no journal: it stays owned and valued).
  if (damagedLines.length && quarantineId) {
    const id = randomUUID();
    const number = await nextNumber(tenantId, 'transfer', 'TRF', date);
    const out: DocLine[] = [];
    for (const p of damagedLines) {
      const l = byId.get(p.lineId)!;
      const qty = Number(p.damaged);
      const moved = await transferCostLayers({
        tenantId, productId: l.productId!, fromLocationId: placeId, toLocationId: quarantineId, qty, date, sourceId: id,
        fallbackUnitCost: Number(l.productCost), blockNegative,
      });
      await applyQtyDelta(tenantId, l.productId!, -qty, placeId, { blockNegative });
      await applyQtyDelta(tenantId, l.productId!, qty, quarantineId);
      out.push({ productId: l.productId!, quantity: qty, unitCost: moved.unitCost, from: placeId, to: quarantineId, kind: 'transfer' });
    }
    docs.push({ id, type: 'transfer', purpose: 'damaged_move', number, from: placeId, to: quarantineId, lines: out, posts: false });
  }

  // 3. Write-down to net realisable value (FIFO): the lots leave at cost and return at the lower value; the quantity stays.
  const toWrite = damagedLines.filter((p) => typed[p.lineId]);
  if (fifo && toWrite.length && quarantineId) {
    const id = randomUUID();
    const number = await nextNumber(tenantId, 'write_down', 'WDN', date);
    const out: DocLine[] = [];
    for (const p of toWrite) {
      const l = byId.get(p.lineId)!;
      const qty = Number(p.damaged);
      const nrvUnit = Number(parseNrvUnit(typed[p.lineId]!));
      const used = await consumeCostLayers({
        tenantId, productId: l.productId!, locationId: quarantineId, qty, date, sourceType: 'write_down', sourceId: id,
        fallbackUnitCost: Number(l.productCost), blockNegative: true,
      });
      const nrvTotal = Math.round(qty * nrvUnit * 100) / 100;
      if (nrvTotal >= used.totalCost) {
        // Lower of cost and value (LKAS 2): a value at or above cost writes nothing down. Put the lots back as they were.
        throw new Error(`${l.productName ?? l.sku}: the value ${money(nrvUnit)} a unit is not below cost (${money(used.totalCost / qty)}). Clear the value; no write-down is needed.`);
      }
      await receiveCostLayer({ tenantId, productId: l.productId!, locationId: quarantineId, qty, unitCost: nrvUnit, date, sourceType: 'write_down', sourceId: id });
      await syncFifoMasterCost(tenantId, l.productId!);
      const amount = Math.round((used.totalCost - nrvTotal) * 100) / 100;
      journal.push(
        ...buildStockAdjustmentPosting({
          quantityDelta: -qty, unitCost: 0, totalCost: amount, expenseAccountCode: input.accounts.writeDown,
          inventoryAccountCode: l.inventoryAccountCode, memo: `${number} ${reference} ${l.productName ?? ''} to ${money(nrvUnit)} a unit`.trim(),
        }),
      );
      out.push({ productId: l.productId!, quantity: -qty, unitCost: used.unitCost, from: quarantineId, to: null, kind: 'adjustment' });
      out.push({ productId: l.productId!, quantity: qty, unitCost: nrvUnit, from: null, to: quarantineId, kind: 'adjustment' });
      writeDownRows.push({
        lineId: l.id, productId: l.productId!, qty: String(qty), cost: money(used.totalCost), nrvUnit: money(nrvUnit), nrvTotal: money(nrvTotal), amount: money(amount),
      });
    }
    docs.push({ id, type: 'write_down', purpose: 'write_down', number, from: quarantineId, to: quarantineId, lines: out, posts: true });
  }

  // One journal for the count (an empty one when only damaged stock moved at cost).
  const postingKey = `stocktake:${input.sessionId}:v${input.expectedVersion}`;
  let transactionId: string | null = null;
  if (journal.length) {
    const sourceDoc = docs.find((d) => d.posts)!;
    const [inv] = await rows<Row>(sql`SELECT id FROM accounts WHERE tenant_id = ${tenantId}::uuid AND code = '5100' AND voided_at IS NULL LIMIT 1`);
    const posted = await postOperation({
      tenantId,
      userId: user.id,
      operationKey: childKey(postingKey, 'entry'),
      kind: 'stock_adjustment',
      source: { kind: 'stock_doc', id: sourceDoc.id },
      date,
      transaction: {
        accountingType: 'adjustment',
        direction: 'move_money',
        party: 'Inventory',
        description: `Stocktake ${reference}`,
        paymentMethod: 'Other',
        paymentAccountId: inv ? String(inv.id) : undefined,
        categoryCode: '5100',
        categoryName: 'Inventory',
        categoryConfidence: '1.00',
        categorySource: 'inventory',
        notes: `Stocktake ${reference} at ${placeName}`,
      },
      memo: `Stocktake ${reference}`,
      lines: await ledgerLines(tenantId, journal),
      audit: { tableName: 'stocktake_sessions', recordId: input.sessionId, newValues: { reference, documents: docs.map((d) => d.number) }, notes: 'Stocktake posted.' },
    } as Parameters<typeof postOperation>[0]);
    transactionId = posted.transactionId;
  }

  for (const d of docs) {
    await db().insert(inventoryStockDocs).values({
      id: d.id, tenantId, userId: user.id, docType: d.type, documentNumber: d.number, docDate: date, status: 'posted',
      fromLocationId: d.from, toLocationId: d.to, reason: `Stocktake ${reference}`, notes: null, transactionId: d.posts ? transactionId : null,
    });
    for (const line of d.lines) {
      const [docLine] = await db()
        .insert(inventoryStockDocLines)
        .values({ tenantId, stockDocId: d.id, productId: line.productId, quantity: line.quantity.toFixed(4), unitCost: line.unitCost.toFixed(2) })
        .returning({ id: inventoryStockDocLines.id });
      await recordMovements([
        {
          tenantId, userId: user.id, movementType: line.kind, productId: line.productId,
          quantity: (line.kind === 'transfer' ? Math.abs(line.quantity) : line.quantity).toFixed(4), unitCost: line.unitCost.toFixed(2),
          fromLocationId: line.from, toLocationId: line.to, referenceType: 'stock_doc', referenceId: d.id, sourceLineId: docLine!.id,
          transactionId: d.posts ? transactionId : null, memo: d.number, movementDate: date,
        },
      ]);
    }
    await db().execute(sql`
      INSERT INTO stocktake_postings(tenant_id, session_id, stock_doc_id, purpose) VALUES (${tenantId}::uuid, ${input.sessionId}::uuid, ${d.id}::uuid, ${d.purpose})`);
  }
  const wdn = docs.find((d) => d.purpose === 'write_down');
  for (const w of writeDownRows) {
    await db().execute(sql`
      INSERT INTO stocktake_write_downs(tenant_id, session_id, line_id, product_id, stock_doc_id, qty, cost_total, nrv_unit, nrv_total, amount)
      VALUES (${tenantId}::uuid, ${input.sessionId}::uuid, ${w.lineId}::uuid, ${w.productId}::uuid, ${wdn!.id}::uuid, ${w.qty}::numeric, ${w.cost}::numeric,
              ${w.nrvUnit}::numeric, ${w.nrvTotal}::numeric, ${w.amount}::numeric)`);
  }

  await db().execute(sql`
    UPDATE stocktake_sessions SET state = 'posted', posted_at = now(), posted_by = ${user.id}::uuid, posting_operation_key = ${postingKey}, version = version + 1
     WHERE id = ${input.sessionId}::uuid`);
  const result: PostResult = {
    adjustment: docs.find((d) => d.purpose === 'difference')?.number ?? null,
    transfer: docs.find((d) => d.purpose === 'damaged_move')?.number ?? null,
    writeDown: wdn?.number ?? null,
    ownCount: counted,
  };
  const event = (action: string, detail: object) =>
    db().execute(sql`
      INSERT INTO stocktake_events(tenant_id, session_id, actor, action, detail)
      VALUES (${tenantId}::uuid, ${input.sessionId}::uuid, ${user.id}::uuid, ${action}, ${JSON.stringify(detail)}::jsonb)`);
  if (counted) await event('approved_own_count', { note: 'The company owner approved a count they took part in.' });
  await event('posted', {
    ...result,
    accounts: input.accounts,
    lines: plan.length,
    writeDowns: writeDownRows.map((w) => ({ lineId: w.lineId, nrvUnit: w.nrvUnit, amount: w.amount })),
    outcome: lines.filter((l) => l.resolution === 'open').map((l) => ({ lineId: l.id, difference: lineOutcome(l).difference })),
  });
  return result;
}

export const UNDO_MOVED_ON =
  'The counted goods have moved since this stocktake was posted (sold, moved or adjusted), so it can no longer be undone exactly. Correct the stock with a new stocktake or an adjustment.';

const PREFIX: Record<string, string> = { adjustment: 'ADJ', transfer: 'TRF', write_down: 'WDN' };

/**
 * Release C (docs/STOCKTAKE_DESIGN.md section 12): undo a posted count, once. Runs inside the caller's tenant context and operation;
 * the caller checked the approve permission and the reason. In one step:
 *  - every lot the posting created (created in its transaction: created_at = posted_at) must be untouched by anything else, or the undo is refused;
 *  - the lots the posting used get their quantity back (a negative consumption), the lots it created are used up again;
 *  - each posting document gets a mirror document (ADJ, TRF back from quarantine, WDN) with mirror movements, and stock levels go back;
 *  - the posting entry is reversed through ledger-core (reverseOperation);
 *  - the stocktake becomes 'reversed' with when, by whom, the operation key and the reason (G15), and CG-I08 compares the undo.
 */
export async function undoPostedStocktake(input: {
  tenantId: string;
  user: { id: string };
  sessionId: string;
  expectedVersion: number;
  reason: string;
  date: string;
  operationKey: string;
  costingMethod: string;
}): Promise<{ documents: string[] }> {
  const { tenantId, user } = input;
  const reason = input.reason.trim().slice(0, 500);
  const [s] = await rows<Row>(sql`
    SELECT id, reference, state, version, location_id, posted_at FROM stocktake_sessions
     WHERE id = ${input.sessionId}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE`);
  if (!s) throw new Error('This stocktake was not found.');
  if (Number(s.version) !== input.expectedVersion) throw new Error('This stocktake was changed by someone else. Reload the page and try again.');
  if (s.state !== 'posted') throw new Error('Only a posted stocktake can be undone, and only once.');
  const reference = String(s.reference);

  const docs = await rows<Row>(sql`
    SELECT p.purpose, d.id, d.doc_type, d.document_number, d.from_location_id, d.to_location_id, d.transaction_id
      FROM stocktake_postings p JOIN inventory_stock_docs d ON d.id = p.stock_doc_id
     WHERE p.tenant_id = ${tenantId}::uuid AND p.session_id = ${input.sessionId}::uuid AND p.purpose IN ('difference', 'damaged_move', 'write_down')
     ORDER BY CASE p.purpose WHEN 'write_down' THEN 1 WHEN 'damaged_move' THEN 2 ELSE 3 END`);
  const docIds = docs.map((d) => String(d.id));
  const lines = docIds.length
    ? await rows<Row>(sql`
        SELECT dl.id, dl.stock_doc_id, dl.product_id, dl.quantity::text AS quantity, dl.unit_cost::text AS unit_cost,
               m.movement_type, m.quantity::text AS moved, m.from_location_id, m.to_location_id
          FROM inventory_stock_doc_lines dl JOIN inventory_movements m ON m.source_line_id = dl.id
         WHERE dl.tenant_id = ${tenantId}::uuid AND dl.stock_doc_id IN (${sql.join(docIds.map((d) => sql`${d}::uuid`), sql`, `)})
         ORDER BY dl.created_at, dl.id`)
    : [];
  const productIds = [...new Set(lines.map((l) => String(l.product_id)))];
  const places = [...new Set(lines.flatMap((l) => [l.from_location_id, l.to_location_id]).filter((x): x is string => typeof x === 'string'))];
  if (places.length) {
    await lockLocationsForUpdate(tenantId, places);
    await lockTransferStock(tenantId, productIds, places);
  }
  for (const p of productIds) await lockProductStock(tenantId, p);

  const undoId = new Map(docs.map((d) => [String(d.id), randomUUID()]));
  const trfUndo = docs.find((d) => d.purpose === 'damaged_move');
  const inList = (ids: string[]) => sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `);

  // 1. The lots this posting created are still exactly as it left them.
  const created = productIds.length
    ? await rows<Row>(sql`
        SELECT l.id, l.product_id, l.source_id, l.qty_received::text AS received, l.qty_remaining::text AS remaining
          FROM inventory_cost_layers l
         WHERE l.tenant_id = ${tenantId}::uuid AND l.voided_at IS NULL AND l.created_at = ${s.posted_at as string}::timestamptz
           AND l.product_id IN (${inList(productIds)})`)
    : [];
  const used = docIds.length
    ? await rows<Row>(sql`
        SELECT c.layer_id, c.product_id, c.source_id, SUM(c.qty)::text AS qty, c.unit_cost::text AS unit_cost
          FROM inventory_cost_layer_consumptions c
         WHERE c.tenant_id = ${tenantId}::uuid AND c.source_id IN (${inList(docIds)})
         GROUP BY c.layer_id, c.product_id, c.source_id, c.unit_cost`)
    : [];
  for (const layer of created) {
    const byPosting = used.filter((u) => u.layer_id === layer.id).reduce((t, u) => t + Number(u.qty), 0);
    const [other] = await rows<Row>(sql`
      SELECT count(*)::int AS n FROM inventory_cost_layer_consumptions
       WHERE layer_id = ${layer.id as string}::uuid AND (source_id IS NULL OR source_id NOT IN (${inList(docIds)}))`);
    if (Number(other?.n ?? 0) > 0 || Math.abs(Number(layer.remaining) + byPosting - Number(layer.received)) > 0.0001) throw new Error(UNDO_MOVED_ON);
  }

  // 2. Lots back: what the posting used returns to its lot; what it created is used up again.
  for (const u of used) {
    const qty = Number(u.qty);
    if (Math.abs(qty) < 0.0001) continue;
    await recordCostConsumption({
      tenantId, layerId: String(u.layer_id), productId: String(u.product_id), qty: (-qty).toFixed(4), unitCost: Number(u.unit_cost).toFixed(2),
      sourceType: 'stocktake_undo', sourceId: undoId.get(String(u.source_id))!,
    });
    await db().execute(sql`
      UPDATE inventory_cost_layers SET qty_remaining = qty_remaining + ${qty.toFixed(4)}::numeric, updated_at = now()
       WHERE id = ${u.layer_id as string}::uuid AND tenant_id = ${tenantId}::uuid`);
  }
  for (const layer of created) {
    const qty = Number(layer.received);
    const source = undoId.get(String(layer.source_id)) ?? (trfUndo ? undoId.get(String(trfUndo.id))! : undoId.values().next().value!);
    const [row] = await rows<Row>(sql`SELECT unit_cost::text AS unit_cost FROM inventory_cost_layers WHERE id = ${layer.id as string}::uuid`);
    await recordCostConsumption({
      tenantId, layerId: String(layer.id), productId: String(layer.product_id), qty: qty.toFixed(4), unitCost: Number(row!.unit_cost).toFixed(2),
      sourceType: 'stocktake_undo', sourceId: source,
    });
    await db().execute(sql`UPDATE inventory_cost_layers SET qty_remaining = 0, updated_at = now() WHERE id = ${layer.id as string}::uuid AND tenant_id = ${tenantId}::uuid`);
  }

  // 3. Stock levels back, netted per product and place, increases first (never below zero: the goods must still be there).
  const net = new Map<string, { productId: string; place: string | null; delta: number }>();
  const add = (productId: string, place: string | null, delta: number) => {
    const key = `${productId}|${place ?? ''}`;
    const slot = net.get(key) ?? { productId, place, delta: 0 };
    slot.delta = Math.round((slot.delta + delta) * 10000) / 10000;
    net.set(key, slot);
  };
  for (const l of lines) {
    const moved = Number(l.moved);
    const from = (l.from_location_id as string | null) ?? null;
    const to = (l.to_location_id as string | null) ?? null;
    if (l.movement_type === 'transfer') {
      add(String(l.product_id), to, -Math.abs(moved));
      add(String(l.product_id), from, Math.abs(moved));
    } else {
      add(String(l.product_id), moved >= 0 ? to : from, -moved);
    }
  }
  const changes = [...net.values()].filter((c) => Math.abs(c.delta) > 0.00005).sort((x, y) => y.delta - x.delta);
  for (const c of changes) {
    try {
      await applyQtyDelta(tenantId, c.productId, c.delta, c.place, { blockNegative: c.delta < 0 });
    } catch (error) {
      if (error instanceof Error && /stock|negative|insufficient/i.test(error.message)) throw new Error(UNDO_MOVED_ON);
      throw error;
    }
  }

  // 4. The entry is reversed (ledger-core links both and refuses a second reversal).
  const postedTx = [...new Set(docs.map((d) => d.transaction_id).filter((x): x is string => typeof x === 'string'))];
  let reversalTx: string | null = null;
  for (const t of postedTx) {
    const r = await reverseOperation({
      tenantId, userId: user.id, operationKey: childKey(input.operationKey, `entry:${t}`), transactionId: t, date: input.date, reason: `Undo stocktake ${reference}: ${reason}`,
    });
    reversalTx = r.transactionId;
  }

  // 5. Mirror documents, lines and movements; links while the stocktake is still posted (G15).
  const numbers: string[] = [];
  for (const d of docs) {
    const id = undoId.get(String(d.id))!;
    const type = String(d.doc_type);
    const number = await nextNumber(tenantId, type, PREFIX[type] ?? 'ADJ', input.date);
    numbers.push(number);
    const transfer = type === 'transfer';
    await db().insert(inventoryStockDocs).values({
      id, tenantId, userId: user.id, docType: type, documentNumber: number, docDate: input.date, status: 'posted',
      fromLocationId: transfer ? ((d.to_location_id as string | null) ?? null) : ((d.from_location_id as string | null) ?? null),
      toLocationId: transfer ? ((d.from_location_id as string | null) ?? null) : ((d.to_location_id as string | null) ?? null),
      reason: `Undo stocktake ${reference}: ${reason}`.slice(0, 500), notes: `Undoes ${String(d.document_number)}`, transactionId: d.transaction_id ? reversalTx : null,
    });
    for (const l of lines.filter((x) => x.stock_doc_id === d.id)) {
      const qty = transfer ? Number(l.quantity) : -Number(l.quantity);
      const moved = Number(l.moved);
      const [docLine] = await db()
        .insert(inventoryStockDocLines)
        .values({ tenantId, stockDocId: id, productId: String(l.product_id), quantity: qty.toFixed(4), unitCost: Number(l.unit_cost).toFixed(2) })
        .returning({ id: inventoryStockDocLines.id });
      await recordMovements([
        {
          tenantId, userId: user.id, movementType: String(l.movement_type), productId: String(l.product_id),
          quantity: (transfer ? Math.abs(moved) : -moved).toFixed(4), unitCost: Number(l.unit_cost).toFixed(2),
          fromLocationId: transfer ? ((l.to_location_id as string | null) ?? null) : -moved < 0 ? ((l.to_location_id as string | null) ?? null) : null,
          toLocationId: transfer ? ((l.from_location_id as string | null) ?? null) : -moved > 0 ? ((l.from_location_id as string | null) ?? null) : null,
          referenceType: 'stock_doc', referenceId: id, sourceLineId: docLine!.id, transactionId: d.transaction_id ? reversalTx : null,
          memo: `${number} undoes ${String(d.document_number)}`, movementDate: input.date,
        },
      ]);
    }
    await db().execute(sql`
      INSERT INTO stocktake_postings(tenant_id, session_id, stock_doc_id, purpose) VALUES (${tenantId}::uuid, ${input.sessionId}::uuid, ${id}::uuid, ${`undo_${String(d.purpose)}`})`);
  }
  if (input.costingMethod === 'fifo') for (const p of productIds) await syncFifoMasterCost(tenantId, p);

  await db().execute(sql`
    UPDATE stocktake_sessions SET state = 'reversed', reversed_at = now(), reversed_by = ${user.id}::uuid, reversal_operation_key = ${input.operationKey},
           reversal_reason = ${reason}, version = version + 1
     WHERE id = ${input.sessionId}::uuid`);
  await db().execute(sql`
    INSERT INTO stocktake_events(tenant_id, session_id, actor, action, detail)
    VALUES (${tenantId}::uuid, ${input.sessionId}::uuid, ${user.id}::uuid, 'reversed', ${JSON.stringify({ reason, documents: numbers })}::jsonb)`);
  return { documents: numbers };
}
