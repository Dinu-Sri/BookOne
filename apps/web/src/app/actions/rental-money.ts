'use server';

import { userMessageForError } from '@/lib/coreguard-errors';
import { revalidatePath } from 'next/cache';
import { centsToString, isLiquidTenderCode, toCents } from '@bookone/accounting';
import { allocate, childKey, postOperation } from '@bookone/ledger-core';
import { requireTenantContext } from '@bookone/auth';
import {
  accounts,
  and,
  businessDocumentLines,
  businessDocuments,
  db,
  eq,
  isNull,
  parties,
  pgClient,
  rentalEvents,
  sql,
  withTenantContext,
} from '@bookone/db';
import { getRentalSettings } from '@/app/actions/rental-settings';
import { assertPermission } from '@/lib/access';
import { assertModuleWrite } from '@/lib/module-access';
import { oncePerForm } from '@/lib/operation';
import { suggestedEventDeposit } from '@/lib/rental-core';

function money(n: number) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/** What the person asked for, without the key. */
function form<T extends { operationKey: string }>({ operationKey: _key, ...rest }: T) {
  return rest;
}

function depositOpen(row: { depositHeld: string | number; depositApplied: string | number; depositRefunded: string | number }) {
  return money(Number(row.depositHeld) - Number(row.depositApplied) - Number(row.depositRefunded));
}

async function accountByCode(tenantId: string, code: string) {
  const [row] = await db()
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
  if (!row) throw new Error(`Account ${code} is missing from the chart of accounts.`);
  return row;
}

function assertEligibleRentalTender(account: { code: string; type: string; isActive: string }) {
  if (account.type !== 'asset' || account.isActive !== '1' || !isLiquidTenderCode(account.code)) {
    throw new Error('Payment must use an active cash, bank, or card account.');
  }
}

async function lockRentalEvent(tenantId: string, eventId: string) {
  const rows = await pgClient()`
    select id from rental_events
    where id = ${eventId}::uuid and tenant_id = ${tenantId}::uuid
    for update
  `;
  if (!rows.length) throw new Error('No hire event on this document.');
}

// CoreGuard Step 2: the period check is guard G05 in the database (any posting dated in a locked month is refused).

function revalidateMoney(documentId: string) {
  revalidatePath('/inventory/on-rent');
  revalidatePath('/sales/invoices');
  revalidatePath(`/sales/invoices/${documentId}`);
  revalidatePath('/journal');
}

async function postBalanced(params: {
  tenantId: string;
  userId: string;
  party: string;
  description: string;
  amount: number;
  date: string;
  paymentAccountId: string;
  debitAccountId: string;
  creditAccountId: string;
  categoryCode: string;
  categoryName: string;
  direction: 'money_in' | 'money_out';
  invoiceRef?: string;
  partyId: string | null;
  operationKey: string;
}): Promise<{ transactionId: string }> {
  const amount = centsToString(toCents(params.amount));
  const deposits = await accountByCode(params.tenantId, '2400');
  // The deposit line names the customer it belongs to; ledger-core names the party on receivables itself.
  const line = (accountId: string) => ({ accountId, amount, memo: params.description, partyId: accountId === deposits.id ? (params.partyId ?? undefined) : undefined });
  return postOperation({
    tenantId: params.tenantId,
    userId: params.userId,
    operationKey: params.operationKey,
    kind: 'rental',
    date: params.date,
    partyId: params.partyId ?? undefined,
    transaction: {
      accountingType: 'payment',
      direction: params.direction,
      party: params.party,
      description: params.description,
      paymentMethod: 'Bank',
      paymentAccountId: params.paymentAccountId,
      categoryCode: params.categoryCode,
      categoryName: params.categoryName,
      categoryConfidence: '1.00',
      categorySource: 'rental',
      invoiceRef: params.invoiceRef,
    },
    memo: params.description,
    lines: [
      { ...line(params.debitAccountId), side: 'debit' },
      { ...line(params.creditAccountId), side: 'credit' },
    ],
    audit: { tableName: 'transactions', notes: params.description },
  });
}

