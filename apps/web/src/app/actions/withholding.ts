'use server';

/**
 * Withholding tax on supplier payments (docs/WITHHOLDING_TAX_DESIGN.md): supplier rates, the payment preview,
 * the register, paying a month to the IRD and the certificate.
 */
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireTenantContext } from '@bookone/auth';
import { accounts, and, asc, businessDocuments, db, eq, inArray, isNull, parties, sql, transactions, withTenantContext, withholdingDeductions } from '@bookone/db';
import { childKey, postOperation } from '@bookone/ledger-core';
import { assertPermission } from '@/lib/access';
import { userMessageForError } from '@/lib/coreguard-errors';
import { oncePerForm } from '@/lib/operation';
import { assertEligiblePaymentTender } from '@/lib/payment-tender';
import { ratePercent, withholdingSchedule, type WithholdingSchedule } from '@/lib/withholding';
import { monthTotals, monthsOf, planWithholding, registerRows, withholdingAccount, type WithholdingMonth, type WithholdingRow } from '@/lib/withholding-db';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const round2 = (n: number) => Math.round(n * 100) / 100;
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

// ── Supplier settings ──

export type SupplierWithholdingSettings = { partyId: string; ratePercent: string; threshold: number; kind: string };

export async function getSupplierWithholdingSettings(partyId: string): Promise<SupplierWithholdingSettings | null> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const [p] = await db()
      .select({ rateBp: parties.whtRateBp, threshold: parties.whtThreshold, kind: parties.whtKind })
      .from(parties)
      .where(and(eq(parties.tenantId, user.tenantId), eq(parties.id, z.string().uuid().parse(partyId))))
      .limit(1);
    if (!p) return null;
    return { partyId, ratePercent: p.rateBp ? ratePercent(p.rateBp) : '', threshold: Number(p.threshold ?? 0), kind: p.kind ?? '' };
  });
}

const settingsSchema = z.object({
  partyId: z.string().uuid(),
  keep: z.boolean(),
  ratePercent: z.number().gt(0, 'Enter a rate above 0 %.').max(50, 'A rate above 50 % is not a withholding rate.').optional(),
  threshold: z.number().min(0, 'The threshold cannot be negative.').optional(),
  kind: z.string().trim().max(120).optional(),
});

export async function saveSupplierWithholding(input: z.input<typeof settingsSchema>): Promise<Result> {
  try {
    await assertPermission('purchase.payments.write', 'write');
    const parsed = settingsSchema.parse(input);
    if (parsed.keep && !parsed.ratePercent) return { ok: false, error: 'Enter the rate to keep.' };
    if (parsed.keep && !parsed.kind) return { ok: false, error: 'Say what the tax is kept for; it is printed on the certificate.' };
    const user = await requireTenantContext();
    await withTenantContext(user.tenantId, async () => {
      const rateBp = parsed.keep ? Math.round(parsed.ratePercent! * 100) : null;
      const updated = await db()
        .update(parties)
        .set({
          whtRateBp: rateBp,
          whtThreshold: (parsed.keep ? (parsed.threshold ?? 0) : 0).toFixed(2),
          whtKind: parsed.keep ? parsed.kind! : null,
          updatedAt: new Date(),
        })
        .where(and(eq(parties.tenantId, user.tenantId), eq(parties.id, parsed.partyId), isNull(parties.voidedAt)))
        .returning({ id: parties.id });
      if (!updated.length) throw new Error('Supplier not found.');
    });
    revalidatePath('/parties/vendors');
    revalidatePath('/purchase/payments/new');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Could not save the withholding tax setting.') };
  }
}

// ── Pay suppliers: what will be kept ──

export type WithholdingPreview = {
  partyId: string;
  supplier: string;
  kind: string | null;
  ratePercent: string;
  threshold: number;
  due: number;
  perBill: { documentId: string; kept: number }[];
};

export async function previewWithholding(input: {
  paymentDate: string;
  allocations: { documentId: string; amount: number }[];
}): Promise<WithholdingPreview[]> {
  const user = await requireTenantContext();
  const date = dateSchema.parse(input.paymentDate);
  const allocations = z.array(z.object({ documentId: z.string().uuid(), amount: z.number().positive() })).max(500).parse(input.allocations);
  if (!allocations.length) return [];
  return withTenantContext(user.tenantId, async () => {
    const docs = await db()
      .select({ id: businessDocuments.id, partyId: businessDocuments.partyId })
      .from(businessDocuments)
      .where(and(eq(businessDocuments.tenantId, user.tenantId), inArray(businessDocuments.id, allocations.map((a) => a.documentId))));
    const partyOf = new Map(docs.map((d) => [d.id, d.partyId]));
    const byParty = new Map<string, { documentId: string; gross: number }[]>();
    for (const a of allocations) {
      const p = partyOf.get(a.documentId);
      if (p) byParty.set(p, [...(byParty.get(p) ?? []), { documentId: a.documentId, gross: a.amount }]);
    }
    const out: WithholdingPreview[] = [];
    for (const [partyId, bills] of byParty) {
      const plan = await planWithholding({ tenantId: user.tenantId, partyId, date, bills });
      if (!plan?.rateBp) continue;
      out.push({
        partyId,
        supplier: plan.name,
        kind: plan.kind,
        ratePercent: ratePercent(plan.rateBp),
        threshold: plan.threshold,
        due: plan.due,
        perBill: plan.perBill.map((b) => ({ documentId: b.documentId, kept: b.kept })),
      });
    }
    return out;
  });
}

