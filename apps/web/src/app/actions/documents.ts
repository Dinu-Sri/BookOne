'use server';

import { sriLankaToday } from '@/lib/sri-lanka-day';
import { purchaseAccountOptions } from '@/lib/purchase-accounts';
import { randomUUID } from 'node:crypto';
import { userMessageForError } from '@/lib/coreguard-errors';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import {
  isLiquidTenderCode,
  isTwoDecimalCurrencyAmount,
  PAYMENT_INVALID_AMOUNT_MESSAGE,
  PAYMENT_OVER_BALANCE_MESSAGE,
  paymentAmountExceedsBalance,
  parsePaymentAmountStrict,
} from '@bookone/accounting';
import { requireTenantContext } from '@bookone/auth';
import {
  accounts,
  businessDocumentLines,
  businessDocuments,
  db,
  eq,
  and,
  isNull,
  desc,
  asc,
  gte,
  lte,
  inArray,
  parties,
  settlementAllocations,
  sql,
  transactions,
  pgClient,
  platformSql,
  withholdingDeductions,
  withTenantContext,
} from '@bookone/db';
import { childKey, postOperation, type THIRD_PARTY_REASONS } from '@bookone/ledger-core';
import { ensureParty } from '@/app/actions/parties';
import { assertPermission } from '@/lib/access';
import { assertDimensionScope } from '@/lib/dimension-scope';
import { foreignPaymentLines, openForeign, planForeignPayment, recordForeignPayment, type FxPayment } from '@/lib/foreign-currency';
import { oncePerForm } from '@/lib/operation';
import { paymentOperationFingerprint } from '@/lib/payment-idempotency';
import { withholdingPaymentLines } from '@/lib/withholding';
import {
  assertWithholding,
  lockSupplierForWithholding,
  nextCertificateNumber,
  planWithholding,
  withholdingAccount,
} from '@/lib/withholding-db';
import { assertEligiblePaymentTender } from '@/lib/payment-tender';
import { attachmentIdOf, loadThirdPartyRules } from '@/lib/third-party';
import { paidByProblem, type PaidBy } from '@/lib/third-party-rules';

const documentTypeSchema = z.enum(['customer_invoice', 'vendor_bill', 'sales_invoice']);

const documentInputSchema = z.object({
  documentType: documentTypeSchema,
  partyName: z.string().min(1).max(255),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).optional(),
  description: z.string().min(1).max(1000),
  quantity: z.number().positive().default(1),
  unitPrice: z.number().positive(),
  accountCode: z.string().min(1).max(20),
  notes: z.string().max(1000).optional(),
  operationKey: z.string(),
});

const allocationAmountSchema = z
  .number()
  .positive()
  .refine((n) => isTwoDecimalCurrencyAmount(n), PAYMENT_INVALID_AMOUNT_MESSAGE);

const allocationInputSchema = z.object({
  documentId: z.string().uuid(),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  paymentAccountCode: z.string().min(1).max(20),
  amount: allocationAmountSchema,
  operationKey: z.string(),
});

const batchAllocationSchema = z.object({
  documentId: z.string().uuid(),
  amount: allocationAmountSchema,
  /** For an invoice or bill in another currency: the amount in it, and the rate or the LKR the bank moved. */
  fx: z.object({ amount: allocationAmountSchema, rate: z.string().trim().max(20), cash: allocationAmountSchema.optional() }).optional(),
});
type PaymentRow = z.infer<typeof batchAllocationSchema>;

/** Who paid, when it was not the customer on the invoice (BR-2). */
const paidBySchema = z.object({
  partyId: z.string().uuid(),
  reason: z.string().max(30).optional(),
  reference: z.string().max(120).optional(),
  note: z.string().max(500).optional(),
  attachmentRef: z.string().max(500).optional(),
});

export interface DocumentRow {
  id: string;
  documentType: 'customer_invoice' | 'vendor_bill';
  documentNumber: string;
  partyName: string;
  issueDate: string;
  dueDate: string | null;
  status: string;
  total: number;
  paidAmount: number;
  balanceDue: number;
  currency: string;
  description: string;
}

export interface DocumentSummary {
  documents: DocumentRow[];
  openReceivables: number;
  openPayables: number;
  overdueCount: number;
}

function parseMoney(value: FormDataEntryValue | null): number {
  const parsed = parsePaymentAmountStrict(String(value ?? ''));
  return parsed.ok ? parsed.amount : 0;
}

function documentPrefix(type: z.infer<typeof documentTypeSchema>) {
  return type === 'vendor_bill' ? 'BILL' : 'INV';
}

function documentDirection(type: z.infer<typeof documentTypeSchema>) {
  return type === 'vendor_bill' ? 'money_out' : 'money_in';
}

async function resolveAccount(tenantId: string, code: string) {
  const [account] = await db()
    .select({
      id: accounts.id,
      code: accounts.code,
      name: accounts.name,
      type: accounts.type,
      isActive: accounts.isActive,
    })
    .from(accounts)
    .where(and(eq(accounts.tenantId, tenantId), eq(accounts.code, code), isNull(accounts.voidedAt)))
    .limit(1);
  if (!account) throw new Error(`Account ${code} not found.`);
  return account;
}

// CoreGuard Step 2: the period check is guard G05 in the database (any posting dated in a locked month is refused).

