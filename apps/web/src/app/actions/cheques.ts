'use server';

import { revalidatePath } from 'next/cache';
import { requireTenantContext } from '@bookone/auth';
import { withTenantContext } from '@bookone/db';
import { childKey } from '@bookone/ledger-core';
import { receiveCustomerPayments } from '@/app/actions/documents';
import { assertPermission } from '@/lib/access';
import { resolveAccountByCode } from '@/lib/ledger-lines';
import {
  cancelChequeFor,
  chequeFormDataFor,
  chequeSummaryFor,
  depositProblem,
  dishonourChequeFor,
  getChequeFor,
  listChequesFor,
  listCustomerItemsFor,
  markDepositedFor,
  receiptNumbersFor,
  recordChequeFor,
  recordCustomerDebitNoteFor,
  type ChequeFilter,
} from '@/lib/cheques';
import { userMessageForError } from '@/lib/coreguard-errors';
import { assertModuleWrite } from '@/lib/module-access';
import { oncePerForm } from '@/lib/operation';

/** Sales → Cheques (docs/CHEQUE_MANAGEMENT_DESIGN.md). Cheques use the Receive Payments permission. */

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

async function reader() {
  await assertPermission('sales.payments.read', 'read');
  return requireTenantContext();
}

async function writer() {
  await assertModuleWrite('sales');
  await assertPermission('sales.payments.write', 'write');
  return requireTenantContext();
}

function refresh(chequeId?: string) {
  revalidatePath('/sales/cheques');
  if (chequeId) revalidatePath(`/sales/cheques/${chequeId}`);
  revalidatePath('/sales/debit-notes');
  revalidatePath('/sales/payments');
  revalidatePath('/sales/aging');
  revalidatePath('/journal');
}

export async function listCheques(filter: ChequeFilter = {}) {
  const user = await reader();
  return withTenantContext(user.tenantId, () => listChequesFor(user.tenantId, filter));
}

export async function getChequeSummary() {
  const user = await reader();
  return withTenantContext(user.tenantId, () => chequeSummaryFor(user.tenantId));
}

export async function getChequeDetail(id: string) {
  const user = await reader();
  return withTenantContext(user.tenantId, async () => {
    const cheque = await getChequeFor(user.tenantId, id);
    if (!cheque) return null;
    const { cheques, db, eq } = await import('@bookone/db');
    const [raw] = await db().select({ ids: cheques.receiptTransactionIds }).from(cheques).where(eq(cheques.id, id)).limit(1);
    return { cheque, receipts: await receiptNumbersFor(user.tenantId, raw?.ids ?? []) };
  });
}

export async function getChequeFormData() {
  const user = await reader();
  return withTenantContext(user.tenantId, () => chequeFormDataFor(user.tenantId));
}

export async function recordCheque(input: {
  partyId: string;
  chequeNumber: string;
  bankName: string;
  branch?: string;
  chequeDate: string;
  receivedOn: string;
  amount: number;
  forDocumentId?: string | null;
  note?: string;
  operationKey: string;
}): Promise<Result<{ id: string }>> {
  try {
    const user = await writer();
    const { operationKey, ...rest } = input;
    const r = await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey, kind: 'cheque_record', request: rest }, async () => {
        const made = await recordChequeFor({ tenantId: user.tenantId, userId: user.id }, rest);
        return { ok: true as const, id: made.id };
      }),
    );
    refresh();
    return r;
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not record the cheque.') };
  }
}

/** The cheque date has come: bank it. The receipt pays the open items chosen (they must add up to the cheque). */
export async function depositCheque(input: {
  chequeId: string;
  expectedVersion: number;
  date: string;
  accountCode: string;
  allocations: { documentId: string; amount: number }[];
  operationKey: string;
}): Promise<Result> {
  try {
    const user = await writer();
    const { operationKey, ...request } = input;
    const r = await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey, kind: 'cheque_deposit', request }, async () => {
        const problem = await depositProblem(user.tenantId, input);
        if (problem) return { ok: false as const, error: problem };
        const account = await resolveAccountByCode(user.tenantId, input.accountCode);
        if (!account || !/^11\d\d$/.test(account.code)) return { ok: false as const, error: 'Choose the bank account the cheque goes to.' };
        const receipt = await receiveCustomerPayments({
          paymentDate: input.date,
          paymentAccountCode: account.code,
          allocations: input.allocations.filter((a) => a.amount > 0),
          idempotencyKey: childKey(operationKey, 'receipt'),
        });
        if (!receipt.ok) throw new Error(receipt.error ?? 'The receipt could not be recorded.');
        await markDepositedFor(user.tenantId, {
          chequeId: input.chequeId,
          expectedVersion: input.expectedVersion,
          date: input.date,
          accountId: account.id,
          receiptIds: receipt.paymentIds ?? [],
        });
        return { ok: true as const };
      }),
    );
    refresh(input.chequeId);
    return r;
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not deposit the cheque.') };
  }
}

export async function dishonourCheque(input: {
  chequeId: string;
  expectedVersion: number;
  date: string;
  reason: string;
  bankFee?: number;
  rechargeFee?: { incomeAccountCode: string } | null;
  operationKey: string;
}): Promise<Result<{ returnedDocumentNumber: string; debitNoteNumber?: string }>> {
  try {
    const user = await writer();
    const { operationKey, ...request } = input;
    const r = await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey, kind: 'cheque_dishonour', request }, async () => {
        const done = await dishonourChequeFor({ tenantId: user.tenantId, userId: user.id }, input);
        return { ok: true as const, returnedDocumentNumber: done.returnedDocumentNumber, debitNoteNumber: done.debitNoteNumber };
      }),
    );
    refresh(input.chequeId);
    return r;
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not mark the cheque as returned.') };
  }
}

export async function cancelCheque(input: { chequeId: string; expectedVersion: number; date: string; reason: string }): Promise<Result> {
  try {
    const user = await writer();
    await withTenantContext(user.tenantId, () => cancelChequeFor(user.tenantId, input));
    refresh(input.chequeId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not cancel the cheque.') };
  }
}

export async function recordCustomerDebitNote(input: {
  partyId: string;
  date: string;
  amount: number;
  incomeAccountCode: string;
  reason: string;
  operationKey: string;
}): Promise<Result<{ documentId: string; documentNumber: string }>> {
  try {
    const user = await writer();
    const { operationKey, ...request } = input;
    const r = await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey, kind: 'customer_debit_note', request }, async () => {
        const made = await recordCustomerDebitNoteFor({ tenantId: user.tenantId, userId: user.id }, { ...input, operationKey: childKey(operationKey, 'entry') });
        return { ok: true as const, ...made };
      }),
    );
    refresh();
    return r;
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not record the debit note.') };
  }
}

export async function listCustomerItems() {
  const user = await reader();
  return withTenantContext(user.tenantId, () => listCustomerItemsFor(user.tenantId));
}

export async function getCustomerItem(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const user = await reader();
  return withTenantContext(user.tenantId, async () => (await listCustomerItemsFor(user.tenantId, id))[0] ?? null);
}

