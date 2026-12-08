'use server';

import { userMessageForError } from '@/lib/coreguard-errors';
import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import {
  TAXABLE_ADVANCE_REFUSAL,
  advanceOutstanding,
  advanceVatShare,
  splitVatInclusive,
  salesOutputVatRatePercent,
  canApplyAdvance,
  customerAdvanceApplyLines,
  customerAdvanceIssueLines,
  customerAdvanceRefundLines,
  moneyAmount,
  staffAdvanceExpenseLines,
  staffAdvanceIssueLines,
  isSpendableCashCode,
  staffAdvanceReturnLines,
  supplierAdvanceApplyLines,
  supplierAdvanceIssueLines,
  supplierAdvanceRefundLines,
  type AdvanceKind,
} from '@bookone/accounting';
import { requireTenantContext } from '@bookone/auth';
import {
  accounts,
  businessDocuments,
  db,
  parties,
  partyAdvanceAllocations,
  partyAdvances,
  salesSettings,
  withTenantContext,
  and,
  eq,
  isNull,
  sql,
  desc,
  inArray,
} from '@bookone/db';
import { assertPermission } from '@/lib/access';
import { childKey, postOperation, allocate } from '@bookone/ledger-core';
import { ledgerLines, resolveAccountByCode } from '@/lib/ledger-lines';
import { oncePerForm } from '@/lib/operation';

export type AdvanceActionResult<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string };

function writeKey(kind: AdvanceKind): string {
  if (kind === 'customer') return 'sales.payments.write';
  if (kind === 'supplier') return 'purchase.payments.write';
  return 'accounting.simple_entry.write';
}

/** What is still open of an advance: without VAT (as on the advance account) and its VAT. */
function openOf(row: Parameters<typeof remainingOf>[0] & { vatAmount: string; vatUsed: string | number }): { net: number; vat: number } {
  return { net: remainingOf(row), vat: Math.round((Number(row.vatAmount) - Number(row.vatUsed)) * 100) / 100 };
}

/** The VAT of what is still open, from the steps of the advance. */
const vatUsedOf = sql<string>`(SELECT COALESCE(SUM(aa.vat_amount), 0) FROM party_advance_allocations aa WHERE aa.advance_id = ${partyAdvances.id} AND aa.voided_at IS NULL)`;

/** VAT on a customer advance: the company's own rate, and only when it is registered for VAT. */
async function advanceVatRate(tenantId: string): Promise<number> {
  const [settings] = await db().select().from(salesSettings).where(eq(salesSettings.tenantId, tenantId)).limit(1);
  return salesOutputVatRatePercent({
    vatRegistered: settings?.vatRegistered === '1',
    saleChannel: 'domestic',
    domesticRatePercent: Number(settings?.vatRatePercent ?? 18),
    exportRatePercent: Number(settings?.exportVatRatePercent ?? 0),
  });
}

function remainingOf(row: {
  issuedAmount: string;
  appliedAmount: string;
  refundedAmount: string;
  expenseSettledAmount: string;
  returnedCashAmount: string;
}): number {
  return advanceOutstanding({
    kind: 'customer',
    issued: Number(row.issuedAmount),
    applied: Number(row.appliedAmount),
    refunded: Number(row.refundedAmount),
    expenseSettled: Number(row.expenseSettledAmount),
    returnedCash: Number(row.returnedCashAmount),
  });
}

async function loadParty(tenantId: string, partyId: string, kind: AdvanceKind) {
  const [party] = await db()
    .select({
      id: parties.id,
      name: parties.name,
      kind: parties.kind,
      isCustomer: parties.isCustomer,
      isVendor: parties.isVendor,
    })
    .from(parties)
    .where(and(eq(parties.tenantId, tenantId), eq(parties.id, partyId), isNull(parties.voidedAt)))
    .limit(1);
  if (!party) throw new Error('Party was not found.');
  if (kind === 'customer' && party.isCustomer !== '1' && party.kind !== 'customer') {
    throw new Error('Choose a customer for a customer advance.');
  }
  if (kind === 'supplier' && party.isVendor !== '1' && party.kind !== 'vendor') {
    throw new Error('Choose a supplier for a supplier advance.');
  }
  if (kind === 'staff' && party.kind !== 'staff') {
    throw new Error('Choose a staff party for a staff advance.');
  }
  return party;
}

