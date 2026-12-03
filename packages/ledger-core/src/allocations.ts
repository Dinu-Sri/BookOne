/**
 * Matching payments to invoices and bills (guide Step 8, BR-1 and BR-2). Locks the payment first, then the document, and changes
 * paid_amount and balance_due by exactly the allocated amount. An allocation never changes; undo is a reversing row.
 */
import { and, auditLog, businessDocuments, db, eq, inArray, isNull, parties, settlementAllocations, sql, transactions } from '@bookone/db';
import { ValidationError, toLedgerError } from './errors';
import { fromCents, toCents } from './money';

export const THIRD_PARTY_REASONS = ['parent_company', 'group_company', 'director_or_owner', 'insurer', 'family_member', 'agent_or_broker', 'other'] as const;

export interface AllocationInput {
  /** The posting of the invoice, bill or credit note that this settles. */
  invoiceTransactionId: string;
  amount: string;
  /** Who paid, or who got the refund. Left out: who the payment is already from, else the customer or supplier on the document. */
  payerPartyId?: string;
  /** Required when the payer is not the customer or supplier on the document. */
  thirdParty?: { reason: (typeof THIRD_PARTY_REASONS)[number]; reference: string; note?: string };
  attachmentId?: string;
}

type Target = { tenantId: string; operationKey: string; paymentTransactionId: string };
export type AllocationResult = { allocationId: string; paidAmount: string; balanceDue: string };

/** The party that a merged duplicate is now. */
async function currentParty(tenantId: string, id: string): Promise<string> {
  const [row] = await db().select({ id: parties.id, into: parties.mergedIntoId }).from(parties).where(and(eq(parties.tenantId, tenantId), eq(parties.id, id)));
  return row?.into ?? id;
}

const settle = async (tenantId: string, documentId: string, delta: bigint): Promise<{ paidAmount: string; balanceDue: string }> => {
  const [doc] = await db().select().from(businessDocuments).where(and(eq(businessDocuments.tenantId, tenantId), eq(businessDocuments.id, documentId)));
  const paid = toCents(doc!.paidAmount) + delta;
  const due = toCents(doc!.balanceDue) - delta;
  const amounts = { paidAmount: fromCents(paid), balanceDue: fromCents(due) };
  await db()
    .update(businessDocuments)
    .set({ ...amounts, status: due <= 0n ? 'paid' : paid <= 0n ? 'open' : 'partial', updatedAt: new Date() })
    .where(and(eq(businessDocuments.tenantId, tenantId), eq(businessDocuments.id, documentId)));
  return amounts;
};

const rowsOf = async <T>(query: ReturnType<typeof sql>): Promise<T[]> => (await db().execute(query)) as unknown as T[];

/** Inside the caller's transaction, which must hold the operation key. */
export async function allocate(input: Target & AllocationInput): Promise<AllocationResult> {
  const { tenantId, paymentTransactionId, invoiceTransactionId } = input;
  const cents = toCents(input.amount);
  if (cents <= 0n) throw new ValidationError('An allocation needs an amount.');
  try {
    const [payment] = await db()
      .select({ id: transactions.id, amount: transactions.amount, reversedBy: transactions.reversedByTransactionId, reverses: transactions.reversesTransactionId })
      .from(transactions)
      .where(and(eq(transactions.tenantId, tenantId), eq(transactions.id, paymentTransactionId), isNull(transactions.voidedAt)))
      .for('update');
    if (!payment) throw new ValidationError('The payment was not found.');
    if (payment.reversedBy || payment.reverses) throw new ValidationError('A reversed payment cannot be allocated.');
    const [doc] = await db()
      .select()
      .from(businessDocuments)
      .where(and(eq(businessDocuments.tenantId, tenantId), eq(businessDocuments.transactionId, invoiceTransactionId), isNull(businessDocuments.voidedAt)))
      .for('update');
    if (!doc?.postedAt) throw new ValidationError('The invoice or bill was not found, or is not posted.');
    if (!doc.partyId) throw new ValidationError('The invoice or bill names no customer or supplier.');

    // What the entry put on customers or suppliers; the same amount whether it is a receipt, a payment, a credit note or a refund.
    const [used] = await rowsOf<{ control: string; allocated: string; payer: string | null }>(sql`
      SELECT COALESCE((SELECT abs(SUM(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END))
                FROM journal_entries je JOIN journal_lines l ON l.journal_entry_id = je.id JOIN accounts a ON a.id = l.account_id
               WHERE je.tenant_id = ${tenantId}::uuid AND je.transaction_id = ${paymentTransactionId}::uuid AND a.control_role IN ('ar','ap')), 0)::numeric(18,2)::text AS control,
             COALESCE(SUM(CASE WHEN sa.reverses_allocation_id IS NULL THEN sa.allocated_amount ELSE -sa.allocated_amount END), 0)::numeric(18,2)::text AS allocated,
             (array_agg(sa.payer_party_id ORDER BY sa.created_at) FILTER (WHERE sa.payer_party_id IS NOT NULL))[1]::text AS payer
        FROM settlement_allocations sa
       WHERE sa.tenant_id = ${tenantId}::uuid AND sa.payment_transaction_id = ${paymentTransactionId}::uuid AND sa.voided_at IS NULL`);
    const control = toCents(used!.control);
    const left = (control === 0n ? toCents(payment.amount) : control) - toCents(used!.allocated);
    if (cents > left) throw new ValidationError(`Only ${fromCents(left)} of this payment is left to allocate.`);
    const due = toCents(doc.balanceDue);
    if (cents > due) throw new ValidationError(`${fromCents(cents)} is more than the ${fromCents(due)} still open on ${doc.documentNumber}.`);

    const debtor = await currentParty(tenantId, doc.partyId);
    const before = used!.payer ? await currentParty(tenantId, used!.payer) : null;
    const payer = input.payerPartyId ? await currentParty(tenantId, input.payerPartyId) : (before ?? debtor);
    if (before && payer !== before) throw new ValidationError('This payment came from another party.');
    const third = payer === debtor ? undefined : input.thirdParty;
    const [row] = await db()
      .insert(settlementAllocations)
      .values({
        tenantId, paymentTransactionId, invoiceTransactionId, allocatedAmount: fromCents(cents), operationKey: input.operationKey,
        payerPartyId: payer, debtorPartyId: debtor, thirdParty: third ? '1' : '0', thirdPartyReason: third?.reason,
        thirdPartyReference: third?.reference.trim(), thirdPartyNote: third?.note?.trim() || null, thirdPartyAttachmentId: input.attachmentId,
      })
      .returning({ id: settlementAllocations.id });
    return { allocationId: row!.id, ...(await settle(tenantId, doc.id, cents)) };
  } catch (error) {
    throw toLedgerError(error);
  }
}