async function nextDocumentNumber(tenantId: string, type: z.infer<typeof documentTypeSchema>, date: string) {
  const prefix = documentPrefix(type);
  const compactDate = date.replace(/-/g, '');
  const [{ total }] = await db()
    .select({ total: sql<number>`count(*)` })
    .from(businessDocuments)
    .where(
      and(
        eq(businessDocuments.tenantId, tenantId),
        eq(businessDocuments.documentType, type),
        gte(businessDocuments.issueDate, `${date.slice(0, 7)}-01`),
        lte(businessDocuments.issueDate, `${date.slice(0, 7)}-31`),
        isNull(businessDocuments.voidedAt),
      ),
    );
  return `${prefix}-${compactDate}-${String(Number(total ?? 0) + 1).padStart(4, '0')}`;
}

function toDocumentRow(row: {
  id: string;
  documentType: string;
  documentNumber: string;
  partyName: string | null;
  issueDate: string;
  dueDate: string | null;
  status: string;
  total: string;
  paidAmount: string;
  balanceDue: string;
  currency: string;
  description: string | null;
}): DocumentRow {
  return {
    id: row.id,
    documentType: row.documentType as DocumentRow['documentType'],
    documentNumber: row.documentNumber,
    partyName: row.partyName ?? 'Unknown party',
    issueDate: row.issueDate,
    dueDate: row.dueDate,
    status: row.status,
    total: Number(row.total),
    paidAmount: Number(row.paidAmount),
    balanceDue: Number(row.balanceDue),
    currency: row.currency,
    description: row.description ?? '',
  };
}

export async function listDocuments(period?: string): Promise<DocumentSummary> {
  const user = await requireTenantContext();
  const { resolvePeriodBounds } = await import('@/lib/period-range');
  const periodBounds = resolvePeriodBounds(period ?? 'all');

  return withTenantContext(user.tenantId, async () => {
    const conditions = [eq(businessDocuments.tenantId, user.tenantId), isNull(businessDocuments.voidedAt)];
    if (periodBounds.from && periodBounds.to) {
      conditions.push(gte(businessDocuments.issueDate, periodBounds.from));
      conditions.push(lte(businessDocuments.issueDate, periodBounds.to));
    }

    const rows = await db()
      .select({
        id: businessDocuments.id,
        documentType: businessDocuments.documentType,
        documentNumber: businessDocuments.documentNumber,
        partyName: parties.name,
        issueDate: businessDocuments.issueDate,
        dueDate: businessDocuments.dueDate,
        status: businessDocuments.status,
        total: businessDocuments.total,
        paidAmount: businessDocuments.paidAmount,
        balanceDue: businessDocuments.balanceDue,
        currency: businessDocuments.currency,
        description: businessDocumentLines.description,
      })
      .from(businessDocuments)
      .leftJoin(parties, eq(parties.id, businessDocuments.partyId))
      .leftJoin(businessDocumentLines, eq(businessDocumentLines.documentId, businessDocuments.id))
      .where(and(...conditions))
      .orderBy(desc(businessDocuments.issueDate), desc(businessDocuments.createdAt));

    const documents = rows.map(toDocumentRow);
    const today = sriLankaToday();
    return {
      documents,
      openReceivables: documents
        .filter((doc) => doc.documentType === 'customer_invoice')
        .reduce((sum, doc) => sum + doc.balanceDue, 0),
      openPayables: documents
        .filter((doc) => doc.documentType === 'vendor_bill')
        .reduce((sum, doc) => sum + doc.balanceDue, 0),
      overdueCount: documents.filter((doc) => doc.status !== 'paid' && doc.dueDate && doc.dueDate < today).length,
    };
  });
}

export async function createDocument(input: z.infer<typeof documentInputSchema>): Promise<{ ok: boolean; error?: string }> {
  try {
    const { operationKey, ...parsed } = documentInputSchema.parse(input);
    const user = await requireTenantContext();
    const party = await ensureParty({
      name: parsed.partyName,
      kind: parsed.documentType === 'vendor_bill' ? 'vendor' : 'customer',
    });

    await withTenantContext(user.tenantId, () => oncePerForm({ tenantId: user.tenantId, operationKey, kind: 'document', request: parsed }, async () => {
      const total = parsed.quantity * parsed.unitPrice;
      const controlAccount = await resolveAccount(user.tenantId, parsed.documentType === 'vendor_bill' ? '2100' : '1300');
      const lineAccount = await resolveAccount(user.tenantId, parsed.accountCode);
      const documentNumber = await nextDocumentNumber(user.tenantId, parsed.documentType, parsed.issueDate);

      const documentId = randomUUID();
      const isBill = parsed.documentType === 'vendor_bill';
      const line = { amount: total.toFixed(2), memo: parsed.description };
      const posted = await postOperation({
        tenantId: user.tenantId,
        userId: user.id,
        operationKey: childKey(operationKey, 'entry'),
        kind: isBill ? 'purchase_bill' : 'customer_invoice',
        source: { kind: 'business_document', id: documentId },
        date: parsed.issueDate,
        partyId: party.id,
        transaction: {
          accountingType: 'invoice_bill',
          direction: documentDirection(parsed.documentType),
          party: party.name,
          description: `${documentNumber}: ${parsed.description}`.slice(0, 1000),
          paymentMethod: 'Credit',
          paymentAccountId: controlAccount.id,
          categoryCode: lineAccount.code,
          categoryName: lineAccount.name,
          categoryConfidence: '1.00',
          categorySource: 'document',
          invoiceRef: documentNumber,
          isAlreadySettled: false,
          notes: parsed.notes,
        },
        memo: `${documentNumber} ${party.name}`,
        lines: [
          { ...line, side: 'debit', accountId: isBill ? lineAccount.id : controlAccount.id },
          { ...line, side: 'credit', accountId: isBill ? controlAccount.id : lineAccount.id },
        ],
        audit: {
          tableName: 'business_documents',
          recordId: documentId,
          newValues: { documentNumber, documentType: parsed.documentType, total },
          notes: 'Created AR/AP document and posted journal.',
        },
      });

      await db().insert(businessDocuments).values({
        id: documentId,
        tenantId: user.tenantId,
        userId: user.id,
        partyId: party.id,
        transactionId: posted.transactionId,
        documentType: parsed.documentType,
        documentNumber,
        issueDate: parsed.issueDate,
        dueDate: parsed.dueDate || null,
        status: 'open',
        postedAt: new Date(),
        subtotal: total.toFixed(2),
        taxTotal: '0',
        total: total.toFixed(2),
        paidAmount: '0',
        balanceDue: total.toFixed(2),
        currency: 'LKR',
        notes: parsed.notes ?? null,
      });
      await db().insert(businessDocumentLines).values({
        tenantId: user.tenantId,
        documentId,
        accountId: lineAccount.id,
        description: parsed.description,
        quantity: parsed.quantity.toFixed(2),
        unitPrice: parsed.unitPrice.toFixed(2),
        lineTotal: total.toFixed(2),
      });
      return { ok: true };
    }));

    revalidatePath('/documents');
    revalidatePath('/transactions');
    revalidatePath('/journal');
    revalidatePath('/reports');
    return { ok: true };
  } catch (error) {
    const message = userMessageForError(error, 'Could not create document.');
    return { ok: false, error: message };
  }
}