// ── The register ──

export type { WithholdingMonth, WithholdingRow } from '@/lib/withholding-db';

export async function listWithholding(filter?: { month?: string }): Promise<{ rows: WithholdingRow[]; months: WithholdingMonth[] }> {
  const user = await requireTenantContext();
  await assertPermission('purchase.payments', 'read');
  const month = filter?.month ? monthSchema.parse(filter.month) : undefined;
  return withTenantContext(user.tenantId, async () => {
    const all = await registerRows(user.tenantId, {});
    return { rows: month ? all.filter((r) => r.month === month) : all, months: monthsOf(all) };
  });
}

/** The company's name, TIN and address for certificates and the IRD schedule. */
async function companyFacts(tenantId: string) {
  const company = (await db().execute(sql`
    SELECT t.name, cp.tin, cp.address FROM tenants t
      LEFT JOIN LATERAL (SELECT to_jsonb(c) ->> 'tin' AS tin, to_jsonb(c) ->> 'address' AS address FROM company_profiles c WHERE c.tenant_id = t.id LIMIT 1) cp ON true
     WHERE t.id = ${tenantId}::uuid
  `)) as unknown as { name: string; tin: string | null; address: string | null }[];
  return { name: company[0]?.name ?? '', tin: company[0]?.tin ?? null, address: company[0]?.address ?? null };
}

export type WithholdingScheduleView = WithholdingSchedule & {
  company: { name: string; tin: string | null; address: string | null };
  remittance: { on: string; reference: string | null } | null;
};

/** The month's schedule for the IRD: one line per supplier (what they were paid in the month, tax kept, certificates). */
export async function getWithholdingSchedule(month: string): Promise<WithholdingScheduleView> {
  const user = await requireTenantContext();
  await assertPermission('purchase.payments', 'read');
  const m = monthSchema.parse(month);
  return withTenantContext(user.tenantId, async () => {
    const rows = await registerRows(user.tenantId, { month: m });
    const ids = [...new Set(rows.map((r) => r.partyId))];
    const people = ids.length
      ? await db()
          .select({ id: parties.id, tin: parties.tin, taxId: parties.taxId, nic: parties.nic, address: parties.address, line1: parties.addressLine1, city: parties.city })
          .from(parties)
          .where(inArray(parties.id, ids))
      : [];
    const gross = new Map<string, number>();
    for (const id of ids) gross.set(id, (await monthTotals(user.tenantId, id, m)).gross);
    const schedule = withholdingSchedule(
      m,
      rows.map((r) => {
        const p = people.find((x) => x.id === r.partyId);
        return {
          partyId: r.partyId,
          supplier: r.supplier,
          tin: p?.tin ?? p?.taxId ?? null,
          nic: p?.nic ?? null,
          address: p?.address ?? ([p?.line1, p?.city].filter(Boolean).join(', ') || null),
          kind: r.kind,
          ratePercent: r.ratePercent,
          certificateNumber: r.certificateNumber,
          deductedOn: r.deductedOn,
          monthGross: gross.get(r.partyId) ?? r.gross,
          amount: r.amount,
          status: r.status,
        };
      }),
    );
    const paid = rows.find((r) => r.status === 'paid' && r.remittedOn);
    return {
      ...schedule,
      company: await companyFacts(user.tenantId),
      remittance: paid ? { on: paid.remittedOn!, reference: paid.remittanceReference } : null,
    };
  });
}

export type WithholdingCertificate = WithholdingRow & {
  company: { name: string; tin: string | null; address: string | null };
  /** What the supplier was paid in the month and the tax kept in the month: the basis of the tax. */
  month: string;
  monthGross: number;
  monthKept: number;
  supplierTin: string | null;
  supplierAddress: string | null;
  paidToSupplier: number;
};

export async function getWithholdingCertificate(id: string): Promise<WithholdingCertificate | null> {
  const user = await requireTenantContext();
  await assertPermission('purchase.payments', 'read');
  return withTenantContext(user.tenantId, async () => {
    const [row] = await registerRows(user.tenantId, { id: z.string().uuid().parse(id) });
    if (!row) return null;
    const [p] = await db()
      .select({ tin: parties.tin, taxId: parties.taxId, address: parties.address, line1: parties.addressLine1, city: parties.city })
      .from(parties)
      .where(eq(parties.id, row.partyId))
      .limit(1);
    const totals = await monthTotals(user.tenantId, row.partyId, row.month);
    return {
      ...row,
      company: await companyFacts(user.tenantId),
      monthGross: totals.gross,
      monthKept: totals.kept,
      supplierTin: p?.tin ?? p?.taxId ?? null,
      supplierAddress: p?.address ?? ([p?.line1, p?.city].filter(Boolean).join(', ') || null),
      paidToSupplier: round2(row.gross - row.amount),
    };
  });
}

