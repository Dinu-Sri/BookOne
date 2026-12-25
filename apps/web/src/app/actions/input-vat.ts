'use server';

import { sriLankaToday } from '@/lib/sri-lanka-day';
import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireTenantContext } from '@bookone/auth';
import { accounts, and, db, eq, financialYears, isNull, sql, withTenantContext } from '@bookone/db';
import { childKey, postOperation } from '@bookone/ledger-core';
import { ratioForPosting } from '@bookone/accounting';
import { assertPermission } from '@/lib/access';
import { userMessageForError } from '@/lib/coreguard-errors';
import { oncePerForm } from '@/lib/operation';
import {
  inputVatSettings,
  listApportionments,
  listTrueUps,
  planTrueUp,
  saveInputVatSettings as saveSettingsRow,
  summariseByMonth,
  suppliesBetween,
  type InputVatSettings,
  type TrueUpPlan,
} from '@/lib/input-vat-db';

/**
 * Input VAT apportionment (docs/INPUT_VAT_APPORTIONMENT_DESIGN.md): settings (Company → Sales, owner or accountant), the ratio
 * hint for purchase forms, Purchase → Input VAT and the year-end adjustment. The claim on each purchase is made by the purchase
 * writer itself (commercial-docs.ts). Guard G20 keeps the rows; CG-T04 and CG-T05 check them.
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const today = sriLankaToday;
const money = (v: number) => v.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export type InputVatFormInfo = {
  enabled: boolean;
  /** The share a "Both" purchase dated today would claim, as a fraction, and how it is worked out. Null when there is none yet. */
  ratio: { num: string; den: string; label: string } | null;
  ratioProblem: string | null;
};

/** For bill, cash purchase and expense forms: whether to ask what the VAT is for, and the ratio a shared cost would use today. */
export async function getInputVatFormInfo(): Promise<InputVatFormInfo> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const s = await inputVatSettings(user.tenantId);
    if (!s.enabled) return { enabled: false, ratio: null, ratioProblem: null };
    const date = today();
    const month = MONTHS[Number(date.slice(5, 7)) - 1];
    try {
      const supplies = s.ratioMethod === 'month_to_date' ? await suppliesBetween(user.tenantId, `${date.slice(0, 7)}-01`, date) : { taxableCents: 0n, totalCents: 0n };
      const r = ratioForPosting({ method: s.ratioMethod, monthTaxableCents: supplies.taxableCents, monthTotalCents: supplies.totalCents, provisionalBp: s.provisionalRatioBp });
      const label =
        r.basis === 'month_to_date'
          ? `${month} sales so far: ${money(Number(supplies.taxableCents) / 100)} taxable of ${money(Number(supplies.totalCents) / 100)}`
          : r.basis === 'fallback_fixed'
            ? `No sales in ${month} yet, so the provisional ${(Number(r.num) / 100).toFixed(2)}% is used`
            : `Provisional ratio ${(Number(r.num) / 100).toFixed(2)}%`;
      return { enabled: true, ratio: { num: r.num.toString(), den: r.den.toString(), label }, ratioProblem: null };
    } catch (error) {
      return { enabled: true, ratio: null, ratioProblem: error instanceof Error ? error.message : 'No ratio yet.' };
    }
  });
}

const settingsSchema = z.object({
  enabled: z.boolean(),
  ratioMethod: z.enum(['month_to_date', 'fixed']),
  provisionalRatioPercent: z.number().min(0).max(100).nullable(),
  deMinimis: z.number().min(0).max(1_000_000_000),
  blockedTo: z.enum(['cost', 'account']),
  blockedAccountCode: z.string().max(20).nullable(),
  adjustmentAccountCode: z.string().min(1).max(20),
});

export async function saveInputVatSettings(input: z.input<typeof settingsSchema>): Promise<Result> {
  try {
    await assertPermission('company.sales_settings.write', 'write');
    const user = await requireTenantContext();
    const p = settingsSchema.parse(input);
    const bp = p.provisionalRatioPercent == null ? null : Math.round(p.provisionalRatioPercent * 100);
    if (p.enabled && p.ratioMethod === 'fixed' && bp == null) return { ok: false, error: 'Enter the provisional ratio of taxable sales.' };
    await withTenantContext(user.tenantId, async () => {
      const codes = [p.adjustmentAccountCode, ...(p.blockedTo === 'account' && p.blockedAccountCode ? [p.blockedAccountCode] : [])];
      for (const code of codes) {
        const [a] = await db()
          .select({ type: accounts.type })
          .from(accounts)
          .where(and(eq(accounts.tenantId, user.tenantId), eq(accounts.code, code), isNull(accounts.voidedAt)))
          .limit(1);
        // The adjustment account is created on first use when it is the default 6970.
        if (!a && !(code === '6970' && code === p.adjustmentAccountCode)) throw new Error(`Account ${code} is not in this company's chart.`);
        if (a && a.type !== 'expense') throw new Error(`Account ${code} must be an expense account.`);
      }
      if (p.blockedTo === 'account' && !p.blockedAccountCode) throw new Error('Pick the account for VAT that cannot be claimed.');
      await saveSettingsRow(user.tenantId, user.id, {
        enabled: p.enabled,
        ratioMethod: p.ratioMethod,
        provisionalRatioBp: bp,
        deMinimis: Math.round(p.deMinimis * 100) / 100,
        blockedTo: p.blockedTo,
        blockedAccountCode: p.blockedTo === 'account' ? p.blockedAccountCode : null,
        adjustmentAccountCode: p.adjustmentAccountCode,
      });
      await db().execute(sql`
        INSERT INTO audit_log(tenant_id,user_id,action,table_name,record_id,new_values,notes)
        VALUES (${user.tenantId}::uuid, ${user.id}::uuid, 'UPDATE', 'input_vat_settings', ${user.tenantId}::uuid,
                ${JSON.stringify({ ...p, provisionalRatioBp: bp })}::jsonb, 'Saved VAT on shared costs settings')`);
    });
    revalidatePath('/tax/vat');
    revalidatePath('/tax/input-vat');
    return { ok: true };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not save the VAT settings.') };
  }
}