export async function createDocumentFromForm(formData: FormData): Promise<void> {
  await createDocument({
    documentType: String(formData.get('documentType') ?? 'customer_invoice') as z.infer<typeof documentTypeSchema>,
    partyName: String(formData.get('partyName') ?? ''),
    issueDate: String(formData.get('issueDate') ?? sriLankaToday()),
    dueDate: String(formData.get('dueDate') ?? ''),
    description: String(formData.get('description') ?? ''),
    quantity: parseMoney(formData.get('quantity')) || 1,
    unitPrice: parseMoney(formData.get('unitPrice')),
    accountCode: String(formData.get('accountCode') ?? '4000'),
    notes: String(formData.get('notes') ?? ''),
    operationKey: String(formData.get('idempotencyKey') ?? ''),
  });
}

async function lockDocumentsForUpdate(tenantId: string, documentIds: string[]): Promise<void> {
  const ids = [...new Set(documentIds.filter(Boolean))].sort();
  for (const id of ids) {
    await pgClient()`
      select id from business_documents
      where id = ${id}::uuid and tenant_id = ${tenantId}::uuid
      for update
    `;
  }
}

async function allocateDocumentPaymentBody(
  user: { id: string; tenantId: string },
  parsed: {
    documentId: string;
    paymentDate: string;
    paymentAccountCode: string;
    amount: number;
    operationKey: string;
    paidBy?: PaidBy;
    /** Withholding tax kept from this bill's payment (docs/WITHHOLDING_TAX_DESIGN.md); the bill is settled by `amount` in full. */
    withheld?: { amount: number; rateBp: number; kind: string | null };
    /** A document in another currency is paid in its own currency; `amount` is then worked out here. */
    fx?: FxPayment;
  },
  /** BookOne's own billing (platform-invoices.ts) posts a receipt in the platform billing company without a session there. */
  opts?: { alreadyAuthorized?: boolean },
): Promise<string> {
  await pgClient()`
    select id from business_documents
    where id = ${parsed.documentId}::uuid and tenant_id = ${user.tenantId}::uuid
    for update
  `;

  const [document] = await db()
    .select({
      id: businessDocuments.id,
      documentType: businessDocuments.documentType,
      documentNumber: businessDocuments.documentNumber,
      partyName: parties.name,
      partyId: businessDocuments.partyId,
      transactionId: businessDocuments.transactionId,
      postedAt: businessDocuments.postedAt,
      brandId: businessDocuments.brandId,
      locationId: businessDocuments.locationId,
      total: businessDocuments.total,
      paidAmount: businessDocuments.paidAmount,
      balanceDue: businessDocuments.balanceDue,
    })
    .from(businessDocuments)
    .leftJoin(parties, eq(parties.id, businessDocuments.partyId))
    .where(
      and(
        eq(businessDocuments.tenantId, user.tenantId),
        eq(businessDocuments.id, parsed.documentId),
        isNull(businessDocuments.voidedAt),
      ),
    )
    .limit(1);

  if (!document) throw new Error('Document not found.');
  if (!document.transactionId || !document.postedAt) {
    throw new Error('Document has no posted transaction to allocate against.');
  }
  const arTypes = new Set(['customer_invoice', 'sales_invoice', 'pos_sale', 'returned_cheque', 'customer_debit_note']);
  const apTypes = new Set(['purchase', 'import_purchase', 'vendor_bill']);
  const isInvoice = arTypes.has(document.documentType);
  const isApBill = apTypes.has(document.documentType);
  if (!isInvoice && !isApBill) {
    throw new Error('Payments can only be allocated to sales invoices, returned cheques, customer debit notes or purchase bills.');
  }
  if (!opts?.alreadyAuthorized) {
    await assertPermission(isInvoice ? 'sales.payments.write' : 'purchase.payments.write', 'write');
    await assertDimensionScope({ locationId: document.locationId, brandId: document.brandId });
  }
  const foreign = await openForeign(user.tenantId, document.id);
  if (!foreign && parsed.fx) throw new Error(`${document.documentNumber} is in LKR.`);
  const fx = foreign ? planForeignPayment(foreign, parsed.fx) : null;
  if (fx) parsed = { ...parsed, amount: fx.cleared / 100 };
  const balanceDue = Number(document.balanceDue);
  if (!isTwoDecimalCurrencyAmount(parsed.amount)) {
    throw new Error(PAYMENT_INVALID_AMOUNT_MESSAGE);
  }
  if (paymentAmountExceedsBalance(parsed.amount, balanceDue)) {
    throw new Error(PAYMENT_OVER_BALANCE_MESSAGE);
  }

  const paymentAccount = await resolveAccount(user.tenantId, parsed.paymentAccountCode);
  assertEligiblePaymentTender(paymentAccount);
  const controlAccount = await resolveAccount(user.tenantId, isInvoice ? '1300' : '2100');

  const payer = isInvoice ? await thirdPartyPayer(user.tenantId, document.partyId, parsed.paidBy) : null;
  const description = `Payment for ${document.documentNumber}${payer ? ` by ${payer.name}` : ''}`;
  const line = { amount: parsed.amount.toFixed(2), memo: description };
  const kept = parsed.withheld && parsed.withheld.amount > 0 && isApBill ? parsed.withheld : null;
  if (kept && foreign) throw new Error(`BookOne cannot keep withholding tax from a bill in ${foreign.currency} yet.`);
  const whtAccount = kept ? await withholdingAccount(user.tenantId) : null;
  const lines = fx
    ? await foreignPaymentLines(user.tenantId, fx, { bank: paymentAccount.id, control: controlAccount.id }, description)
    : kept
    ? withholdingPaymentLines({ gross: parsed.amount, kept: kept.amount }).map((l) => ({
        amount: l.amount,
        memo: description,
        side: l.side,
        accountId: l.role === 'payables' ? controlAccount.id : l.role === 'bank' ? paymentAccount.id : whtAccount!.id,
      }))
    : [
        { ...line, side: 'debit' as const, accountId: isInvoice ? paymentAccount.id : controlAccount.id },
        { ...line, side: 'credit' as const, accountId: isInvoice ? controlAccount.id : paymentAccount.id },
      ];
  const payment = await postOperation({
    tenantId: user.tenantId,
    userId: user.id,
    operationKey: parsed.operationKey,
    kind: isInvoice ? 'receipt' : 'payment',
    date: parsed.paymentDate,
    partyId: document.partyId ?? undefined,
    transaction: {
      accountingType: 'payment',
      direction: isInvoice ? 'money_in' : 'money_out',
      party: document.partyName ?? 'Unknown party',
      description,
      receiptRef: payer?.receiptRef,
      paymentMethod: paymentAccount.code === '1000' ? 'Cash' : paymentAccount.code === '1200' ? 'Card' : 'Bank',
      paymentAccountId: paymentAccount.id,
      categoryCode: controlAccount.code,
      categoryName: controlAccount.name,
      categoryConfidence: '1.00',
      categorySource: 'allocation',
      invoiceRef: document.documentNumber,
    },
    memo: `Payment allocation ${document.documentNumber}`,
    lines,
    allocations: [{ invoiceTransactionId: document.transactionId, amount: parsed.amount.toFixed(2), ...payer?.allocation }],
    audit: {
      action: 'ALLOCATE',
      tableName: 'settlement_allocations',
      newValues: { documentId: document.id, amount: parsed.amount },
      notes: kept ? `Allocated payment to AP document; withholding tax kept ${kept.amount.toFixed(2)}.` : 'Allocated payment to AR/AP document.',
    },
  });
  if (fx) await recordForeignPayment({ tenantId: user.tenantId, userId: user.id }, fx, { transactionId: payment.transactionId, date: parsed.paymentDate });
  if (kept && whtAccount && document.partyId) {
    const month = parsed.paymentDate.slice(0, 7);
    // A replayed operation returns the same entry: its deduction is already there.
    const [existing] = await db()
      .select({ id: withholdingDeductions.id })
      .from(withholdingDeductions)
      .where(eq(withholdingDeductions.paymentTransactionId, payment.transactionId))
      .limit(1);
    if (!existing) {
      await db().insert(withholdingDeductions).values({
        tenantId: user.tenantId,
        paymentTransactionId: payment.transactionId,
        partyId: document.partyId,
        documentId: document.id,
        accountId: whtAccount.id,
        deductedOn: parsed.paymentDate,
        month,
        grossAmount: parsed.amount.toFixed(2),
        rateBp: kept.rateBp,
        amount: kept.amount.toFixed(2),
        kind: kept.kind,
        certificateNumber: await nextCertificateNumber(user.tenantId, month),
        createdBy: user.id,
      });
    }
  }
  return payment.transactionId;
}

