'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { assertEligiblePaymentTender } from '@/lib/payment-tender';
import { isTwoDecimalCurrencyAmount, PAYMENT_INVALID_AMOUNT_MESSAGE } from '@bookone/accounting';
import { requireTenantContext } from '@bookone/auth';
import { accounts, and, auditLog, businessDocuments, db, eq, inArray, isNull, parties, settlementAllocations, sql, withTenantContext } from '@bookone/db';
import { childKey, postOperation, type THIRD_PARTY_REASONS } from '@bookone/ledger-core';
import { assertPermission, getMyAccess } from '@/lib/access';
import { userMessageForError } from '@/lib/coreguard-errors';
import { assertDimensionScope } from '@/lib/dimension-scope';
import { oncePerForm } from '@/lib/operation';
import { attachmentIdOf, loadThirdPartyRules, payersOfInvoice } from '@/lib/third-party';
import { thirdPartyReasonLabel } from '@/lib/third-party-rules';

const REFUND_APPROVAL = 'sales.third_party_refund.approve';
const cents = (amount: number) => Math.round(amount * 100);
const lkr = (c: number) => (c / 100).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export type DocumentPayment = {
  transactionId: string;
  date: string;
  amount: number;
  payerName: string;
  thirdParty: boolean;
  reason: string | null;
  reference: string | null;
  isRefund: boolean;
};

/** Payments matched to an invoice or credit note, without undone ones. */
export async function listDocumentPayments(documentId: string): Promise<DocumentPayment[]> {
  const user = await requireTenantContext();
  await assertPermission('sales.invoices.read', 'read');
  return withTenantContext(user.tenantId, async () => {
    const rows = (await db().execute(sql`
      SELECT t.id, t.date::text AS date, sa.allocated_amount AS amount, COALESCE(now_p.name, p.name) AS payer, sa.third_party, sa.third_party_reason AS reason,
             sa.third_party_reference AS reference, bd.document_type = 'sales_return' AS refund
        FROM settlement_allocations sa
        JOIN business_documents bd ON bd.tenant_id = sa.tenant_id AND bd.transaction_id = sa.invoice_transaction_id
        JOIN transactions t ON t.id = sa.payment_transaction_id
        LEFT JOIN parties p ON p.id = COALESCE(sa.payer_party_id, bd.party_id)
        LEFT JOIN parties now_p ON now_p.id = p.merged_into_id
       WHERE sa.tenant_id = ${user.tenantId}::uuid AND bd.id = ${z.string().uuid().parse(documentId)}::uuid AND sa.voided_at IS NULL
         AND sa.reverses_allocation_id IS NULL AND NOT EXISTS (SELECT 1 FROM settlement_allocations x WHERE x.reverses_allocation_id = sa.id)
         AND NOT EXISTS (SELECT 1 FROM business_documents o WHERE o.tenant_id = sa.tenant_id AND o.transaction_id = sa.payment_transaction_id)
       ORDER BY t.date, sa.created_at`)) as unknown as {
      id: string; date: string; amount: string; payer: string | null; third_party: string; reason: string | null; reference: string | null; refund: boolean;
    }[];
    return rows.map((r) => ({
      transactionId: r.id, date: r.date.slice(0, 10), amount: Number(r.amount), payerName: r.payer ?? 'Unknown', thirdParty: r.third_party === '1',
      reason: thirdPartyReasonLabel(r.reason), reference: r.reference, isRefund: r.refund,
    }));
  });
}

async function loadCreditNote(tenantId: string, id: string) {
  const [note] = await db()
    .select({
      id: businessDocuments.id, number: businessDocuments.documentNumber, type: businessDocuments.documentType, partyId: businessDocuments.partyId,
      transactionId: businessDocuments.transactionId, postedAt: businessDocuments.postedAt, balanceDue: businessDocuments.balanceDue,
      sourceId: businessDocuments.sourceDocumentId, locationId: businessDocuments.locationId, brandId: businessDocuments.brandId,
    })
    .from(businessDocuments)
    .where(and(eq(businessDocuments.tenantId, tenantId), eq(businessDocuments.id, id), isNull(businessDocuments.voidedAt)))
    .limit(1);
  if (!note || note.type !== 'sales_return' || !note.transactionId || !note.postedAt || !note.partyId) throw new Error('This return has no customer credit to refund.');
  const [customer] = await db().select({ id: parties.id, name: parties.name, into: parties.mergedIntoId }).from(parties).where(eq(parties.id, note.partyId));
  const [merged] = customer!.into ? await db().select({ id: parties.id, name: parties.name }).from(parties).where(eq(parties.id, customer!.into)) : [];
  return { ...note, transactionId: note.transactionId, customer: merged ?? customer!, balance: cents(Number(note.balanceDue)) };
}