export type RentalMoneyState = {
  documentId: string;
  documentNumber: string;
  partyName: string;
  depositHeld: number;
  depositApplied: number;
  depositRefunded: number;
  depositOpen: number;
  suggestedDeposit: number;
  defaultLateFeePerDay: number;
  paymentAccounts: { code: string; name: string }[];
};

export async function getRentalMoneyState(documentId: string): Promise<RentalMoneyState | null> {
  const user = await requireTenantContext();
  const settings = await getRentalSettings();
  return withTenantContext(user.tenantId, async () => {
    const [doc] = await db()
      .select({
        id: businessDocuments.id,
        documentNumber: businessDocuments.documentNumber,
        partyName: parties.name,
      })
      .from(businessDocuments)
      .leftJoin(parties, eq(parties.id, businessDocuments.partyId))
      .where(
        and(
          eq(businessDocuments.tenantId, user.tenantId),
          eq(businessDocuments.id, documentId),
          isNull(businessDocuments.voidedAt),
        ),
      )
      .limit(1);
    if (!doc) return null;

    const [event] = await db()
      .select()
      .from(rentalEvents)
      .where(
        and(
          eq(rentalEvents.tenantId, user.tenantId),
          eq(rentalEvents.documentId, documentId),
          isNull(rentalEvents.voidedAt),
        ),
      )
      .limit(1);

    const lines = await db()
      .select({
        productId: businessDocumentLines.productId,
        quantity: businessDocumentLines.quantity,
        unitPrice: businessDocumentLines.unitPrice,
        lineTotal: businessDocumentLines.lineTotal,
      })
      .from(businessDocumentLines)
      .where(
        and(eq(businessDocumentLines.documentId, documentId), isNull(businessDocumentLines.voidedAt)),
      );

    const { inventoryProducts } = await import('@bookone/db');
    let hireTotal = 0;
    let itemDeposits = 0;
    for (const line of lines) {
      if (!line.productId) continue;
      const [product] = await db()
        .select({
          productType: inventoryProducts.productType,
          depositAmount: inventoryProducts.depositAmount,
        })
        .from(inventoryProducts)
        .where(eq(inventoryProducts.id, line.productId))
        .limit(1);
      if (product?.productType !== 'rental') continue;
      hireTotal += Number(line.lineTotal);
      itemDeposits += Number(product.depositAmount ?? 0) * Number(line.quantity);
    }

    const suggested = suggestedEventDeposit({
      mode: settings.defaultDepositMode,
      eventAmount: Number(settings.defaultEventDepositAmount),
      eventPercent: Number(settings.defaultEventDepositPercent),
      hireTotal,
      itemDeposits,
    });

    const payAccounts = await db()
      .select({ code: accounts.code, name: accounts.name })
      .from(accounts)
      .where(
        and(
          eq(accounts.tenantId, user.tenantId),
          isNull(accounts.voidedAt),
          sql`${accounts.code} in ('1000','1100','1200')`,
        ),
      );

    const held = Number(event?.depositHeld ?? 0);
    const applied = Number(event?.depositApplied ?? 0);
    const refunded = Number(event?.depositRefunded ?? 0);

    return {
      documentId: doc.id,
      documentNumber: doc.documentNumber,
      partyName: doc.partyName ?? 'Customer',
      depositHeld: money(held),
      depositApplied: money(applied),
      depositRefunded: money(refunded),
      depositOpen: money(held - applied - refunded),
      suggestedDeposit: suggested,
      defaultLateFeePerDay: Number(settings.defaultLateFeePerDay),
      paymentAccounts:
        payAccounts.length > 0
          ? payAccounts
          : [
              { code: '1100', name: 'Bank' },
              { code: '1000', name: 'Cash' },
            ],
    };
  });
}