const CUSTOMER_APPLY_TYPES = ['sales_invoice', 'pos_sale', 'customer_invoice'] as const;
const SUPPLIER_APPLY_TYPES = ['purchase', 'import_purchase', 'vendor_bill', 'cash_purchase'] as const;

export async function listAdvanceParties(): Promise<
  Array<{ id: string; name: string; kind: string; isCustomer: string; isVendor: string }>
> {
  await assertPermission('accounting.accounts.read', 'read');
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const rows = await db()
      .select({
        id: parties.id,
        name: parties.name,
        kind: parties.kind,
        isCustomer: parties.isCustomer,
        isVendor: parties.isVendor,
      })
      .from(parties)
      .where(and(eq(parties.tenantId, user.tenantId), isNull(parties.voidedAt)));
    return rows;
  });
}

/** The VAT rate of a customer advance for this company; 0 when it is not registered for VAT. */
export async function customerAdvanceVatRate(): Promise<number> {
  await assertPermission('accounting.accounts.read', 'read');
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, () => advanceVatRate(user.tenantId));
}

export async function listOpenAdvanceDocuments(): Promise<
  Array<{ id: string; partyId: string; documentNumber: string; documentType: string; balanceDue: number }>
> {
  await assertPermission('accounting.accounts.read', 'read');
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const rows = await db()
      .select({
        id: businessDocuments.id,
        partyId: businessDocuments.partyId,
        documentNumber: businessDocuments.documentNumber,
        documentType: businessDocuments.documentType,
        balanceDue: businessDocuments.balanceDue,
      })
      .from(businessDocuments)
      .where(
        and(
          eq(businessDocuments.tenantId, user.tenantId),
          isNull(businessDocuments.voidedAt),
          inArray(businessDocuments.documentType, [...CUSTOMER_APPLY_TYPES, ...SUPPLIER_APPLY_TYPES]),
          sql`${businessDocuments.balanceDue}::numeric > 0`,
        ),
      );
    return rows.map((row) => ({
      id: row.id,
      partyId: row.partyId,
      documentNumber: row.documentNumber,
      documentType: row.documentType,
      balanceDue: Number(row.balanceDue),
    }));
  });
}

export async function listPartyAdvances(kind?: AdvanceKind): Promise<
  Array<{
    id: string;
    kind: AdvanceKind;
    partyId: string;
    partyName: string;
    issuedOn: string;
    issued: number;
    remaining: number;
    /** VAT received with the advance (0 without). */
    vat: number;
    status: string;
    version: number;
  }>
> {
  await assertPermission('accounting.accounts.read', 'read');
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const rows = await db()
      .select({
        id: partyAdvances.id,
        kind: partyAdvances.kind,
        partyId: partyAdvances.partyId,
        partyName: parties.name,
        issuedOn: partyAdvances.issuedOn,
        issuedAmount: partyAdvances.issuedAmount,
        appliedAmount: partyAdvances.appliedAmount,
        refundedAmount: partyAdvances.refundedAmount,
        expenseSettledAmount: partyAdvances.expenseSettledAmount,
        returnedCashAmount: partyAdvances.returnedCashAmount,
        vatAmount: partyAdvances.vatAmount,
        vatUsed: vatUsedOf,
        status: partyAdvances.status,
        version: partyAdvances.version,
      })
      .from(partyAdvances)
      .innerJoin(parties, eq(parties.id, partyAdvances.partyId))
      .where(
        and(
          eq(partyAdvances.tenantId, user.tenantId),
          isNull(partyAdvances.voidedAt),
          kind ? eq(partyAdvances.kind, kind) : sql`true`,
        ),
      )
      .orderBy(desc(partyAdvances.createdAt));
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind as AdvanceKind,
      partyId: row.partyId,
      partyName: row.partyName,
      issuedOn: row.issuedOn,
      // With the VAT received: what the customer paid, and what can still be used.
      issued: Math.round((Number(row.issuedAmount) + Number(row.vatAmount)) * 100) / 100,
      remaining: (() => {
        const open = openOf(row);
        return Math.round((open.net + open.vat) * 100) / 100;
      })(),
      vat: Number(row.vatAmount),
      status: row.status,
      version: row.version,
    }));
  });
}