export type RefundOptions = {
  balance: number;
  canApprove: boolean;
  /** `amount` is what this person can get; `free` is the part that needs no approval. */
  payees: { partyId: string; name: string; amount: number; free: number; needsApproval: boolean }[];
};

/** Who can be refunded for a customer credit: whoever paid the invoice first, the customer with an approval (BR-2). */
async function refundPayees(tenantId: string, note: Awaited<ReturnType<typeof loadCreditNote>>) {
  const payers = note.sourceId ? await payersOfInvoice(tenantId, note.sourceId) : [];
  if (!payers.some((p) => p.thirdParty)) return { payers, rows: [{ ...note.customer, free: note.balance, limit: note.balance }] };
  const rows = payers.filter((p) => p.partyId !== note.customer.id).map((p) => ({ id: p.partyId, name: p.name, free: Math.min(p.left, note.balance), limit: Math.min(p.left, note.balance) }));
  const own = payers.find((p) => p.partyId === note.customer.id)?.left ?? 0;
  return { payers, rows: [...rows, { ...note.customer, free: Math.min(own, note.balance), limit: note.balance }] };
}

export async function getRefundOptions(creditNoteId: string): Promise<RefundOptions | null> {
  const user = await requireTenantContext();
  await assertPermission('sales.returns.read', 'read');
  return withTenantContext(user.tenantId, async () => {
    const note = await loadCreditNote(user.tenantId, z.string().uuid().parse(creditNoteId)).catch(() => null);
    if (!note || note.balance <= 0) return null;
    const { rows } = await refundPayees(user.tenantId, note);
    return {
      balance: note.balance / 100,
      canApprove: Boolean((await getMyAccess())?.allows(REFUND_APPROVAL, 'write')),
      payees: rows
        .filter((r) => r.limit > 0)
        .map((r) => ({ partyId: r.id, name: r.name, amount: r.limit / 100, free: r.free / 100, needsApproval: r.free <= 0 })),
    };
  });
}

const refundSchema = z.object({
  creditNoteId: z.string().uuid(),
  payeePartyId: z.string().uuid(),
  amount: z.number().positive().refine(isTwoDecimalCurrencyAmount, PAYMENT_INVALID_AMOUNT_MESSAGE),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  paymentAccountCode: z.string().min(1).max(20),
  operationKey: z.string(),
  approvalReason: z.string().max(500).optional(),
  attachmentRef: z.string().max(500).optional(),
});

