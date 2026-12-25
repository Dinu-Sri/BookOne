'use server';

import { sriLankaToday } from '@/lib/sri-lanka-day';
import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireTenantContext } from '@bookone/auth';
import { db, sql, withTenantContext } from '@bookone/db';
import { childKey } from '@bookone/ledger-core';
import { consumeFifo, expiryDateFor, type LoyaltySettings } from '@bookone/accounting';
import { assertPermission } from '@/lib/access';
import { userMessageForError } from '@/lib/coreguard-errors';
import { assertModuleWrite } from '@/lib/module-access';
import { oncePerForm } from '@/lib/operation';
import {
  customerPoints,
  customersWithPoints,
  documentPoints,
  earnOnSale,
  ensureLoyaltyAccounts,
  expiryPreview,
  hasPointsRows,
  insertConsumptions,
  insertEntry,
  liabilityByMonth,
  lockCustomerPoints,
  loyaltySettings,
  openLots,
  planReturn,
  pointsHistory,
  postPoints,
} from '@/lib/loyalty-db';

/**
 * Sales → Loyalty points (docs/LOYALTY_POINTS_DESIGN.md). Reading uses the Discounts permission; saving settings, adjusting and
 * expiring points also need Sales settings (owner or accountant, design section 12). Earning, spending and returns happen with
 * the POS sale or return itself (lib/loyalty-db.ts). Guard G22 keeps the register; CG-A16 and CG-A17 check it.
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

async function reader() {
  await assertPermission('sales.discounts.read', 'read');
  return requireTenantContext();
}

async function manager() {
  await assertModuleWrite('sales');
  await assertPermission('sales.discounts.write', 'write');
  await assertPermission('company.sales_settings.write', 'write');
  return requireTenantContext();
}

function refresh(partyId?: string) {
  revalidatePath('/sales/loyalty');
  revalidatePath('/pos');
  if (partyId) revalidatePath(`/parties/customers/${partyId}`);
  revalidatePath('/journal');
}

const today = sriLankaToday;

export async function getLoyaltyOverview() {
  const user = await reader();
  return withTenantContext(user.tenantId, async () => {
    const [settings, liability, customers, used] = await Promise.all([
      loyaltySettings(user.tenantId),
      liabilityByMonth(user.tenantId),
      customersWithPoints(user.tenantId),
      hasPointsRows(user.tenantId),
    ]);
    return { settings, liability, customers, accountsFixed: used };
  });
}

export async function getExpiryPreview(asOf: string) {
  const user = await reader();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) return [];
  return withTenantContext(user.tenantId, async () =>
    (await expiryPreview(user.tenantId, asOf)).map(({ consumptions: _c, ...row }) => row),
  );
}

/** A customer's balance and history: the Points tab, and the POS pay sheet (balance only). */
export async function getCustomerPoints(partyId: string, opts: { history?: boolean } = {}) {
  const user = await requireTenantContext();
  // The POS needs the balance to offer points; the history needs the loyalty screen.
  if (opts.history) await assertPermission('sales.discounts.read', 'read');
  else await assertPermission('pos.terminal.write', 'read');
  if (!z.string().uuid().safeParse(partyId).success) return null;
  return withTenantContext(user.tenantId, async () => {
    const s = await loyaltySettings(user.tenantId);
    const balance = await customerPoints(user.tenantId, partyId);
    const lots = await openLots(user.tenantId, partyId);
    const nextExpiry = lots.map((l) => l.expiresOn).filter((d): d is string => Boolean(d)).sort()[0] ?? null;
    return {
      enabled: s.enabled,
      pointValue: s.pointValue,
      minRedeemPoints: s.minRedeemPoints,
      points: balance.points,
      value: Math.round(balance.points * s.pointValue * 100) / 100,
      carried: balance.value,
      nextExpiry,
      history: opts.history ? await pointsHistory(user.tenantId, partyId) : [],
    };
  });
}

/** Points earned and spent on one bill, for the receipt. */
export async function getDocumentPoints(documentId: string) {
  const user = await requireTenantContext();
  await assertPermission('pos.terminal.write', 'read');
  if (!z.string().uuid().safeParse(documentId).success) return null;
  return withTenantContext(user.tenantId, () => documentPoints(user.tenantId, documentId));
}

/**
 * POS refund sheet: of a return of this POS sale, how much comes back as points (points spent on it and not yet given back),
 * so the cashier pays out only the rest. Reads only; the return itself works this out again when it posts.
 */