export async function collectRentalDeposit(input: {
  documentId: string;
  amount: number;
  paymentAccountCode?: string;
  operationKey: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const amount = money(input.amount);
    if (amount <= 0) return { ok: false, error: 'Enter a deposit amount.' };
    await assertPermission('rental.dispatch.write', 'write');
    await assertModuleWrite('rental');
    const user = await requireTenantContext();
    const today = new Date().toISOString().slice(0, 10);
    await withTenantContext(user.tenantId, async () => {
      await oncePerForm({ tenantId: user.tenantId, operationKey: input.operationKey, kind: 'hire_deposit', request: form(input) }, async () => {
        const [doc] = await db()
          .select({
            id: businessDocuments.id,
            documentNumber: businessDocuments.documentNumber,
            partyName: parties.name,
            partyId: businessDocuments.partyId,
          })
          .from(businessDocuments)
          .leftJoin(parties, eq(parties.id, businessDocuments.partyId))
          .where(and(eq(businessDocuments.id, input.documentId), eq(businessDocuments.tenantId, user.tenantId)))
          .limit(1);
        if (!doc) throw new Error('Document not found.');
        const [event] = await db()
          .select()
          .from(rentalEvents)
          .where(
            and(
              eq(rentalEvents.documentId, input.documentId),
              eq(rentalEvents.tenantId, user.tenantId),
              isNull(rentalEvents.voidedAt),
            ),
          )
          .limit(1);
        if (!event) throw new Error('This document has no hire event yet. Save hire dates first.');
        await lockRentalEvent(user.tenantId, event.id);
        const [locked] = await db()
          .select()
          .from(rentalEvents)
          .where(eq(rentalEvents.id, event.id))
          .limit(1);
        const heldRow = locked ?? event;
        const bank = await accountByCode(user.tenantId, input.paymentAccountCode || '1100');
        assertEligibleRentalTender(bank);
        const liability = await accountByCode(user.tenantId, '2400');
        await postBalanced({
          tenantId: user.tenantId,
          userId: user.id,
          party: doc.partyName ?? 'Customer',
          description: `Hire deposit ${doc.documentNumber}`,
          amount,
          date: today,
          paymentAccountId: bank.id,
          debitAccountId: bank.id,
          creditAccountId: liability.id,
          categoryCode: '2400',
          categoryName: liability.name,
          direction: 'money_in',
          invoiceRef: doc.documentNumber,
          partyId: doc.partyId,
          operationKey: childKey(input.operationKey, 'entry'),
        });
        await db()
          .update(rentalEvents)
          .set({
            depositHeld: (Number(heldRow.depositHeld) + amount).toFixed(2),
            updatedAt: new Date(),
          })
          .where(eq(rentalEvents.id, event.id));
        return { ok: true };
      });
    });
    revalidateMoney(input.documentId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not collect deposit.') };
  }
}

export async function refundRentalDeposit(input: {
  documentId: string;
  amount: number;
  paymentAccountCode?: string;
  operationKey: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const amount = money(input.amount);
    if (amount <= 0) return { ok: false, error: 'Enter a refund amount.' };
    await assertPermission('rental.dispatch.write', 'write');
    await assertModuleWrite('rental');
    const user = await requireTenantContext();
    const today = new Date().toISOString().slice(0, 10);
    await withTenantContext(user.tenantId, async () => {
      await oncePerForm({ tenantId: user.tenantId, operationKey: input.operationKey, kind: 'hire_deposit_refund', request: form(input) }, async () => {
        const [doc] = await db()
          .select({
            id: businessDocuments.id,
            documentNumber: businessDocuments.documentNumber,
            partyName: parties.name,
            partyId: businessDocuments.partyId,
          })
          .from(businessDocuments)
          .leftJoin(parties, eq(parties.id, businessDocuments.partyId))
          .where(and(eq(businessDocuments.id, input.documentId), eq(businessDocuments.tenantId, user.tenantId)))
          .limit(1);
        if (!doc) throw new Error('Document not found.');
        const [event] = await db()
          .select()
          .from(rentalEvents)
          .where(
            and(
              eq(rentalEvents.documentId, input.documentId),
              eq(rentalEvents.tenantId, user.tenantId),
              isNull(rentalEvents.voidedAt),
            ),
          )
          .limit(1);
        if (!event) throw new Error('No hire event on this document.');
        await lockRentalEvent(user.tenantId, event.id);
        const [locked] = await db()
          .select()
          .from(rentalEvents)
          .where(eq(rentalEvents.id, event.id))
          .limit(1);
        const open = depositOpen(locked ?? event);
        if (amount > open + 0.005) throw new Error(`Refund ${amount} is more than open deposit ${open}.`);
        const bank = await accountByCode(user.tenantId, input.paymentAccountCode || '1100');
        assertEligibleRentalTender(bank);
        const liability = await accountByCode(user.tenantId, '2400');
        await postBalanced({
          tenantId: user.tenantId,
          userId: user.id,
          party: doc.partyName ?? 'Customer',
          description: `Hire deposit refund ${doc.documentNumber}`,
          amount,
          date: today,
          paymentAccountId: bank.id,
          debitAccountId: liability.id,
          creditAccountId: bank.id,
          categoryCode: '2400',
          categoryName: liability.name,
          direction: 'money_out',
          invoiceRef: doc.documentNumber,
          partyId: doc.partyId,
          operationKey: childKey(input.operationKey, 'entry'),
        });
        await db()
          .update(rentalEvents)
          .set({
            depositRefunded: (Number((locked ?? event).depositRefunded) + amount).toFixed(2),
            updatedAt: new Date(),
          })
          .where(eq(rentalEvents.id, event.id));
        return { ok: true };
      });
    });
    revalidateMoney(input.documentId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not refund deposit.') };
  }
}

export async function invoiceHireCharges(input: {
  documentId: string;
  damageCharge?: number;
  lateFee?: number;
  extraHire?: number;
  applyDeposit?: boolean;
  operationKey: string;
}): Promise<{ ok: boolean; error?: string; invoiceId?: string }> {
  try {
    const damageCharge = money(input.damageCharge ?? 0);
    const lateFee = money(input.lateFee ?? 0);
    const extraHire = money(input.extraHire ?? 0);
    if (damageCharge + lateFee + extraHire <= 0) {
      return { ok: false, error: 'Enter a damage, late-fee, or extra hire amount.' };
    }
    await assertPermission('rental.dispatch.write', 'write');
    await assertModuleWrite('rental');
    const user = await requireTenantContext();
    const today = new Date().toISOString().slice(0, 10);

    const { createCommercialDocument } = await import('@/app/actions/commercial-docs');
    const ctx = await withTenantContext(user.tenantId, async () => {
      const [doc] = await db()
        .select({
          id: businessDocuments.id,
          documentNumber: businessDocuments.documentNumber,
          partyName: parties.name,
          partyId: businessDocuments.partyId,
        })
        .from(businessDocuments)
        .leftJoin(parties, eq(parties.id, businessDocuments.partyId))
        .where(and(eq(businessDocuments.id, input.documentId), eq(businessDocuments.tenantId, user.tenantId)))
        .limit(1);
      if (!doc) throw new Error('Document not found.');
      const [event] = await db()
        .select()
        .from(rentalEvents)
        .where(
          and(
            eq(rentalEvents.documentId, input.documentId),
            eq(rentalEvents.tenantId, user.tenantId),
            isNull(rentalEvents.voidedAt),
          ),
        )
        .limit(1);
      return { doc, event };
    });

    const lines: { description: string; quantity: number; unitPrice: number; accountCode: string }[] = [];
    if (damageCharge > 0) {
      lines.push({
        description: `Damage / missing hire kit (${ctx.doc.documentNumber})`,
        quantity: 1,
        unitPrice: damageCharge,
        accountCode: '4450',
      });
    }
    if (lateFee > 0) {
      lines.push({
        description: `Late return fee (${ctx.doc.documentNumber})`,
        quantity: 1,
        unitPrice: lateFee,
        accountCode: '4450',
      });
    }
    if (extraHire > 0) {
      lines.push({
        description: `Hire extension (${ctx.doc.documentNumber})`,
        quantity: 1,
        unitPrice: extraHire,
        accountCode: '4400',
      });
    }

    // One DB transaction for the whole action (CoreGuard §4.2): the charges invoice and the deposit applied to it
    // commit together or not at all.
    const { invoiceId } = await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey: input.operationKey, kind: 'hire_charges', request: form(input) }, async () => {
        const created = await createCommercialDocument({
          idempotencyKey: childKey(input.operationKey, 'invoice'),
          documentType: 'sales_invoice',
          partyName: ctx.doc.partyName ?? 'Customer',
          issueDate: today,
          notes: `Hire charges for ${ctx.doc.documentNumber}`,
          saleChannel: 'local',
          invoiceKind: 'commercial',
          sourceDocumentId: input.documentId,
          linkSourceWithoutConversion: true,
          lines,
        });
        // Throw, not return, so nothing of this action is kept.
        if (!created.ok || !created.id) {
          throw new Error(created.error || 'Could not create hire charges invoice.');
        }
        const invoiceId = created.id;

        if (input.applyDeposit && ctx.event) {
          // Read again under the lock, so two people cannot use the same deposit.
          await lockRentalEvent(user.tenantId, ctx.event.id);
          const [event] = await db().select().from(rentalEvents).where(eq(rentalEvents.id, ctx.event.id)).limit(1);
          const apply = Math.min(depositOpen(event!), money(damageCharge + lateFee + extraHire));
          if (apply > 0) {
            const [chargeDoc] = await db()
              .select({
                id: businessDocuments.id,
                documentNumber: businessDocuments.documentNumber,
                paidAmount: businessDocuments.paidAmount,
                total: businessDocuments.total,
              })
              .from(businessDocuments)
              .where(eq(businessDocuments.id, invoiceId))
              .limit(1);
            const liability = await accountByCode(user.tenantId, '2400');
            const ar = await accountByCode(user.tenantId, '1300');
            await postBalanced({
              tenantId: user.tenantId,
              userId: user.id,
              party: ctx.doc.partyName ?? 'Customer',
              description: `Apply hire deposit to ${chargeDoc?.documentNumber ?? 'charges'}`,
              amount: apply,
              date: today,
              paymentAccountId: liability.id,
              debitAccountId: liability.id,
              creditAccountId: ar.id,
              categoryCode: '2400',
              categoryName: liability.name,
              direction: 'money_out',
              invoiceRef: chargeDoc?.documentNumber,
              partyId: ctx.doc.partyId,
              operationKey: childKey(input.operationKey, 'deposit'),
            });
            if (chargeDoc) {
              const newPaid = Number(chargeDoc.paidAmount) + apply;
              const newBalance = Math.max(0, Number(chargeDoc.total) - newPaid);
              await db()
                .update(businessDocuments)
                .set({
                  paidAmount: newPaid.toFixed(2),
                  balanceDue: newBalance.toFixed(2),
                  status: newBalance <= 0.005 ? 'paid' : 'partial',
                  updatedAt: new Date(),
                })
                .where(eq(businessDocuments.id, chargeDoc.id));
            }
            await db()
              .update(rentalEvents)
              .set({
                depositApplied: (Number(event!.depositApplied) + apply).toFixed(2),
                updatedAt: new Date(),
              })
              .where(eq(rentalEvents.id, event!.id));
          }
        }
        return { ok: true, invoiceId };
      }),
    );

    revalidateMoney(input.documentId);
    revalidatePath(`/sales/invoices/${invoiceId}`);
    return { ok: true, invoiceId };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not invoice hire charges.') };
  }
}