/** Null when the customer pays; otherwise what the allocation must say about who paid. */
async function thirdPartyPayer(tenantId: string, customerId: string | null, paidBy: PaidBy | undefined) {
  if (!paidBy) return null;
  const [payer] = await db()
    .select({ id: parties.id, name: parties.name })
    .from(parties)
    .where(and(eq(parties.tenantId, tenantId), eq(parties.id, paidBy.partyId), isNull(parties.voidedAt), isNull(parties.mergedIntoId)));
  if (!payer) throw new Error('Choose who paid.');
  const [customer] = customerId ? await db().select({ into: parties.mergedIntoId }).from(parties).where(eq(parties.id, customerId)) : [];
  if (payer.id === (customer?.into ?? customerId)) return null;
  const problem = paidByProblem(paidBy, await loadThirdPartyRules(tenantId));
  if (problem) throw new Error(problem);
  return {
    name: payer.name,
    receiptRef: paidBy.attachmentRef,
    allocation: {
      payerPartyId: payer.id,
      thirdParty: { reason: paidBy.reason as (typeof THIRD_PARTY_REASONS)[number], reference: paidBy.reference!, note: paidBy.note },
      attachmentId: attachmentIdOf(tenantId, paidBy.attachmentRef),
    },
  };
}

function revalidatePaymentPaths() {
  revalidatePath('/documents');
  revalidatePath('/transactions');
  revalidatePath('/journal');
  revalidatePath('/reports');
  revalidatePath('/purchase/purchases');
  revalidatePath('/purchase/import');
  revalidatePath('/purchase/payments');
  revalidatePath('/sales/invoices');
  revalidatePath('/sales/payments');
  revalidatePath('/sales/aging');
}