export async function previewReturnPoints(sourceDocumentId: string, returnTotal: number): Promise<{ points: number; amount: number } | null> {
  const user = await requireTenantContext();
  await assertPermission('pos.terminal.write', 'read');
  if (!z.string().uuid().safeParse(sourceDocumentId).success || !(returnTotal > 0)) return null;
  return withTenantContext(user.tenantId, async () => {
    const plan = await planReturn({ tenantId: user.tenantId, sourceDocumentId, returnTotal }, await loyaltySettings(user.tenantId));
    return plan.tender ? { points: plan.restorePoints, amount: plan.tender.amount } : null;
  });
}

const settingsSchema = z.object({
  enabled: z.boolean(),
  earnUnit: z.number().positive().max(1_000_000),
  pointsPerUnit: z.number().int().min(1).max(10_000),
  pointValue: z.number().positive().max(100_000),
  earnBase: z.enum(['total_incl_vat', 'net_excl_vat']),
  earnOnExempt: z.boolean(),
  earnOnPointsPaid: z.boolean(),
  allocation: z.enum(['face_value', 'relative_ssp']),
  breakageRateBp: z.number().int().min(0).max(9000),
  expiryMonths: z.number().int().min(1).max(120).nullable(),
  minRedeemPoints: z.number().int().min(0).max(1_000_000),
  vatOnPoints: z.enum(['full_price', 'cash_only']),
  liabilityAccountCode: z.string().trim().min(1).max(20),
  deferralAccountCode: z.string().trim().min(1).max(20),
});

/** Settings apply from the moment they are saved; nothing already posted changes (design section 12). */
export async function saveLoyaltySettings(input: z.input<typeof settingsSchema>): Promise<Result> {
  try {
    const user = await manager();
    const p = settingsSchema.parse(input);
    if (p.allocation === 'face_value' && p.breakageRateBp > 0) {
      return { ok: false, error: 'A breakage estimate is used only with the relative price method. Set it to 0 or choose that method.' };
    }
    return await withTenantContext(user.tenantId, () =>
      db().transaction(async () => {
        const before = await loyaltySettings(user.tenantId);
        const accountsChange = p.liabilityAccountCode !== before.liabilityAccountCode || p.deferralAccountCode !== before.deferralAccountCode;
        if (accountsChange && (await hasPointsRows(user.tenantId))) {
          return { ok: false as const, error: 'The points accounts are fixed once points have been earned, so the register keeps matching them.' };
        }
        for (const [code, type, words] of [
          [p.liabilityAccountCode, 'liability', 'The points liability account must be a liability account.'],
          [p.deferralAccountCode, 'revenue', 'The deferred points account must be a revenue account.'],
        ] as const) {
          const found = (await db().execute(sql`SELECT type FROM accounts WHERE tenant_id = ${user.tenantId}::uuid AND code = ${code} AND voided_at IS NULL LIMIT 1`)) as unknown as { type: string }[];
          if (found[0] && found[0].type !== type) return { ok: false as const, error: words };
          if (!found[0] && code !== (type === 'liability' ? '2430' : '4070')) {
            return { ok: false as const, error: `Account ${code} is not in the chart of accounts. Pick an account, or keep ${type === 'liability' ? '2430' : '4070'}.` };
          }
        }
        if (p.enabled) await ensureLoyaltyAccounts(user.tenantId, p);
        await db().execute(sql`
          INSERT INTO loyalty_settings(tenant_id, enabled, earn_unit, points_per_unit, point_value, earn_base, earn_on_exempt, earn_on_points_paid,
            allocation, breakage_rate_bp, expiry_months, min_redeem_points, vat_on_points, liability_account_code, deferral_account_code, updated_at, updated_by)
          VALUES (${user.tenantId}::uuid, ${p.enabled}, ${p.earnUnit.toFixed(2)}::numeric, ${p.pointsPerUnit}, ${p.pointValue.toFixed(2)}::numeric, ${p.earnBase},
            ${p.earnOnExempt}, ${p.earnOnPointsPaid}, ${p.allocation}, ${p.breakageRateBp}, ${p.expiryMonths}, ${p.minRedeemPoints}, ${p.vatOnPoints},
            ${p.liabilityAccountCode}, ${p.deferralAccountCode}, now(), ${user.id}::uuid)
          ON CONFLICT (tenant_id) DO UPDATE SET enabled = EXCLUDED.enabled, earn_unit = EXCLUDED.earn_unit, points_per_unit = EXCLUDED.points_per_unit,
            point_value = EXCLUDED.point_value, earn_base = EXCLUDED.earn_base, earn_on_exempt = EXCLUDED.earn_on_exempt,
            earn_on_points_paid = EXCLUDED.earn_on_points_paid, allocation = EXCLUDED.allocation, breakage_rate_bp = EXCLUDED.breakage_rate_bp,
            expiry_months = EXCLUDED.expiry_months, min_redeem_points = EXCLUDED.min_redeem_points, vat_on_points = EXCLUDED.vat_on_points,
            liability_account_code = EXCLUDED.liability_account_code, deferral_account_code = EXCLUDED.deferral_account_code,
            updated_at = now(), updated_by = EXCLUDED.updated_by`);
        await db().execute(sql`INSERT INTO audit_log(tenant_id, user_id, action, table_name, record_id, new_values, notes)
          VALUES (${user.tenantId}::uuid, ${user.id}::uuid, 'UPDATE', 'loyalty_settings', ${user.tenantId}::uuid, ${JSON.stringify(p)}::jsonb, 'Loyalty points settings saved')`);
        return { ok: true as const };
      }),
    ).then((r) => {
      refresh();
      return r;
    });
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Could not save the loyalty settings.') };
  }
}