/** Pays an open customer credit out of cash or bank: Dr customer / Cr bank. The customer's account is debited, whoever gets the money. */
export async function refundCustomerCredit(input: z.infer<typeof refundSchema>): Promise<{ ok: boolean; error?: string; transactionId?: string }> {
  try {
    const { operationKey, ...parsed } = refundSchema.parse(input);
    await assertPermission('sales.payments.write', 'write');
    const user = await requireTenantContext();
    const { tenantId } = user;
    const result = await withTenantContext(tenantId, () =>
      oncePerForm({ tenantId, operationKey, kind: 'customer_refund', request: parsed }, async () => {
        const first = await loadCreditNote(tenantId, parsed.creditNoteId);
        await assertDimensionScope({ locationId: first.locationId, brandId: first.brandId });
        const ids = [first.id, ...(first.sourceId ? [first.sourceId] : [])];
        // The invoice too: two refunds of one invoice must see each other.
        await db().select({ id: businessDocuments.id }).from(businessDocuments).where(inArray(businessDocuments.id, ids)).orderBy(businessDocuments.id).for('update');
        const note = await loadCreditNote(tenantId, parsed.creditNoteId);
        const amount = cents(parsed.amount);
        if (amount > note.balance) throw new Error(`Only LKR ${lkr(note.balance)} of this credit is left.`);

        const { payers, rows } = await refundPayees(tenantId, note);
        const payee = rows.find((r) => r.id === parsed.payeePartyId);
        if (!payee) throw new Error('Refund the customer or who paid the invoice.');
        const toCustomer = payee.id === note.customer.id;
        const override = amount > payee.free;
        if (override && !toCustomer) throw new Error(`${payee.name} can get back LKR ${lkr(payee.free)}: what they paid, less what they already had back.`);
        if (override) {
          const others = payers.filter((p) => p.thirdParty).map((p) => p.name).join(', ');
          const allowed = await assertPermission(REFUND_APPROVAL, 'write').then(() => true, () => false);
          if (!allowed) throw new Error(`The money came from ${others}. Refund them, or ask an owner or an admin to approve a refund to ${note.customer.name}.`);
          if (!parsed.approvalReason?.trim()) throw new Error(`The money came from ${others}. Add a reason for refunding ${note.customer.name}.`);
          if (!parsed.attachmentRef) throw new Error('Attach a proof, such as the payer’s written request.');
        }
        const attachmentId = attachmentIdOf(tenantId, parsed.attachmentRef);

        const found = await db().select().from(accounts).where(and(eq(accounts.tenantId, tenantId), inArray(accounts.code, [parsed.paymentAccountCode, '1300']), isNull(accounts.voidedAt)));
        const bank = found.find((a) => a.code === parsed.paymentAccountCode);
        const receivable = found.find((a) => a.code === '1300');
        if (!bank || !receivable) throw new Error('Choose the account the money goes out of.');
        assertEligiblePaymentTender(bank);

        const payer = payers.find((p) => p.partyId === payee.id);
        const memo = `Refund of ${note.number}${toCustomer ? '' : ` to ${payee.name}, who paid`}`.slice(0, 500);
        const posted = await postOperation({
          tenantId,
          userId: user.id,
          operationKey: childKey(operationKey, 'entry'),
          kind: 'payment',
          date: parsed.date,
          partyId: note.customer.id,
          transaction: {
            accountingType: 'payment', direction: 'money_out', party: note.customer.name, description: memo,
            paymentMethod: bank.code === '1000' ? 'Cash' : bank.code === '1200' ? 'Card' : 'Bank', paymentAccountId: bank.id, receiptRef: parsed.attachmentRef,
            categoryCode: receivable.code, categoryName: receivable.name, categoryConfidence: '1.00', categorySource: 'allocation', invoiceRef: note.number,
            brandId: note.brandId ?? undefined, locationId: note.locationId ?? undefined,
          },
          memo,
          lines: [
            { accountId: receivable.id, side: 'debit', amount: (amount / 100).toFixed(2), memo },
            { accountId: bank.id, side: 'credit', amount: (amount / 100).toFixed(2), memo },
          ],
          allocations: [
            {
              invoiceTransactionId: note.transactionId, amount: (amount / 100).toFixed(2), payerPartyId: payee.id, attachmentId,
              thirdParty: toCustomer || !payer?.reference ? undefined : { reason: payer.reason as (typeof THIRD_PARTY_REASONS)[number], reference: payer.reference, note: payer.note ?? undefined },
            },
          ],
          audit: { action: 'REFUND', tableName: 'business_documents', recordId: note.id, newValues: { payee: payee.name, amount: parsed.amount }, notes: memo },
        });
        if (override) {
          const [row] = await db().select({ id: settlementAllocations.id }).from(settlementAllocations).where(and(eq(settlementAllocations.tenantId, tenantId), eq(settlementAllocations.paymentTransactionId, posted.transactionId)));
          await db().insert(auditLog).values({
            tenantId, userId: user.id, action: 'APPROVE_THIRD_PARTY_REFUND', tableName: 'settlement_allocations', recordId: row!.id,
            newValues: { creditNote: note.number, payee: note.customer.name, amount: parsed.amount }, notes: parsed.approvalReason!.trim(),
          });
        }
        return { ok: true, transactionId: posted.transactionId };
      }),
    );
    for (const path of ['/sales/returns', '/sales/payments', '/transactions', '/journal', '/reports', '/sales/aging']) revalidatePath(path);
    return result;
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not record the refund.') };
  }
}

export type ThirdPartyFormOptions = { rules: { allowed: boolean; attachmentRequired: boolean; vatRegistered: boolean }; people: { id: string; name: string }[] };

/** For the receive payment form: the company's rules and who can have paid. */
export async function getThirdPartyFormOptions(): Promise<ThirdPartyFormOptions> {
  const user = await requireTenantContext();
  await assertPermission('sales.payments.read', 'read');
  return withTenantContext(user.tenantId, async () => {
    const { allowed, attachmentRequired, vatRegistered } = await loadThirdPartyRules(user.tenantId);
    const people = allowed
      ? await db().select({ id: parties.id, name: parties.name }).from(parties).where(and(eq(parties.tenantId, user.tenantId), isNull(parties.voidedAt), isNull(parties.mergedIntoId))).orderBy(parties.name)
      : [];
    return { rules: { allowed, attachmentRequired, vatRegistered }, people };
  });
}