export async function allocateDocumentPayment(input: z.infer<typeof allocationInputSchema>): Promise<{ ok: boolean; error?: string }> {
  try {
    const { operationKey, ...parsed } = allocationInputSchema.parse(input);
    const user = await requireTenantContext();

    await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey, kind: 'payment', request: parsed }, async () => {
        await allocateDocumentPaymentBody(user, { ...parsed, operationKey: childKey(operationKey, 'entry') });
        return { ok: true };
      }),
    );

    revalidatePaymentPaths();
    return { ok: true };
  } catch (error) {
    const message = userMessageForError(error, 'Could not allocate payment.');
    return { ok: false, error: message };
  }
}

/**
 * BookOne bills its customers in BookOne (docs/PARTNER_PROGRAMME_DESIGN.md 6.12): a payment to BookOne is an ordinary
 * receipt of the platform billing company, allocated to the sales invoice behind the BookOne invoice. Called only by
 * apps/web/src/lib/platform-invoices.ts (Control Room → Billing). Returns the receipt transaction.
 */
export async function receivePaymentForPlatformInvoice(
  user: { id: string; tenantId: string },
  input: { documentId: string; paymentDate: string; paymentAccountCode: string; amount: number; operationKey: string },
): Promise<string> {
  // A server action can be called from a browser: only a signed-in BookOne operator records a payment to BookOne.
  const session = await requireTenantContext();
  if (session.platformRole !== 'super_admin' && session.role !== 'super_admin') {
    throw new Error('Payments to BookOne are recorded by BookOne operators.');
  }
  if (session.id !== user.id) throw new Error('You do not have permission to do that.');
  return withTenantContext(user.tenantId, () =>
    oncePerForm(
      { tenantId: user.tenantId, operationKey: input.operationKey, kind: 'payment', request: { ...input, operationKey: undefined } },
      async () => ({
        ok: true as const,
        transactionId: await allocateDocumentPaymentBody(
          user,
          { ...input, operationKey: childKey(input.operationKey, 'entry') },
          { alreadyAuthorized: true },
        ),
      }),
    ),
  ).then((result) => result.transactionId);
}

/**
 * A provider's receipt for a payment of a marketplace order (docs/PARTNER_PROGRAMME_DESIGN.md 12.6), allocated to the invoice of
 * that order in its own company. Everything comes from the recorded payment and it posts once, so a call from a browser with a
 * payment's id does only what lib/service-books.ts does. Returns the receipt, or null while there is no invoice or nothing left on it.
 */
export async function receiveServicePayment(paymentId: string): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(paymentId)) return null;
  const [p] = await platformSql()`
    SELECT p.amount::text AS amount, p.paid_on::text AS paid_on, p.receipt_transaction_id, d.id AS document_id, d.tenant_id, d.balance_due::text AS balance,
           CASE p.method WHEN 'gateway' THEN coalesce(s.gateway_account, '1200') ELSE coalesce(s.bank_account, '1100') END AS account,
           (SELECT m.user_id FROM tenant_memberships m WHERE m.tenant_id = d.tenant_id AND m.role = 'owner' AND m.kind = 'member' AND m.status = 'active' AND m.voided_at IS NULL ORDER BY m.created_at LIMIT 1) AS owner
      FROM service_payments p JOIN service_charges c ON c.id = p.charge_id JOIN service_orders o ON o.id = c.order_id
      JOIN business_documents d ON d.id = c.invoice_document_id AND d.voided_at IS NULL LEFT JOIN service_provider_settings s ON s.partner_id = o.partner_id
     WHERE p.id = ${paymentId}`;
  if (!p) return null;
  if (p.receipt_transaction_id) return String(p.receipt_transaction_id);
  if (!p.owner) throw new Error('The provider’s company has no owner to post as.');
  const tenantId = String(p.tenant_id);
  const operationKey = `svc-pay-${paymentId}`;
  const result = await withTenantContext(tenantId, () =>
    oncePerForm({ tenantId, operationKey, kind: 'payment', request: { paymentId } }, async () => {
      // What is above the invoice is not a sale: it goes back to the customer, outside this receipt.
      const amount = Math.min(Number(p.amount), Number(p.balance));
      if (amount <= 0) return { ok: true as const, transactionId: null };
      return {
        ok: true as const,
        transactionId: await allocateDocumentPaymentBody(
          { id: String(p.owner), tenantId },
          { documentId: String(p.document_id), paymentDate: String(p.paid_on), paymentAccountCode: String(p.account), amount, operationKey: childKey(operationKey, 'entry') },
          { alreadyAuthorized: true },
        ),
      };
    }),
  );
  if (result.transactionId) await platformSql()`UPDATE service_payments SET receipt_transaction_id = ${result.transactionId} WHERE id = ${paymentId} AND receipt_transaction_id IS NULL`;
  return result.transactionId;
}