export type InputVatOverview = {
  settings: InputVatSettings;
  years: { label: string; startDate: string; endDate: string }[];
  year: { label: string; startDate: string; endDate: string };
  months: ReturnType<typeof summariseByMonth>;
  documents: Awaited<ReturnType<typeof listApportionments>>;
  trueUps: Awaited<ReturnType<typeof listTrueUps>>;
  plan: TrueUpPlan;
  yearEnded: boolean;
};

async function yearsOf(tenantId: string) {
  const rows = await db()
    .select({ label: financialYears.label, startDate: financialYears.startDate, endDate: financialYears.endDate })
    .from(financialYears)
    .where(and(eq(financialYears.tenantId, tenantId), isNull(financialYears.voidedAt)));
  const list = rows.sort((a, b) => b.endDate.localeCompare(a.endDate));
  if (list.length > 0) return list;
  const y = today().slice(0, 4);
  return [{ label: y, startDate: `${y}-01-01`, endDate: `${y}-12-31` }];
}

export async function getInputVatOverview(yearEnd?: string): Promise<InputVatOverview> {
  await assertPermission('purchase.bills.read', 'read');
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const years = await yearsOf(user.tenantId);
    const now = today();
    const year = years.find((y) => y.endDate === yearEnd) ?? years.find((y) => y.startDate <= now && now <= y.endDate) ?? years[0]!;
    const [settings, documents, trueUps, plan] = await Promise.all([
      inputVatSettings(user.tenantId),
      listApportionments(user.tenantId, { from: year.startDate, to: year.endDate }),
      listTrueUps(user.tenantId),
      planTrueUp(user.tenantId, year.startDate, year.endDate),
    ]);
    return { settings, years, year, months: summariseByMonth(documents), documents, trueUps, plan, yearEnded: year.endDate < now };
  });
}

const trueUpSchema = z.object({
  yearStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  yearEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** What the person saw; the server works it out again and refuses a difference. */
  adjustment: z.number(),
  operationKey: z.string().min(8).max(200),
});