/**
 * Uses the customer's hire deposit for an invoice that already exists (golden GC-003 E09a), as the hire contract allows:
 * Dr 2400 hire deposits, Cr 1300 receivables, and the invoice is settled by that amount.
 */
export async function applyRentalDepositToInvoice(input: {
  documentId: string;
  invoiceId: string;
  amount: number;
  date?: string;
  operationKey: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const amount = money(input.amount);
    if (amount <= 0) return { ok: false, error: 'Enter the amount of the deposit to use.' };
    await assertPermission('rental.dispatch.write', 'write');
    await assertModuleWrite('rental');
    const user = await requireTenantContext();
    const date = input.date || new Date().toISOString().slice(0, 10);

    await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey: input.operationKey, kind: 'hire_deposit_apply', request: form(input) }, async () => {
        const [order] = await db()
          .select({ id: businessDocuments.id, documentNumber: businessDocuments.documentNumber, partyId: businessDocuments.partyId, partyName: parties.name })
          .from(businessDocuments)
          .leftJoin(parties, eq(parties.id, businessDocuments.partyId))
          .where(and(eq(businessDocuments.id, input.documentId), eq(businessDocuments.tenantId, user.tenantId)))
          .limit(1);
        if (!order) throw new Error('Hire order not found.');
        const [invoice] = await db()
          .select({
            id: businessDocuments.id,
            documentNumber: businessDocuments.documentNumber,
            documentType: businessDocuments.documentType,
            partyId: businessDocuments.partyId,
            balanceDue: businessDocuments.balanceDue,
            transactionId: businessDocuments.transactionId,
            voidedAt: businessDocuments.voidedAt,
          })
          .from(businessDocuments)
          .where(and(eq(businessDocuments.id, input.invoiceId), eq(businessDocuments.tenantId, user.tenantId)))
          .limit(1);
        if (!invoice || invoice.voidedAt || invoice.documentType !== 'sales_invoice') throw new Error('Choose a sales invoice.');
        if (invoice.partyId !== order.partyId) throw new Error('The deposit belongs to another customer.');
        if (!invoice.transactionId) throw new Error('This invoice is not posted, so a deposit cannot be used for it.');
        if (amount > Number(invoice.balanceDue) + 0.005) throw new Error(`The invoice has only ${money(Number(invoice.balanceDue))} left to pay.`);

        const [found] = await db()
          .select({ id: rentalEvents.id })
          .from(rentalEvents)
          .where(and(eq(rentalEvents.documentId, order.id), eq(rentalEvents.tenantId, user.tenantId), isNull(rentalEvents.voidedAt)))
          .limit(1);
        if (!found) throw new Error('This order holds no deposit.');
        // Read again under the lock, so two people cannot use the same deposit.
        await lockRentalEvent(user.tenantId, found.id);
        const [event] = await db().select().from(rentalEvents).where(eq(rentalEvents.id, found.id)).limit(1);
        const open = depositOpen(event!);
        if (amount > open + 0.005) throw new Error(`Only ${open} of the deposit is left.`);

        const liability = await accountByCode(user.tenantId, '2400');
        const ar = await accountByCode(user.tenantId, '1300');
        const posted = await postBalanced({
          tenantId: user.tenantId,
          userId: user.id,
          party: order.partyName ?? 'Customer',
          description: `Apply hire deposit ${order.documentNumber} to ${invoice.documentNumber}`,
          amount,
          date,
          paymentAccountId: liability.id,
          debitAccountId: liability.id,
          creditAccountId: ar.id,
          categoryCode: '2400',
          categoryName: liability.name,
          direction: 'money_out',
          invoiceRef: invoice.documentNumber,
          partyId: order.partyId,
          operationKey: childKey(input.operationKey, 'entry'),
        });
        await allocate({
          tenantId: user.tenantId,
          operationKey: childKey(input.operationKey, 'allocation'),
          paymentTransactionId: posted.transactionId,
          invoiceTransactionId: invoice.transactionId,
          amount: amount.toFixed(2),
        });
        await db()
          .update(rentalEvents)
          .set({ depositApplied: (Number(event!.depositApplied) + amount).toFixed(2), updatedAt: new Date() })
          .where(eq(rentalEvents.id, event!.id));
        return { ok: true };
      }),
    );

    revalidateMoney(input.documentId);
    revalidatePath(`/sales/invoices/${input.invoiceId}`);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not use the deposit.') };
  }
}

/** Invoices of the hire customer that still have something to pay: where the deposit can be used. */
export async function openInvoicesForHireOrder(documentId: string): Promise<{ id: string; documentNumber: string; balanceDue: number }[]> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const [order] = await db()
      .select({ partyId: businessDocuments.partyId })
      .from(businessDocuments)
      .where(and(eq(businessDocuments.id, documentId), eq(businessDocuments.tenantId, user.tenantId)))
      .limit(1);
    if (!order?.partyId) return [];
    const rows = await db()
      .select({ id: businessDocuments.id, documentNumber: businessDocuments.documentNumber, balanceDue: businessDocuments.balanceDue })
      .from(businessDocuments)
      .where(
        and(
          eq(businessDocuments.tenantId, user.tenantId),
          eq(businessDocuments.partyId, order.partyId),
          eq(businessDocuments.documentType, 'sales_invoice'),
          isNull(businessDocuments.voidedAt),
          sql`${businessDocuments.balanceDue}::numeric > 0`,
        ),
      )
      .orderBy(businessDocuments.issueDate);
    return rows.map((r) => ({ id: r.id, documentNumber: r.documentNumber, balanceDue: Number(r.balanceDue) }));
  });
}