export async function allocateDocumentPaymentFromForm(formData: FormData): Promise<void> {
  const result = await allocateDocumentPayment({
    documentId: String(formData.get('documentId') ?? ''),
    paymentDate: String(formData.get('paymentDate') ?? sriLankaToday()),
    paymentAccountCode: String(formData.get('paymentAccountCode') ?? '1100'),
    amount: parseMoney(formData.get('amount')),
    operationKey: String(formData.get('idempotencyKey') ?? ''),
  });
  if (!result.ok) {
    throw new Error(result.error ?? 'Payment failed');
  }
}

/**
 * Withholding tax per bill for a supplier payment (docs/WITHHOLDING_TAX_DESIGN.md): worked out again here for each supplier,
 * and the payment is refused when what the person kept differs. Bills of suppliers without a rate keep nothing.
 */
async function withholdingForBatch(
  tenantId: string,
  paymentDate: string,
  allocations: { documentId: string; amount: number }[],
  keptByBill: Map<string, number>,
): Promise<Map<string, { amount: number; rateBp: number; kind: string | null }>> {
  const out = new Map<string, { amount: number; rateBp: number; kind: string | null }>();
  if (!allocations.length) return out;
  const docs = await db()
    .select({ id: businessDocuments.id, partyId: businessDocuments.partyId })
    .from(businessDocuments)
    .where(and(eq(businessDocuments.tenantId, tenantId), inArray(businessDocuments.id, allocations.map((a) => a.documentId))));
  const partyOf = new Map(docs.map((d) => [d.id, d.partyId]));
  const byParty = new Map<string, { documentId: string; gross: number }[]>();
  for (const a of allocations) {
    const party = partyOf.get(a.documentId);
    if (!party) continue;
    byParty.set(party, [...(byParty.get(party) ?? []), { documentId: a.documentId, gross: a.amount }]);
  }
  for (const [partyId, bills] of [...byParty].sort(([a], [b]) => a.localeCompare(b))) {
    await lockSupplierForWithholding(tenantId, partyId);
    const plan = await planWithholding({ tenantId, partyId, date: paymentDate, bills });
    if (!plan) continue;
    const kept = Math.round(bills.reduce((t, b) => t + (keptByBill.get(b.documentId) ?? 0), 0) * 100) / 100;
    assertWithholding(plan, kept);
    if (plan.due > 0 && plan.rateBp) {
      for (const b of plan.perBill) if (b.kept > 0) out.set(b.documentId, { amount: b.kept, rateBp: plan.rateBp, kind: plan.kind });
    }
  }
  return out;
}

/** Withholding tax on a bill in another currency is not built: the payment stops instead of leaving the tax out silently. */
async function refuseForeignWithholding(tenantId: string, paymentDate: string, rows: PaymentRow[]): Promise<void> {
  for (const row of rows) {
    const [doc] = await db().select({ partyId: businessDocuments.partyId, number: businessDocuments.documentNumber }).from(businessDocuments).where(and(eq(businessDocuments.tenantId, tenantId), eq(businessDocuments.id, row.documentId)));
    const plan = doc?.partyId ? await planWithholding({ tenantId, partyId: doc.partyId, date: paymentDate, bills: [{ documentId: row.documentId, gross: row.amount }] }) : null;
    if (plan && plan.due > 0) throw new Error(`This supplier has withholding tax, and BookOne cannot keep it from ${doc!.number} in another currency yet. Ask your accountant how to handle the tax. To pay the full amount, set the supplier's withholding tax to none first.`);
  }
}

/** The whole batch is one DB transaction and happens once per form. */
async function allocatePaymentBatch(args: {
  user: { id: string; tenantId: string };
  kind: 'receipt_batch' | 'payment_batch';
  operationKey: string;
  paymentDate: string;
  paymentAccountCode: string;
  allocations: PaymentRow[];
  paidBy?: PaidBy;
  /** Supplier payments: withholding tax the person kept, per bill (zero or left out = none). */
  withholding?: { documentId: string; amount: number }[];
  /** BookOne's partner payouts (partner-payouts.ts) pay in the platform billing company without a session there. */
  alreadyAuthorized?: boolean;
}): Promise<{ ok: true; paidCount: number; paymentIds: string[] }> {
  const { user, kind, operationKey, allocations, paymentDate, paymentAccountCode, paidBy } = args;
  const keptByBill = new Map((args.withholding ?? []).filter((w) => w.amount > 0).map((w) => [w.documentId, w.amount]));
  const request = paymentOperationFingerprint({
    paymentDate,
    paymentAccountCode,
    allocations,
    paidBy: paidBy ?? (keptByBill.size ? { withholding: [...keptByBill].sort() } : undefined),
  });
  return withTenantContext(user.tenantId, () =>
    oncePerForm({ tenantId: user.tenantId, operationKey, kind, request }, async () => {
      await lockDocumentsForUpdate(user.tenantId, allocations.map((row) => row.documentId));
      const withheld = kind === 'payment_batch' ? await withholdingForBatch(user.tenantId, paymentDate, allocations.filter((a) => !a.fx), keptByBill) : new Map();
      if (kind === 'payment_batch') await refuseForeignWithholding(user.tenantId, paymentDate, allocations.filter((a) => a.fx));
      if (kind !== 'payment_batch' && keptByBill.size) throw new Error('Withholding tax is kept only from payments to suppliers.');
      const paymentIds: string[] = [];
      for (const [index, row] of allocations.entries()) {
        paymentIds.push(
          await allocateDocumentPaymentBody(user, {
            ...row,
            paymentDate,
            paymentAccountCode,
            paidBy,
            withheld: withheld.get(row.documentId),
            operationKey: childKey(operationKey, String(index)),
          }, args.alreadyAuthorized ? { alreadyAuthorized: true } : undefined),
        );
      }
      return { ok: true as const, paidCount: allocations.length, paymentIds };
    }),
  );
}