export async function postInputVatTrueUp(input: z.input<typeof trueUpSchema>): Promise<Result<{ adjustment: number }>> {
  try {
    await assertPermission('company.sales_settings.write', 'write');
    const user = await requireTenantContext();
    const p = trueUpSchema.parse(input);
    const result = await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey: p.operationKey, kind: 'input_vat_true_up', request: { yearStart: p.yearStart, yearEnd: p.yearEnd } }, async () => {
        await db().execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`input-vat-true-up:${user.tenantId}`}))`);
        const s = await inputVatSettings(user.tenantId);
        if (!s.enabled) return { ok: false as const, error: 'VAT on shared costs is off for this company.' };
        if (p.yearEnd > today()) return { ok: false as const, error: 'The year has not ended yet. Post the adjustment on or after its last day.' };
        const plan = await planTrueUp(user.tenantId, p.yearStart, p.yearEnd);
        if (plan.totalSupplies <= 0) return { ok: false as const, error: 'The year has no sales, so there is no ratio to adjust to.' };
        if (Math.round(plan.adjustment * 100) !== Math.round(p.adjustment * 100)) {
          return { ok: false as const, error: `The figures changed since you opened this page: the adjustment is now ${money(plan.adjustment)}. Check it and post again.` };
        }
        const [live] = (await db().execute(sql`
          SELECT 1 FROM input_vat_true_ups WHERE tenant_id = ${user.tenantId}::uuid AND year_end = ${p.yearEnd} AND reversed_transaction_id IS NULL`)) as unknown as unknown[];
        if (live) return { ok: false as const, error: 'This year already has an adjustment. Undo it first to post it again.' };

        const id = randomUUID();
        let transactionId: string | null = null;
        if (plan.adjustment !== 0) {
          const [vat] = await db()
            .select({ id: accounts.id, code: accounts.code, name: accounts.name })
            .from(accounts)
            .where(and(eq(accounts.tenantId, user.tenantId), eq(accounts.code, '2300'), isNull(accounts.voidedAt)))
            .limit(1);
          if (!vat) return { ok: false as const, error: 'This company has no input VAT account (2300).' };
          let [adj] = await db()
            .select({ id: accounts.id, code: accounts.code, name: accounts.name })
            .from(accounts)
            .where(and(eq(accounts.tenantId, user.tenantId), eq(accounts.code, s.adjustmentAccountCode), isNull(accounts.voidedAt)))
            .limit(1);
          if (!adj) {
            [adj] = await db()
              .insert(accounts)
              .values({ tenantId: user.tenantId, code: s.adjustmentAccountCode, name: 'Input VAT apportionment adjustment', type: 'expense', normalSide: 'debit' })
              .returning({ id: accounts.id, code: accounts.code, name: accounts.name });
          }
          const amount = Math.abs(plan.adjustment).toFixed(2);
          const up = plan.adjustment > 0;
          const memo = `Input VAT on shared costs, year to ${p.yearEnd}`;
          const posted = await postOperation({
            tenantId: user.tenantId,
            userId: user.id,
            operationKey: childKey(p.operationKey, 'entry'),
            kind: 'input_vat_true_up',
            source: { kind: 'input_vat_true_up', id },
            date: p.yearEnd,
            transaction: {
              accountingType: 'adjustment',
              direction: 'move_money',
              party: 'Inland Revenue',
              description: memo,
              amount,
              paymentMethod: 'Other',
              paymentAccountId: vat.id,
              categoryCode: adj!.code,
              categoryName: adj!.name,
              categorySource: 'input_vat',
            },
            memo,
            lines: [
              { accountId: up ? vat.id : adj!.id, side: 'debit', amount, memo },
              { accountId: up ? adj!.id : vat.id, side: 'credit', amount, memo },
            ],
            audit: { action: 'CREATE', tableName: 'input_vat_true_ups', recordId: id, newValues: { ...plan }, notes: memo },
          });
          transactionId = posted.transactionId;
        }
        await db().execute(sql`
          INSERT INTO input_vat_true_ups(id,tenant_id,year_start,year_end,taxable_supplies,total_supplies,common_vat,claimed,entitlement,adjustment,adjustment_account_code,transaction_id,created_by)
          VALUES (${id}::uuid, ${user.tenantId}::uuid, ${p.yearStart}, ${p.yearEnd}, ${plan.taxableSupplies.toFixed(2)}, ${plan.totalSupplies.toFixed(2)},
                  ${plan.commonVat.toFixed(2)}, ${plan.claimed.toFixed(2)}, ${plan.entitlement.toFixed(2)}, ${plan.adjustment.toFixed(2)},
                  ${s.adjustmentAccountCode}, ${transactionId}, ${user.id}::uuid)`);
        return { ok: true as const, adjustment: plan.adjustment };
      }),
    );
    revalidatePath('/tax/input-vat');
    revalidatePath('/journal');
    revalidatePath('/reports');
    return result;
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not post the adjustment.') };
  }
}

/** The Company → Sales form ("VAT on shared costs"): the same checks as saveInputVatSettings. */
export async function saveInputVatSettingsFromForm(formData: FormData): Promise<Result> {
  const num = (name: string) => {
    const raw = String(formData.get(name) ?? '').replace(/[^0-9.]/g, '');
    return raw === '' ? null : Number(raw);
  };
  const blockedTo = formData.get('blockedTo') === 'account' ? 'account' : 'cost';
  return saveInputVatSettings({
    enabled: formData.get('enabled') === 'on',
    ratioMethod: formData.get('ratioMethod') === 'month_to_date' ? 'month_to_date' : 'fixed',
    provisionalRatioPercent: num('provisionalRatioPercent'),
    deMinimis: num('deMinimis') ?? 0,
    blockedTo,
    blockedAccountCode: blockedTo === 'account' ? String(formData.get('blockedAccountCode') ?? '') || null : null,
    adjustmentAccountCode: String(formData.get('adjustmentAccountCode') ?? '6970') || '6970',
  });
}

/** Company → Sales: the saved settings and the company's expense accounts for the account pickers. */
export async function getInputVatSettingsForPage() {
  await assertPermission('company.sales_settings.read', 'read');
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const [settings, list] = await Promise.all([
      inputVatSettings(user.tenantId),
      db()
        .select({ code: accounts.code, name: accounts.name })
        .from(accounts)
        .where(and(eq(accounts.tenantId, user.tenantId), eq(accounts.type, 'expense'), isNull(accounts.voidedAt))),
    ]);
    const { saved: _saved, ...rest } = settings;
    return { settings: rest, expenseAccounts: list.sort((a, b) => a.code.localeCompare(b.code)) };
  });
}