export async function issuePartyAdvance(input: {
  kind: AdvanceKind;
  partyId: string;
  amount: number;
  date: string;
  cashCode?: string;
  notes?: string;
  taxable?: boolean;
  idempotencyKey: string;
}): Promise<AdvanceActionResult<{ id: string; remaining: number }>> {
  try {
    // Only a customer advance can carry VAT (output VAT when the money arrives). Supplier and staff advances still cannot.
    if (input.taxable && input.kind !== 'customer') return { ok: false, error: TAXABLE_ADVANCE_REFUSAL };
    await assertPermission(writeKey(input.kind), 'write');
    const user = await requireTenantContext();
    const amount = moneyAmount(input.amount);
    if (amount <= 0) return { ok: false, error: 'Amount must be greater than zero.' };
    const { idempotencyKey: operationKey, ...request } = input;
    return await withTenantContext(user.tenantId, () =>
      oncePerForm<AdvanceActionResult<{ id: string; remaining: number }>>({ tenantId: user.tenantId, operationKey, kind: 'advance', request }, async () => {
      const party = await loadParty(user.tenantId, input.partyId, input.kind);
      const cashCode = input.cashCode || '1000';
      const cash = await resolveAccountByCode(user.tenantId, cashCode);
      if (!cash) return { ok: false, error: `Cash/bank account ${cashCode} was not found.` };
      const controlCode = input.kind === 'customer' ? '2410' : input.kind === 'supplier' ? '1350' : '1360';
      const control = await resolveAccountByCode(user.tenantId, controlCode);
      if (!control) return { ok: false, error: `Advance account ${controlCode} is missing from this company chart.` };
      let vat = 0;
      if (input.taxable) {
        const rate = await advanceVatRate(user.tenantId);
        if (rate <= 0) return { ok: false, error: 'This company is not registered for VAT, so an advance cannot include VAT.' };
        vat = splitVatInclusive(amount, rate).vat;
      }
      const net = Math.round((amount - vat) * 100) / 100;
      const lines =
        input.kind === 'customer'
          ? customerAdvanceIssueLines(net, cashCode, vat)
          : input.kind === 'supplier'
            ? supplierAdvanceIssueLines(amount, cashCode)
            : staffAdvanceIssueLines(amount, cashCode);
      // One DB transaction for the whole action (CoreGuard §4.2): journal, advance row and audit link commit together.
      const row = await db().transaction(async () => {
        const description = `${input.kind} advance ${amount.toFixed(2)}`;
        const advanceId = randomUUID();
        const posted = await postOperation({
          tenantId: user.tenantId,
          userId: user.id,
          operationKey: childKey(operationKey, 'entry'),
          kind: 'advance',
          source: { kind: 'party_advance', id: advanceId },
          date: input.date,
          partyId: party.id,
          transaction: {
            accountingType: input.kind === 'staff' ? 'expense' : 'transfer',
            direction: input.kind === 'customer' ? 'in' : 'out',
            party: party.name,
            description,
            paymentMethod: 'Bank',
            paymentAccountId: cash.id,
            notes: input.notes,
          },
          memo: description,
          entryNotes: input.notes,
          lines: await ledgerLines(user.tenantId, lines),
          audit: { tableName: 'party_advances', recordId: advanceId, newValues: { description, amount: amount.toFixed(2), lines } },
        });
        const [inserted] = await db()
          .insert(partyAdvances)
          .values({
            id: advanceId,
            tenantId: user.tenantId,
            partyId: party.id,
            kind: input.kind,
            accountId: control.id,
            cashAccountId: cash.id,
            status: 'open',
            issuedAmount: (input.kind === 'customer' ? net : amount).toFixed(2),
            vatAmount: vat.toFixed(2),
            issuedOn: input.date,
            notes: input.notes ?? null,
            idempotencyKey: operationKey,
            sourceTransactionId: posted.transactionId,
            sourceJournalId: posted.journalId,
            createdBy: user.id,
          })
          .returning({ id: partyAdvances.id });
        if (!inserted) throw new Error('Could not record the advance.');
        return inserted;
      });
      revalidatePath('/advances');
      revalidatePath('/accounts');
      return { ok: true, data: { id: row.id, remaining: amount } };
    }));
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Could not issue the advance.') };
  }
}