/**
 * BookOne pays its partners in BookOne (docs/PARTNER_PROGRAMME_DESIGN.md 9.7, 13.1): a payout is an ordinary supplier
 * payment of the partner's commission bills in the platform billing company, with withholding tax worked out and checked
 * as for any supplier. Called only by apps/web/src/lib/partner-payouts.ts (Control Room → Partners → Payouts). Returns the
 * payment transactions, one per bill.
 */
export async function payPartnerCommissionBills(
  user: { id: string; tenantId: string },
  input: { paymentDate: string; paymentAccountCode: string; allocations: PaymentRow[]; withholding: { documentId: string; amount: number }[]; operationKey: string },
): Promise<string[]> {
  // A server action can be called from a browser: only a signed-in BookOne operator pays a partner.
  const session = await requireTenantContext();
  if (session.platformRole !== 'super_admin' && session.role !== 'super_admin') {
    throw new Error('Partner payouts are made by BookOne operators.');
  }
  if (session.id !== user.id) throw new Error('You do not have permission to do that.');
  if (!input.allocations.length) throw new Error('There is no commission bill to pay.');
  const batch = await allocatePaymentBatch({
    user,
    kind: 'payment_batch',
    operationKey: input.operationKey,
    paymentDate: input.paymentDate,
    paymentAccountCode: input.paymentAccountCode,
    allocations: input.allocations,
    withholding: input.withholding,
    alreadyAuthorized: true,
  });
  return batch.paymentIds;
}

/** Pay one or more AP bills in one transaction (same bank account / date). */
export async function payVendorBills(input: {
  paymentDate: string;
  paymentAccountCode: string;
  allocations: PaymentRow[];
  /** Withholding tax kept per bill; the amount paid out is the bill amount less this. */
  withholding?: { documentId: string; amount: number }[];
  operationKey: string;
}): Promise<{ ok: boolean; error?: string; paidCount?: number; paymentIds?: string[] }> {
  try {
    const { assertPermission } = await import('@/lib/access');
    await assertPermission('purchase.payments.write', 'write');
    const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(input.paymentDate);
    const account = z.string().min(1).max(20).parse(input.paymentAccountCode);
    const allocations = z.array(batchAllocationSchema).parse(input.allocations);
    if (allocations.length === 0) return { ok: false, error: 'Select at least one bill with an amount.', paidCount: 0 };

    const user = await requireTenantContext();
    const batch = await allocatePaymentBatch({
      user,
      kind: 'payment_batch',
      operationKey: input.operationKey,
      paymentDate: date,
      paymentAccountCode: account,
      allocations,
      withholding: z.array(batchAllocationSchema.extend({ amount: z.number().min(0) })).optional().parse(input.withholding),
    });
    revalidatePaymentPaths();
    return { ok: true, paidCount: batch.paidCount, paymentIds: batch.paymentIds };
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Pay vendors failed.'), paidCount: 0 };
  }
}

/**
 * Receive customer payments against open AR invoices (QBO “Receive payment”).
 * Dr Cash/Bank · Cr AR 1300 per allocation. The whole batch is one transaction.
 */
export async function receiveCustomerPayments(input: {
  paymentDate: string;
  paymentAccountCode: string;
  allocations: PaymentRow[];
  /** Someone other than the customer paid: the whole payment is from them. */
  paidBy?: PaidBy;
  idempotencyKey: string;
}): Promise<{ ok: boolean; error?: string; paidCount?: number; paymentIds?: string[] }> {
  const started = Date.now();
  try {
    await assertPermission('sales.payments.write', 'write');
    const user = await requireTenantContext();
    const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(input.paymentDate);
    const account = z.string().min(1).max(20).parse(input.paymentAccountCode);
    const allocations = z.array(batchAllocationSchema).parse(input.allocations);
    if (allocations.length === 0) return { ok: false, error: 'Select at least one invoice with an amount.', paidCount: 0 };
    const batch = await allocatePaymentBatch({
      user,
      kind: 'receipt_batch',
      operationKey: input.idempotencyKey,
      paymentDate: date,
      paymentAccountCode: account,
      allocations,
      paidBy: paidBySchema.optional().parse(input.paidBy),
    });
    revalidatePaymentPaths();
    const { logIfSlow } = await import('@/lib/ops-log');
    await logIfSlow('action:receiveCustomerPayments', started, {
      status: 'ok',
      message: String(batch.paidCount),
    });
    return batch;
  } catch (e) {
    const message = userMessageForError(e, 'Receive payment failed.');
    const { logOps } = await import('@/lib/ops-log');
    await logOps({ kind: 'error', path: 'action:receiveCustomerPayments', status: 'error', message });
    return { ok: false, error: message, paidCount: 0 };
  }
}