const expirySchema = z.object({ asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), operationKey: z.string().min(16).max(80) });

/** Expire points due on or before the date (breakage): one entry, Dr 2430 / Cr 4070. Running it again finds nothing left. */
export async function runLoyaltyExpiry(input: z.input<typeof expirySchema>): Promise<Result<{ customers: number; points: number; value: number }>> {
  try {
    const user = await manager();
    const p = expirySchema.parse(input);
    if (p.asOf > today()) return { ok: false, error: 'Points expire up to today. Pick today or an earlier date.' };
    const r = await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey: p.operationKey, kind: 'loyalty_expiry', request: { asOf: p.asOf } }, async () => {
        const s = await loyaltySettings(user.tenantId);
        const due = await expiryPreview(user.tenantId, p.asOf);
        if (due.length === 0) return { ok: true as const, customers: 0, points: 0, value: 0 };
        for (const c of due) await lockCustomerPoints(user.tenantId, c.partyId);
        // Read again under the locks, so a sale that spent points meanwhile is counted.
        const fresh = await expiryPreview(user.tenantId, p.asOf);
        const value = Math.round(fresh.reduce((t, c) => t + c.value, 0) * 100) / 100;
        const points = fresh.reduce((t, c) => t + c.points, 0);
        const runId = randomUUID();
        const tx = await postPoints(
          { tenantId: user.tenantId, userId: user.id, partyName: 'Loyalty points' },
          { kind: 'expire', value: -value, date: p.asOf, operationKey: childKey(p.operationKey, 'entry'), memo: `${points} loyalty points expired up to ${p.asOf}`, sourceId: runId },
          s,
        );
        for (const c of fresh) {
          const id = await insertEntry({
            tenantId: user.tenantId,
            partyId: c.partyId,
            kind: 'expire',
            points: -c.points,
            value: -c.value,
            transactionId: tx,
            entryDate: p.asOf,
            operationKey: childKey(p.operationKey, c.partyId),
            userId: user.id,
          });
          await insertConsumptions(user.tenantId, id, c.consumptions);
        }
        return { ok: true as const, customers: fresh.length, points, value };
      }),
    );
    if (r.ok) refresh();
    return r;
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Could not expire the points.') };
  }
}

const adjustSchema = z.object({
  partyId: z.string().uuid(),
  points: z.number().int().refine((v) => v !== 0, 'Enter the points to add or take away.'),
  reason: z.string().trim().min(3, 'Say why the points change.').max(300),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  operationKey: z.string().min(16).max(80),
});