export async function applyPartyAdvance(input: {
  advanceId: string;
  amount: number;
  documentId?: string;
  expenseCode?: string;
  kind: 'apply' | 'refund' | 'expense_settle' | 'return_cash';
  /** When it happened. Without one: the day of the advance. */
  date?: string;
  /** Where returned or refunded money goes. Without one: the account the advance used. */
  cashCode?: string;
  expectedVersion: number;
  operationKey: string;
}): Promise<AdvanceActionResult<{ remaining: number }>> {
  try {
    const user = await requireTenantContext();
    const { operationKey, ...request } = input;
    return await withTenantContext(user.tenantId, () =>
      oncePerForm<AdvanceActionResult<{ remaining: number }>>({ tenantId: user.tenantId, operationKey, kind: 'advance_settlement', request }, async () => {
      const [advance] = await db()
        .select()
        .from(partyAdvances)
        .where(and(eq(partyAdvances.tenantId, user.tenantId), eq(partyAdvances.id, input.advanceId), isNull(partyAdvances.voidedAt)))
        .limit(1);
      if (!advance) return { ok: false, error: 'Advance was not found.' };
      await assertPermission(writeKey(advance.kind as AdvanceKind), 'write');
      if (advance.version !== input.expectedVersion) {
        return { ok: false, error: 'This advance changed since you opened it. Reload and try again.' };
      }
      if (advance.kind === 'staff' && (input.kind === 'apply' || input.kind === 'refund')) {
        return { ok: false, error: 'Staff advances use expense settlement or unused cash return.' };
      }
      if (advance.kind !== 'staff' && (input.kind === 'expense_settle' || input.kind === 'return_cash')) {
        return { ok: false, error: 'Expense settlement and cash return are only for staff advances.' };
      }
      if (input.kind === 'apply' && !input.documentId) {
        return { ok: false, error: 'Choose the invoice or bill to apply this advance to.' };
      }
      const state = {
        kind: advance.kind as AdvanceKind,
        issued: Number(advance.issuedAmount),
        applied: Number(advance.appliedAmount),
        refunded: Number(advance.refundedAmount),
        expenseSettled: Number(advance.expenseSettledAmount),
        returnedCash: Number(advance.returnedCashAmount),
      };
      // The amount typed is what the customer gets or pays, VAT included; the advance account moves by the part without VAT.
      const gross = moneyAmount(input.amount);
      const [{ vatUsed } = { vatUsed: '0' }] = await db()
        .select({ vatUsed: sql<string>`COALESCE(SUM(${partyAdvanceAllocations.vatAmount}), 0)` })
        .from(partyAdvanceAllocations)
        .where(and(eq(partyAdvanceAllocations.advanceId, advance.id), isNull(partyAdvanceAllocations.voidedAt)));
      const open = openOf({ ...advance, vatUsed });
      if (gross > open.net + open.vat + 0.005) return { ok: false, error: 'Cannot apply more than the outstanding advance.' };
      const share = advanceVatShare(gross, open);
      const check = canApplyAdvance(state, share.net);
      if (!check.ok) return { ok: false, error: check.error };
      const amount = share.net;
      const [party] = await db()
        .select({ name: parties.name })
        .from(parties)
        .where(eq(parties.id, advance.partyId))
        .limit(1);
      const date = input.date || advance.issuedOn;
      if (date < advance.issuedOn) return { ok: false, error: `This advance is from ${advance.issuedOn}. Choose that day or a later one.` };
      const [original] = await db()
        .select({ code: accounts.code })
        .from(accounts)
        .where(eq(accounts.id, advance.cashAccountId))
        .limit(1);
      const cashCode = input.cashCode || original?.code || '1000';
      const cash = await resolveAccountByCode(user.tenantId, cashCode);
      if (!cash || (input.cashCode && !isSpendableCashCode(cashCode))) return { ok: false, error: `Cash/bank account ${cashCode} was not found.` };
      let document: { id: string; partyId: string; balanceDue: string; paidAmount: string; transactionId: string | null; documentType: string } | null = null;
      if (input.kind === 'apply' && input.documentId) {
        const [doc] = await db()
          .select({
            id: businessDocuments.id,
            partyId: businessDocuments.partyId,
            balanceDue: businessDocuments.balanceDue,
            paidAmount: businessDocuments.paidAmount,
            transactionId: businessDocuments.transactionId,
            documentType: businessDocuments.documentType,
          })
          .from(businessDocuments)
          .where(
            and(
              eq(businessDocuments.tenantId, user.tenantId),
              eq(businessDocuments.id, input.documentId),
              isNull(businessDocuments.voidedAt),
            ),
          )
          .limit(1);
        if (!doc) return { ok: false, error: 'Document was not found.' };
        if (doc.partyId !== advance.partyId) return { ok: false, error: 'Advance and document belong to different parties.' };
        const allowed =
          advance.kind === 'customer'
            ? (CUSTOMER_APPLY_TYPES as readonly string[]).includes(doc.documentType)
            : (SUPPLIER_APPLY_TYPES as readonly string[]).includes(doc.documentType);
        if (!allowed) return { ok: false, error: 'That document cannot take this kind of advance.' };
        if (gross > Number(doc.balanceDue) + 0.005) {
          return { ok: false, error: 'Cannot apply more than the document balance.' };
        }
        document = doc;
      }
      const lines =
        input.kind === 'apply' && advance.kind === 'customer'
          ? customerAdvanceApplyLines(amount, share.vat)
          : input.kind === 'apply' && advance.kind === 'supplier'
            ? supplierAdvanceApplyLines(amount)
            : input.kind === 'refund' && advance.kind === 'customer'
              ? customerAdvanceRefundLines(amount, cashCode, share.vat)
              : input.kind === 'refund' && advance.kind === 'supplier'
                ? supplierAdvanceRefundLines(amount, cashCode)
                : input.kind === 'expense_settle'
                  ? staffAdvanceExpenseLines(amount, input.expenseCode || '6800')
                  : staffAdvanceReturnLines(amount, cashCode);
      const remaining = Math.round((check.remaining + open.vat - share.vat) * 100) / 100;
      // One DB transaction for the whole action (CoreGuard §4.2): journal, allocation, advance, document and
      // settlement allocation commit together or not at all.
      await db().transaction(async () => {
        const description = `${advance.kind} advance ${input.kind} ${gross.toFixed(2)}`;
        const posted = await postOperation({
          tenantId: user.tenantId,
          userId: user.id,
          operationKey: childKey(operationKey, 'entry'),
          kind: 'advance_settlement',
          date,
          partyId: advance.partyId,
          transaction: {
            accountingType: 'transfer',
            direction: input.kind === 'refund' || input.kind === 'return_cash' ? 'in' : 'out',
            party: party?.name || 'Advance',
            description,
            paymentMethod: 'Bank',
            paymentAccountId: cash.id,
          },
          memo: description,
          lines: await ledgerLines(user.tenantId, lines),
          audit: { tableName: 'party_advance_allocations', newValues: { description, amount: amount.toFixed(2), lines } },
        });
        await db().insert(partyAdvanceAllocations).values({
          tenantId: user.tenantId,
          advanceId: advance.id,
          kind: input.kind,
          amount: amount.toFixed(2),
          vatAmount: share.vat.toFixed(2),
          documentId: document?.id ?? null,
          transactionId: posted.transactionId,
          journalId: posted.journalId,
          createdBy: user.id,
        });
        const next = {
          appliedAmount: (Number(advance.appliedAmount) + (input.kind === 'apply' ? amount : 0)).toFixed(2),
          refundedAmount: (Number(advance.refundedAmount) + (input.kind === 'refund' ? amount : 0)).toFixed(2),
          expenseSettledAmount: (Number(advance.expenseSettledAmount) + (input.kind === 'expense_settle' ? amount : 0)).toFixed(2),
          returnedCashAmount: (Number(advance.returnedCashAmount) + (input.kind === 'return_cash' ? amount : 0)).toFixed(2),
        };
        const [updated] = await db()
          .update(partyAdvances)
          .set({
            ...next,
            status: remaining < 0.005 ? 'closed' : 'open',
            version: advance.version + 1,
            updatedAt: sql`NOW()`,
          })
          .where(and(eq(partyAdvances.id, advance.id), eq(partyAdvances.version, advance.version)))
          .returning({ id: partyAdvances.id });
        // Throw, not return: the journal above must roll back with the stale advance.
        if (!updated) throw new Error('This advance changed since you opened it. Reload and try again.');
        if (document && input.kind === 'apply') {
          if (!document.transactionId) throw new Error('This document is not posted, so an advance cannot be applied to it.');
          await allocate({
            tenantId: user.tenantId,
            operationKey: childKey(operationKey, 'allocation'),
            paymentTransactionId: posted.transactionId,
            invoiceTransactionId: document.transactionId,
            amount: gross.toFixed(2),
          });
        }
      });
      revalidatePath('/advances');
      revalidatePath('/accounts');
      return { ok: true, data: { remaining } };
    }));
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Could not apply the advance.') };
  }
}