export type PaymentPrintFacts = {
  date: string;
  account: string;
  partyName: string;
  rows: { number: string; partyName: string; amount: number }[];
  total: number;
  /** Who handed over the money: the payer when someone else paid, else the party. */
  receivedFrom: string;
  /** For the customer's copy, when someone else paid. */
  onBehalf: string[];
};

/** Load remittance/receipt rows from persisted payment allocations. Query amounts are ignored. */
export async function loadPaymentPrintFacts(paymentIds: string[]): Promise<PaymentPrintFacts | null> {
  const ids = [...new Set(paymentIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id)))];
  if (ids.length === 0) return null;
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const pays = await db()
      .select({
        id: transactions.id,
        date: transactions.date,
        party: transactions.party,
        accountCode: accounts.code,
        accountName: accounts.name,
      })
      .from(transactions)
      .leftJoin(accounts, eq(accounts.id, transactions.paymentAccountId))
      .where(
        and(
          eq(transactions.tenantId, user.tenantId),
          inArray(transactions.id, ids),
          eq(transactions.accountingType, 'payment'),
          isNull(transactions.voidedAt),
        ),
      );
    if (pays.length === 0) return null;

    const allocs = await db()
      .select({
        paymentTransactionId: settlementAllocations.paymentTransactionId,
        allocatedAmount: settlementAllocations.allocatedAmount,
        documentNumber: businessDocuments.documentNumber,
        partyName: parties.name,
        thirdParty: settlementAllocations.thirdParty,
        reference: settlementAllocations.thirdPartyReference,
        payerName: sql<string>`(SELECT p.name FROM parties p WHERE p.id = ${settlementAllocations.payerPartyId})`,
      })
      .from(settlementAllocations)
      .innerJoin(
        businessDocuments,
        eq(businessDocuments.transactionId, settlementAllocations.invoiceTransactionId),
      )
      .leftJoin(parties, eq(parties.id, businessDocuments.partyId))
      .where(
        and(
          eq(settlementAllocations.tenantId, user.tenantId),
          inArray(settlementAllocations.paymentTransactionId, ids),
          // An undone payment has a reversing row for each of its rows.
          isNull(settlementAllocations.reversesAllocationId),
          sql`NOT EXISTS (SELECT 1 FROM settlement_allocations x WHERE x.reverses_allocation_id = ${settlementAllocations.id})`,
          isNull(settlementAllocations.voidedAt),
          isNull(businessDocuments.voidedAt),
        ),
      );

    const rows = allocs.map((a) => ({
      number: a.documentNumber,
      partyName: a.partyName ?? 'Unknown',
      amount: Number(a.allocatedAmount) || 0,
    }));
    const total = Math.round(rows.reduce((s, r) => s + r.amount, 0) * 100) / 100;
    const first = pays[0]!;
    const account =
      first.accountCode && first.accountName
        ? `${first.accountCode} — ${first.accountName}`
        : first.accountCode || '—';
    const partyName = rows[0]?.partyName ?? first.party;
    const allSame = rows.every((r) => r.partyName === partyName);
    const payers = [...new Set(allocs.map((a) => (a.thirdParty === '1' && a.payerName ? a.payerName : (a.partyName ?? 'Unknown'))))];
    return {
      date: first.date,
      account,
      partyName: allSame ? partyName : rows.length ? 'Multiple' : partyName,
      rows,
      total,
      receivedFrom: payers.length > 1 ? 'Multiple' : (payers[0] ?? partyName),
      onBehalf: [
        ...new Set(allocs.filter((a) => a.thirdParty === '1').map((a) => `Payment received from ${a.payerName} on your behalf — ref ${a.reference}`)),
      ],
    };
  });
}

export async function getDocumentFormOptions(): Promise<{
  revenueAccounts: { code: string; name: string }[];
  expenseAccounts: { code: string; name: string }[];
  paymentAccounts: { code: string; name: string }[];
}> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const rows = await db()
      .select({
        code: accounts.code,
        name: accounts.name,
        type: accounts.type,
        isActive: accounts.isActive,
      })
      .from(accounts)
      .where(and(eq(accounts.tenantId, user.tenantId), isNull(accounts.voidedAt)))
      .orderBy(asc(accounts.code));
    // Fixed asset categories' cost accounts: a purchase posted there can be added to the Asset register.
    const assetCosts = (await db().execute(sql`
      SELECT a.code FROM asset_categories c JOIN accounts a ON a.id = c.cost_account_id WHERE c.tenant_id = ${user.tenantId}::uuid`)) as unknown as { code: string }[];
    return {
      revenueAccounts: rows.filter((row) => row.type === 'revenue').map(({ code, name }) => ({ code, name })),
      expenseAccounts: purchaseAccountOptions(rows, assetCosts.map((r) => String(r.code))),
      paymentAccounts: rows
        .filter(
          (row) => row.type === 'asset' && row.isActive === '1' && isLiquidTenderCode(row.code),
        )
        .map(({ code, name }) => ({ code, name })),
    };
  });
}