/** A correction: points added at their face value, or taken away oldest first. Never more than the customer has. */
export async function adjustLoyaltyPoints(input: z.input<typeof adjustSchema>): Promise<Result<{ points: number }>> {
  try {
    const user = await manager();
    const p = adjustSchema.parse(input);
    if (p.date > today()) return { ok: false, error: 'Adjust points up to today.' };
    const r = await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey: p.operationKey, kind: 'loyalty_adjust', request: { ...p, operationKey: undefined } }, async () => {
        const s = await loyaltySettings(user.tenantId);
        const party = (await db().execute(sql`SELECT COALESCE(NULLIF(display_name, ''), name) AS name FROM parties
          WHERE tenant_id = ${user.tenantId}::uuid AND id = ${p.partyId}::uuid AND voided_at IS NULL LIMIT 1`)) as unknown as { name: string }[];
        if (!party[0]) return { ok: false as const, error: 'Pick one of your customers.' };
        await lockCustomerPoints(user.tenantId, p.partyId);
        const id = randomUUID();
        const key = childKey(p.operationKey, 'entry');
        const ctx = { tenantId: user.tenantId, userId: user.id, partyName: party[0].name };
        if (p.points > 0) {
          const value = Math.round(p.points * s.pointValue * 100) / 100;
          const tx = await postPoints(ctx, { kind: 'adjust', value, date: p.date, operationKey: key, memo: `${p.points} loyalty points added: ${p.reason}`, sourceId: id }, s);
          await insertEntry({
            id,
            tenantId: user.tenantId,
            partyId: p.partyId,
            kind: 'adjust',
            points: p.points,
            value,
            transactionId: tx,
            entryDate: p.date,
            expiresOn: expiryDateFor(p.date, s.expiryMonths),
            operationKey: key,
            reason: p.reason,
            userId: user.id,
          });
        } else {
          const { points: balance } = await customerPoints(user.tenantId, p.partyId);
          const take = -p.points;
          if (take > balance) return { ok: false as const, error: `This customer has ${balance} points. Take away up to ${Math.max(0, balance)} points.` };
          const fifo = consumeFifo(await openLots(user.tenantId, p.partyId), take);
          if (fifo.uncovered > 0) return { ok: false as const, error: `This customer has ${balance} points. Take away up to ${Math.max(0, balance)} points.` };
          const tx = await postPoints(ctx, { kind: 'adjust', value: -fifo.value, date: p.date, operationKey: key, memo: `${take} loyalty points taken away: ${p.reason}`, sourceId: id }, s);
          await insertEntry({
            id,
            tenantId: user.tenantId,
            partyId: p.partyId,
            kind: 'adjust',
            points: p.points,
            value: -fifo.value,
            transactionId: tx,
            entryDate: p.date,
            operationKey: key,
            reason: p.reason,
            userId: user.id,
          });
          await insertConsumptions(user.tenantId, id, fifo.consumptions);
        }
        return { ok: true as const, points: p.points };
      }),
    );
    if (r.ok) refresh(p.partyId);
    return r;
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Could not adjust the points.') };
  }
}

const issueSchema = z.object({ documentId: z.string().uuid(), operationKey: z.string().min(16).max(80) });

/**
 * Give the points a POS bill earns, when the sale did not earn them at the till (for example a sale entered with points
 * earning switched off). Once per bill; the bill's own customer, date and totals.
 */
export async function issuePointsForBill(input: z.input<typeof issueSchema>): Promise<Result<{ points: number; value: number }>> {
  try {
    await assertModuleWrite('pos');
    await assertPermission('pos.terminal.write', 'write');
    const user = await requireTenantContext();
    const p = issueSchema.parse(input);
    const r = await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey: p.operationKey, kind: 'loyalty_issue', request: { documentId: p.documentId } }, async () => {
        const s: LoyaltySettings = await loyaltySettings(user.tenantId);
        if (!s.enabled) return { ok: false as const, error: 'Loyalty points are off. Turn them on in Sales → Loyalty points → Settings.' };
        const found = (await db().execute(sql`
          SELECT d.id, d.document_number, d.document_type, d.issue_date, d.total, d.subtotal, d.party_id, d.brand_id, d.location_id,
                 COALESCE(NULLIF(pt.display_name, ''), pt.name) AS party_name
            FROM business_documents d JOIN parties pt ON pt.id = d.party_id
           WHERE d.tenant_id = ${user.tenantId}::uuid AND d.id = ${p.documentId}::uuid AND d.voided_at IS NULL LIMIT 1`)) as unknown as Record<string, unknown>[];
        const doc = found[0];
        if (!doc || doc.document_type !== 'pos_sale') return { ok: false as const, error: 'Points are given on POS bills. Pick a POS bill.' };
        const spent = await documentPoints(user.tenantId, p.documentId);
        const earned = await earnOnSale(
          { tenantId: user.tenantId, userId: user.id, partyName: String(doc.party_name), brandId: (doc.brand_id as string) ?? null, locationId: (doc.location_id as string) ?? null },
          {
            partyId: String(doc.party_id),
            documentId: p.documentId,
            documentNumber: String(doc.document_number),
            date: String(doc.issue_date),
            operationKey: p.operationKey,
            sale: { totalInclVat: Number(doc.total), netExclVat: Number(doc.subtotal), pointsPaid: Math.round(spent.spent * s.pointValue * 100) / 100 },
          },
          s,
        );
        if (!earned) return { ok: false as const, error: 'This bill earns no points: it is a walk-in sale or below the earning amount.' };
        return { ok: true as const, ...earned };
      }),
    );
    if (r.ok) refresh();
    return r;
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Could not give the points.') };
  }
}