/** Undoes every open allocation of a payment that is being reversed, and opens its documents again. The caller holds the payment lock. */
export async function reverseAllocations(input: Target & { userId: string }): Promise<void> {
  const { tenantId, paymentTransactionId } = input;
  const rows = await db()
    .select()
    .from(settlementAllocations)
    .where(
      and(
        eq(settlementAllocations.tenantId, tenantId), eq(settlementAllocations.paymentTransactionId, paymentTransactionId),
        isNull(settlementAllocations.voidedAt), isNull(settlementAllocations.reversesAllocationId),
        sql`NOT EXISTS (SELECT 1 FROM settlement_allocations x WHERE x.reverses_allocation_id = ${settlementAllocations.id})`,
      ),
    );
  if (!rows.length) return;
  const [other] = await rowsOf<{ kind: string }>(sql`
    SELECT 'document' AS kind FROM business_documents WHERE tenant_id = ${tenantId}::uuid AND transaction_id = ${paymentTransactionId}::uuid
    UNION ALL SELECT 'advance' FROM party_advance_allocations WHERE tenant_id = ${tenantId}::uuid AND transaction_id = ${paymentTransactionId}::uuid`);
  if (other) {
    throw new ValidationError(
      other.kind === 'advance' ? 'This entry applied an advance to an invoice or bill, so it cannot be reversed here.' : 'This return was applied to an invoice or bill, so it cannot be reversed here.',
    );
  }
  const docs = await db()
    .select({ id: businessDocuments.id, transactionId: businessDocuments.transactionId, partyId: businessDocuments.partyId })
    .from(businessDocuments)
    .where(and(eq(businessDocuments.tenantId, tenantId), inArray(businessDocuments.transactionId, rows.map((r) => r.invoiceTransactionId)), isNull(businessDocuments.voidedAt)))
    .orderBy(businessDocuments.id)
    .for('update');
  for (const [index, row] of rows.entries()) {
    const doc = docs.find((d) => d.transactionId === row.invoiceTransactionId);
    if (!doc) continue;
    const { id, createdAt: _c, updatedAt: _u, ...copy } = row;
    // Rows from before guard G11 name nobody: the customer or supplier of the document is both.
    const debtor = await currentParty(tenantId, row.debtorPartyId ?? doc.partyId!);
    const payer = row.payerPartyId ? await currentParty(tenantId, row.payerPartyId) : debtor;
    await db().insert(settlementAllocations).values({
      ...copy, operationKey: `${input.operationKey.slice(0, 60)}:undo${index}`, debtorPartyId: debtor, payerPartyId: payer,
      thirdParty: payer === debtor ? '0' : '1', reversesAllocationId: id,
    });
    await settle(tenantId, doc.id, -toCents(row.allocatedAmount));
  }
  await db().insert(auditLog).values({
    tenantId, userId: input.userId, action: 'UNALLOCATE', tableName: 'settlement_allocations', recordId: paymentTransactionId,
    newValues: { allocations: rows.map((r) => ({ id: r.id, amount: r.allocatedAmount })) }, notes: 'Reversed payment: its invoices or bills are open again.',
  });
}

/** Open payments still matched to a document whose own entry is being reversed. */
export async function assertNoAllocationsTo(tenantId: string, invoiceTransactionId: string): Promise<void> {
  const [open] = await rowsOf<{ v: string }>(sql`
    SELECT COALESCE(SUM(CASE WHEN reverses_allocation_id IS NULL THEN allocated_amount ELSE -allocated_amount END), 0)::numeric(18,2)::text AS v
      FROM settlement_allocations WHERE tenant_id = ${tenantId}::uuid AND invoice_transaction_id = ${invoiceTransactionId}::uuid AND voided_at IS NULL`);
  if (toCents(open!.v) !== 0n) throw new ValidationError('Payments are matched to this document. Reverse the payments first.');
}