// ── Paying a month to the IRD ──

const remitSchema = z.object({
  month: monthSchema,
  paymentAccountCode: z.string().min(1).max(20),
  date: dateSchema,
  reference: z.string().trim().min(1, 'Enter the IRD payment reference.').max(80),
  operationKey: z.string().min(16).max(80),
});

/** Dr withholding tax payable / Cr bank for every deduction of the month not yet paid; marks them paid (G16 lets this happen once). */
export async function remitWithholding(input: z.input<typeof remitSchema>): Promise<Result<{ transactionId: string; amount: number }>> {
  try {
    await assertPermission('purchase.payments.write', 'write');
    const parsed = remitSchema.parse(input);
    const user = await requireTenantContext();
    const out = await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey: parsed.operationKey, kind: 'wht_remittance', request: { ...parsed, operationKey: undefined } }, async () => {
        await db().execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`wht-remit:${user.tenantId}:${parsed.month}`}))`);
        const open = await db()
          .select({ id: withholdingDeductions.id, amount: withholdingDeductions.amount, deductedOn: withholdingDeductions.deductedOn, accountId: withholdingDeductions.accountId })
          .from(withholdingDeductions)
          .innerJoin(transactions, eq(transactions.id, withholdingDeductions.paymentTransactionId))
          .where(
            and(
              eq(withholdingDeductions.tenantId, user.tenantId),
              eq(withholdingDeductions.month, parsed.month),
              isNull(withholdingDeductions.remittanceTransactionId),
              isNull(transactions.reversedByTransactionId),
              isNull(transactions.voidedAt),
            ),
          )
          .for('update', { of: withholdingDeductions });
        if (!open.length) throw new Error(`Nothing kept in ${parsed.month} is left to pay to the IRD.`);
        const last = open.map((o) => o.deductedOn).sort().at(-1)!;
        if (parsed.date < last) throw new Error(`Tax kept on ${last} is paid to the IRD on or after that day.`);
        const amount = round2(open.reduce((s, o) => s + Number(o.amount), 0));
        const [bank] = await db()
          .select({ id: accounts.id, code: accounts.code, name: accounts.name, type: accounts.type, isActive: accounts.isActive })
          .from(accounts)
          .where(and(eq(accounts.tenantId, user.tenantId), eq(accounts.code, parsed.paymentAccountCode), isNull(accounts.voidedAt)))
          .limit(1);
        if (!bank) throw new Error(`Account ${parsed.paymentAccountCode} not found.`);
        assertEligiblePaymentTender(bank);
        const wht = await withholdingAccount(user.tenantId);
        const accountIds = [...new Set(open.map((o) => o.accountId))];
        const memo = `Withholding tax kept in ${parsed.month} paid to the IRD (${parsed.reference})`;
        const posted = await postOperation({
          tenantId: user.tenantId,
          userId: user.id,
          operationKey: childKey(parsed.operationKey, 'entry'),
          kind: 'payment',
          date: parsed.date,
          transaction: {
            accountingType: 'payment',
            direction: 'money_out',
            party: 'Inland Revenue Department',
            description: memo,
            paymentMethod: bank.code === '1000' ? 'Cash' : 'Bank',
            paymentAccountId: bank.id,
            categoryCode: wht.code,
            categoryName: wht.name,
            categoryConfidence: '1.00',
            categorySource: 'withholding',
            invoiceRef: parsed.reference,
          },
          memo,
          lines: [
            // Deductions of one month were credited to the account of their day; normally one account.
            ...accountIds.map((accountId) => ({
              accountId,
              side: 'debit' as const,
              amount: round2(open.filter((o) => o.accountId === accountId).reduce((s, o) => s + Number(o.amount), 0)).toFixed(2),
              memo,
            })),
            { accountId: bank.id, side: 'credit' as const, amount: amount.toFixed(2), memo },
          ],
          audit: { action: 'CREATE', tableName: 'withholding_deductions', newValues: { month: parsed.month, amount, reference: parsed.reference }, notes: memo },
        });
        await db()
          .update(withholdingDeductions)
          .set({ remittanceTransactionId: posted.transactionId, remittedOn: parsed.date, remittanceReference: parsed.reference })
          .where(inArray(withholdingDeductions.id, open.map((o) => o.id)));
        return { ok: true as const, transactionId: posted.transactionId, amount };
      }),
    );
    revalidatePath('/purchase/withholding');
    revalidatePath('/journal');
    revalidatePath('/reports');
    return { ok: true, transactionId: (out as { transactionId: string }).transactionId, amount: (out as { amount: number }).amount };
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Could not record the payment to the IRD.') };
  }
}
