import { sriLankaToday } from '@/lib/sri-lanka-day';
import 'server-only';
import { randomUUID } from 'node:crypto';
import { chequeDishonourPosting, chequeMoveProblem, customerDebitNotePosting, type ChequeStatus } from '@bookone/accounting';
import {
  accounts,
  and,
  asc,
  businessDocuments,
  cheques,
  db,
  desc,
  eq,
  inArray,
  isNull,
  or,
  parties,
  sql,
  transactions,
  withTenantContext,
} from '@bookone/db';
import { childKey, postOperation } from '@bookone/ledger-core';
import { formatDocumentNumber } from '@/lib/document-number';
import { ledgerLines, resolveAccountByCode } from '@/lib/ledger-lines';
import { firstFreeNumber, lockNumberSeries } from '@/lib/numbering-lock';

/**
 * Cheques received from customers (docs/CHEQUE_MANAGEMENT_DESIGN.md, rule HW-03). The register posts nothing; the deposit is a
 * customer receipt; the dishonour and the customer debit note post here. Guard G13 and check CG-A13 watch the register.
 * Callers run inside withTenantContext; the screens add permission checks and the AgentBridge port adds its own.
 */

export const DISHONOUR_REASONS = [
  'Insufficient funds',
  'Account closed',
  'Signature differs',
  'Payment stopped by the customer',
  'Cheque out of date',
  'Words and figures differ',
  'Other',
] as const;

export type ChequeRow = {
  id: string;
  partyId: string;
  partyName: string;
  chequeNumber: string;
  bankName: string;
  branch: string | null;
  chequeDate: string;
  receivedOn: string;
  amount: number;
  status: ChequeStatus;
  /** Pending with the cheque date today or earlier: it can go to the bank. */
  due: boolean;
  forDocumentId: string | null;
  forDocumentNumber: string | null;
  depositedOn: string | null;
  depositAccount: string | null;
  dishonouredOn: string | null;
  dishonourReason: string | null;
  returnedDocumentId: string | null;
  returnedDocumentNumber: string | null;
  returnedBalance: number | null;
  cancelledOn: string | null;
  cancelReason: string | null;
  note: string | null;
  recordedByAgent: string | null;
  version: number;
};

export type ChequeFilter = { status?: ChequeStatus | 'due'; partyId?: string; dueWithinDays?: number; limit?: number };

const today = sriLankaToday;
const plusDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export async function listChequesFor(tenantId: string, filter: ChequeFilter = {}, now = today()): Promise<ChequeRow[]> {
  const conditions = [eq(cheques.tenantId, tenantId)];
  if (filter.status === 'due') conditions.push(eq(cheques.status, 'pending'), sql`${cheques.chequeDate} <= ${now}`);
  else if (filter.status) conditions.push(eq(cheques.status, filter.status));
  if (filter.partyId) conditions.push(eq(cheques.partyId, filter.partyId));
  if (filter.dueWithinDays !== undefined) conditions.push(eq(cheques.status, 'pending'), sql`${cheques.chequeDate} <= ${plusDays(now, filter.dueWithinDays)}`);
  const rows = await db()
    .select({
      c: cheques,
      partyName: parties.name,
      forNumber: sql<string | null>`(SELECT d.document_number FROM business_documents d WHERE d.id = ${cheques.forDocumentId})`,
      accountName: sql<string | null>`(SELECT a.code || ' ' || a.name FROM accounts a WHERE a.id = ${cheques.depositAccountId})`,
      returnedNumber: sql<string | null>`(SELECT d.document_number FROM business_documents d WHERE d.id = ${cheques.returnedDocumentId})`,
      returnedBalance: sql<string | null>`(SELECT d.balance_due FROM business_documents d WHERE d.id = ${cheques.returnedDocumentId})`,
    })
    .from(cheques)
    .leftJoin(parties, eq(parties.id, cheques.partyId))
    .where(and(...conditions))
    .orderBy(asc(cheques.chequeDate), asc(cheques.chequeNumber))
    .limit(Math.min(Math.max(filter.limit ?? 500, 1), 1000));
  return rows.map(({ c, partyName, forNumber, accountName, returnedNumber, returnedBalance }) => ({
    id: c.id,
    partyId: c.partyId,
    partyName: partyName ?? 'Unknown customer',
    chequeNumber: c.chequeNumber,
    bankName: c.bankName,
    branch: c.branch,
    chequeDate: c.chequeDate,
    receivedOn: c.receivedOn,
    amount: Number(c.amount),
    status: c.status as ChequeStatus,
    due: c.status === 'pending' && c.chequeDate <= now,
    forDocumentId: c.forDocumentId,
    forDocumentNumber: forNumber,
    depositedOn: c.depositedOn,
    depositAccount: accountName,
    dishonouredOn: c.dishonouredOn,
    dishonourReason: c.dishonourReason,
    returnedDocumentId: c.returnedDocumentId,
    returnedDocumentNumber: returnedNumber,
    returnedBalance: returnedBalance === null ? null : Number(returnedBalance),
    cancelledOn: c.cancelledOn,
    cancelReason: c.cancelReason,
    note: c.note,
    recordedByAgent: c.recordedByAgent,
    version: c.version,
  }));
}

export async function getChequeFor(tenantId: string, id: string): Promise<ChequeRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const rows = await listChequesFor(tenantId, {});
  return rows.find((r) => r.id === id) ?? null;
}

export type ChequeSummary = {
  pending: { count: number; amount: number };
  /** Pending with the cheque date today or earlier: ready for the bank. */
  due: { count: number; amount: number };
  dueToday: { count: number; amount: number };
  overdue: { count: number; amount: number };
  dueNext7Days: { count: number; amount: number };
  returnedUnpaid: { count: number; amount: number };
};

/** Counts and totals for the register head and for assistants. Overdue: pending more than 7 days after the cheque date. */
export async function chequeSummaryFor(tenantId: string, now = today()): Promise<ChequeSummary> {
  const rows = await listChequesFor(tenantId, {}, now);
  const sum = (list: ChequeRow[], amount: (r: ChequeRow) => number = (r) => r.amount) => ({
    count: list.length,
    amount: Math.round(list.reduce((t, r) => t + amount(r), 0) * 100) / 100,
  });
  const pending = rows.filter((r) => r.status === 'pending');
  return {
    pending: sum(pending),
    due: sum(pending.filter((r) => r.chequeDate <= now)),
    dueToday: sum(pending.filter((r) => r.chequeDate === now)),
    overdue: sum(pending.filter((r) => r.chequeDate < plusDays(now, -7))),
    dueNext7Days: sum(pending.filter((r) => r.chequeDate > now && r.chequeDate <= plusDays(now, 7))),
    returnedUnpaid: sum(
      rows.filter((r) => r.status === 'dishonoured' && (r.returnedBalance ?? 0) > 0.005),
      (r) => r.returnedBalance ?? 0,
    ),
  };
}

async function customer(tenantId: string, partyId: string) {
  const [p] = await db()
    .select({ id: parties.id, name: parties.name, into: parties.mergedIntoId })
    .from(parties)
    .where(and(eq(parties.tenantId, tenantId), eq(parties.id, partyId), isNull(parties.voidedAt)))
    .limit(1);
  if (!p) throw new Error('Choose the customer who gave the cheque.');
  if (p.into) throw new Error('This customer was merged into another one. Choose that customer.');
  return p;
}

export type RecordChequeInput = {
  partyId: string;
  chequeNumber: string;
  bankName: string;
  branch?: string;
  chequeDate: string;
  receivedOn: string;
  amount: number;
  forDocumentId?: string | null;
  note?: string;
};

/** Why a cheque cannot be written in the register, or null. Shared by the screen and AgentBridge. */
export function recordChequeProblem(input: RecordChequeInput): string | null {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!input.partyId) return 'Choose the customer who gave the cheque.';
  if (!/^[0-9A-Za-z-]{1,30}$/.test((input.chequeNumber ?? '').trim())) return 'Enter the cheque number as printed (up to 30 letters and digits).';
  if (!(input.bankName ?? '').trim()) return 'Enter the bank the cheque is drawn on.';
  if (!iso.test(input.chequeDate ?? '')) return 'Enter the date written on the cheque.';
  if (!iso.test(input.receivedOn ?? '')) return 'Enter the day the cheque was handed over.';
  if (!(Number(input.amount) > 0) || Math.round(input.amount * 100) !== Math.round(input.amount * 1000) / 10) return 'Enter the amount with at most two decimals.';
  return null;
}

/** Writes a cheque in the register (no journal). `agentLabel` marks a cheque an assistant wrote. */
export async function recordChequeFor(
  ctx: { tenantId: string; userId: string; agentLabel?: string | null },
  input: RecordChequeInput,
): Promise<{ id: string }> {
  const problem = recordChequeProblem(input);
  if (problem) throw new Error(problem);
  const party = await customer(ctx.tenantId, input.partyId);
  if (input.forDocumentId) {
    const [doc] = await db()
      .select({ partyId: businessDocuments.partyId })
      .from(businessDocuments)
      .where(and(eq(businessDocuments.tenantId, ctx.tenantId), eq(businessDocuments.id, input.forDocumentId), isNull(businessDocuments.voidedAt)))
      .limit(1);
    if (!doc || doc.partyId !== party.id) throw new Error('The invoice this cheque is for belongs to another customer.');
  }
  const same = await db()
    .select({ id: cheques.id })
    .from(cheques)
    .where(
      and(
        eq(cheques.tenantId, ctx.tenantId),
        sql`lower(trim(${cheques.bankName})) = lower(trim(${input.bankName}))`,
        sql`trim(${cheques.chequeNumber}) = trim(${input.chequeNumber})`,
        sql`${cheques.status} <> 'cancelled'`,
      ),
    )
    .limit(1);
  if (same.length) throw new Error(`Cheque ${input.chequeNumber.trim()} of ${input.bankName.trim()} is already in the register.`);
  const id = randomUUID();
  await db()
    .insert(cheques)
    .values({
      id,
      tenantId: ctx.tenantId,
      partyId: party.id,
      chequeNumber: input.chequeNumber.trim(),
      bankName: input.bankName.trim(),
      branch: input.branch?.trim() || null,
      chequeDate: input.chequeDate,
      receivedOn: input.receivedOn,
      amount: (Math.round(input.amount * 100) / 100).toFixed(2),
      forDocumentId: input.forDocumentId || null,
      note: input.note?.trim().slice(0, 500) || null,
      recordedByAgent: ctx.agentLabel ?? null,
      createdBy: ctx.userId,
    });
  return { id };
}

/** Locks the cheque for a status move and checks the version the form was opened with. */
async function lockCheque(tenantId: string, id: string, expectedVersion: number) {
  await db().execute(sql`SELECT id FROM cheques WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE`);
  const [row] = await db().select().from(cheques).where(and(eq(cheques.tenantId, tenantId), eq(cheques.id, id))).limit(1);
  if (!row) throw new Error('This cheque was not found.');
  if (row.version !== expectedVersion) throw new Error('This cheque was changed by someone else. Reload the page and try again.');
  return row;
}

export async function markDepositedFor(
  tenantId: string,
  input: { chequeId: string; expectedVersion: number; date: string; accountId: string; receiptIds: string[] },
): Promise<void> {
  const row = await lockCheque(tenantId, input.chequeId, input.expectedVersion);
  const problem = chequeMoveProblem(row.status as ChequeStatus, 'deposited', { chequeDate: row.chequeDate, on: input.date });
  if (problem) throw new Error(problem);
  await db()
    .update(cheques)
    .set({ status: 'deposited', depositedOn: input.date, depositAccountId: input.accountId, receiptTransactionIds: input.receiptIds, version: row.version + 1 })
    .where(eq(cheques.id, row.id));
}

/** Checks a deposit before the receipt is written: the cheque, the date, and allocations to this customer's open items that add up to it. */
export async function depositProblem(
  tenantId: string,
  input: { chequeId: string; expectedVersion: number; date: string; allocations: { documentId: string; amount: number }[] },
): Promise<string | null> {
  const [row] = await db().select().from(cheques).where(and(eq(cheques.tenantId, tenantId), eq(cheques.id, input.chequeId))).limit(1);
  if (!row) return 'This cheque was not found.';
  if (row.version !== input.expectedVersion) return 'This cheque was changed by someone else. Reload the page and try again.';
  const move = chequeMoveProblem(row.status as ChequeStatus, 'deposited', { chequeDate: row.chequeDate, on: input.date });
  if (move) return move;
  const rows = input.allocations.filter((a) => a.amount > 0);
  if (!rows.length) return 'Choose what this cheque pays.';
  const total = Math.round(rows.reduce((t, a) => t + a.amount, 0) * 100);
  if (total !== Math.round(Number(row.amount) * 100)) {
    return `The amounts chosen add up to ${(total / 100).toFixed(2)}; the cheque is for ${Number(row.amount).toFixed(2)}.`;
  }
  const docs = await db()
    .select({ id: businessDocuments.id, partyId: businessDocuments.partyId, into: parties.mergedIntoId })
    .from(businessDocuments)
    .leftJoin(parties, eq(parties.id, businessDocuments.partyId))
    .where(and(eq(businessDocuments.tenantId, tenantId), inArray(businessDocuments.id, rows.map((a) => a.documentId))));
  if (docs.length !== new Set(rows.map((a) => a.documentId)).size || docs.some((d) => (d.into ?? d.partyId) !== row.partyId)) {
    return 'A cheque pays only the open items of the customer who gave it.';
  }
  return null;
}

async function nextNumber(tenantId: string, documentType: 'returned_cheque' | 'customer_debit_note', date: string): Promise<string> {
  const prefix = documentType === 'returned_cheque' ? 'CHQ-RTN' : 'DN-C';
  await lockNumberSeries(`${tenantId}:${documentType}:all`);
  const [{ total }] = await db()
    .select({ total: sql<number>`count(*)` })
    .from(businessDocuments)
    .where(and(eq(businessDocuments.tenantId, tenantId), eq(businessDocuments.documentType, documentType)));
  return firstFreeNumber(
    Number(total ?? 0) + 1,
    (sequence) => formatDocumentNumber({ prefix, postfix: '', pad: 4, reset: 'never', date, sequence }),
    async (candidate) =>
      Boolean(
        (
          await db()
            .select({ id: businessDocuments.id })
            .from(businessDocuments)
            .where(and(eq(businessDocuments.tenantId, tenantId), eq(businessDocuments.documentType, documentType), eq(businessDocuments.documentNumber, candidate)))
            .limit(1)
        )[0],
      ),
  );
}

/** Posts an open customer item (returned cheque or debit note) and its document. */
async function postCustomerItem(args: {
  tenantId: string;
  userId: string;
  operationKey: string;
  documentType: 'returned_cheque' | 'customer_debit_note';
  partyId: string;
  partyName: string;
  date: string;
  amount: number;
  creditAccountId: string;
  lines: Parameters<typeof ledgerLines>[1];
  memo: string;
  sourceDocumentId?: string | null;
  notes: string;
}): Promise<{ documentId: string; documentNumber: string; transactionId: string }> {
  const documentId = randomUUID();
  const documentNumber = await nextNumber(args.tenantId, args.documentType, args.date);
  const posted = await postOperation({
    tenantId: args.tenantId,
    userId: args.userId,
    operationKey: args.operationKey,
    kind: args.documentType === 'returned_cheque' ? 'cheque_dishonour' : 'customer_debit_note',
    source: { kind: 'business_document', id: documentId },
    date: args.date,
    partyId: args.partyId,
    transaction: {
      accountingType: 'invoice_bill',
      direction: 'money_in',
      party: args.partyName,
      description: `${documentNumber}: ${args.memo}`.slice(0, 1000),
      amount: args.amount.toFixed(2),
      paymentMethod: 'Credit',
      paymentAccountId: args.creditAccountId,
      invoiceRef: documentNumber,
      isAlreadySettled: false,
      notes: args.notes,
    },
    memo: args.memo,
    lines: await ledgerLines(args.tenantId, args.lines),
    audit: { tableName: 'business_documents', notes: args.memo, newValues: { documentType: args.documentType, documentNumber, amount: args.amount } },
  });
  await db().insert(businessDocuments).values({
    id: documentId,
    tenantId: args.tenantId,
    userId: args.userId,
    partyId: args.partyId,
    documentType: args.documentType,
    documentNumber,
    issueDate: args.date,
    dueDate: args.date,
    status: 'open',
    invoiceKind: 'commercial',
    subtotal: args.amount.toFixed(2),
    taxTotal: '0',
    total: args.amount.toFixed(2),
    paidAmount: '0',
    balanceDue: args.amount.toFixed(2),
    sourceDocumentId: args.sourceDocumentId ?? null,
    transactionId: posted.transactionId,
    notes: args.notes,
    postedAt: new Date(),
  });
  return { documentId, documentNumber, transactionId: posted.transactionId };
}

export async function recordCustomerDebitNoteFor(
  ctx: { tenantId: string; userId: string },
  input: { partyId: string; date: string; amount: number; incomeAccountCode: string; reason: string; operationKey: string; sourceDocumentId?: string | null; /** A payment gateway took the payment back: the account is its clearing account. */ clearing?: boolean },
): Promise<{ documentId: string; documentNumber: string }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error('Enter the date of the debit note.');
  const reason = input.reason.trim();
  if (!reason) throw new Error('Say what the charge is for; it is printed on the debit note.');
  const party = await customer(ctx.tenantId, input.partyId);
  const income = await resolveAccountByCode(ctx.tenantId, input.incomeAccountCode);
  if (!income) throw new Error(`Account ${input.incomeAccountCode} was not found.`);
  const built = customerDebitNotePosting({ amount: input.amount, incomeAccountCode: income.code, memo: reason.slice(0, 200), clearing: input.clearing });
  const item = await postCustomerItem({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    operationKey: input.operationKey,
    documentType: 'customer_debit_note',
    partyId: party.id,
    partyName: party.name,
    date: input.date,
    amount: built.amount,
    creditAccountId: income.id,
    lines: built.lines,
    memo: reason.slice(0, 200),
    sourceDocumentId: input.sourceDocumentId,
    notes: reason.slice(0, 500),
  });
  return { documentId: item.documentId, documentNumber: item.documentNumber };
}

/**
 * The bank returned a deposited cheque: Dr customer / Cr the deposit bank, a returned-cheque item for the customer, and optionally
 * the bank's fee (Dr 6600 / Cr bank) and its recharge to the customer as a debit note.
 */
export async function dishonourChequeFor(
  ctx: { tenantId: string; userId: string },
  input: {
    chequeId: string;
    expectedVersion: number;
    date: string;
    reason: string;
    bankFee?: number;
    rechargeFee?: { incomeAccountCode: string } | null;
    operationKey: string;
  },
): Promise<{ returnedDocumentId: string; returnedDocumentNumber: string; debitNoteNumber?: string }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error('Enter the date the bank returned the cheque.');
  const reason = input.reason.trim();
  if (!reason) throw new Error('Choose why the bank returned the cheque.');
  const row = await lockCheque(ctx.tenantId, input.chequeId, input.expectedVersion);
  const move = chequeMoveProblem(row.status as ChequeStatus, 'dishonoured');
  if (move) throw new Error(move);
  if (row.depositedOn && input.date < row.depositedOn) throw new Error(`The cheque was deposited on ${row.depositedOn}; it is returned on that day or later.`);
  const bank = row.depositAccountId
    ? (await db().select({ id: accounts.id, code: accounts.code }).from(accounts).where(eq(accounts.id, row.depositAccountId)).limit(1))[0]
    : undefined;
  if (!bank) throw new Error('The bank account of the deposit was not found.');
  const party = await customer(ctx.tenantId, row.partyId);
  const fee = input.bankFee && input.bankFee > 0 ? input.bankFee : undefined;
  const built = chequeDishonourPosting({ amount: Number(row.amount), bankAccountCode: bank.code, chequeNumber: row.chequeNumber, bankFee: fee });
  const returned = await postCustomerItem({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    operationKey: childKey(input.operationKey, 'returned'),
    documentType: 'returned_cheque',
    partyId: party.id,
    partyName: party.name,
    date: input.date,
    amount: built.amount,
    creditAccountId: bank.id,
    lines: built.lines,
    memo: `Cheque ${row.chequeNumber} dishonoured`,
    sourceDocumentId: row.forDocumentId,
    notes: `Cheque ${row.chequeNumber} of ${row.bankName} returned by the bank: ${reason}`.slice(0, 500),
  });
  if (built.feeLines.length) {
    await postOperation({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      operationKey: childKey(input.operationKey, 'fee'),
      kind: 'simple_entry',
      date: input.date,
      transaction: {
        accountingType: 'Expense',
        direction: 'money_out',
        party: row.bankName,
        description: `Bank charge for returned cheque ${row.chequeNumber}`,
        amount: built.feeLines[0]!.amount.toFixed(2),
        paymentMethod: 'Bank',
        paymentAccountId: bank.id,
        categoryCode: built.feeLines[0]!.accountCode,
      },
      memo: `Bank charge for returned cheque ${row.chequeNumber}`,
      lines: await ledgerLines(ctx.tenantId, built.feeLines),
      audit: { tableName: 'transactions', notes: `Bank charge for returned cheque ${row.chequeNumber}` },
    });
  }
  let debitNoteNumber: string | undefined;
  if (fee && input.rechargeFee) {
    const note = await recordCustomerDebitNoteFor(ctx, {
      partyId: party.id,
      date: input.date,
      amount: fee,
      incomeAccountCode: input.rechargeFee.incomeAccountCode,
      reason: `Recharge of the bank fee for returned cheque ${row.chequeNumber}`,
      operationKey: childKey(input.operationKey, 'recharge'),
      sourceDocumentId: returned.documentId,
    });
    debitNoteNumber = note.documentNumber;
  }
  await db()
    .update(cheques)
    .set({
      status: 'dishonoured',
      dishonouredOn: input.date,
      dishonourReason: reason.slice(0, 200),
      dishonourTransactionId: returned.transactionId,
      returnedDocumentId: returned.documentId,
      version: row.version + 1,
    })
    .where(eq(cheques.id, row.id));
  return { returnedDocumentId: returned.documentId, returnedDocumentNumber: returned.documentNumber, debitNoteNumber };
}

export async function cancelChequeFor(tenantId: string, input: { chequeId: string; expectedVersion: number; date: string; reason: string }): Promise<void> {
  const reason = input.reason.trim();
  if (!reason) throw new Error('Say why the cheque is cancelled, for example "Given back to the customer".');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error('Enter the date.');
  const row = await lockCheque(tenantId, input.chequeId, input.expectedVersion);
  const move = chequeMoveProblem(row.status as ChequeStatus, 'cancelled');
  if (move) throw new Error(move);
  await db()
    .update(cheques)
    .set({ status: 'cancelled', cancelledOn: input.date, cancelReason: reason.slice(0, 200), version: row.version + 1 })
    .where(eq(cheques.id, row.id));
}

export type CustomerItem = {
  id: string;
  documentType: 'returned_cheque' | 'customer_debit_note';
  documentNumber: string;
  partyId: string;
  partyName: string;
  issueDate: string;
  total: number;
  balanceDue: number;
  notes: string | null;
  account: string | null;
  chequeId: string | null;
  sourceDocumentId: string | null;
  sourceDocumentNumber: string | null;
};

export async function listCustomerItemsFor(tenantId: string, id?: string): Promise<CustomerItem[]> {
  const rows = await db()
    .select({
      d: businessDocuments,
      partyName: parties.name,
      account: sql<string | null>`(SELECT a.code || ' ' || a.name FROM journal_entries je JOIN journal_lines jl ON jl.journal_entry_id = je.id
        JOIN accounts a ON a.id = jl.account_id WHERE je.transaction_id = ${businessDocuments.transactionId} AND jl.side = 'credit' LIMIT 1)`,
      chequeId: sql<string | null>`(SELECT q.id FROM cheques q WHERE q.returned_document_id = ${businessDocuments.id} LIMIT 1)`,
      sourceNumber: sql<string | null>`(SELECT s.document_number FROM business_documents s WHERE s.id = ${businessDocuments.sourceDocumentId})`,
    })
    .from(businessDocuments)
    .leftJoin(parties, eq(parties.id, businessDocuments.partyId))
    .where(
      and(
        eq(businessDocuments.tenantId, tenantId),
        inArray(businessDocuments.documentType, ['returned_cheque', 'customer_debit_note']),
        isNull(businessDocuments.voidedAt),
        id ? eq(businessDocuments.id, id) : undefined,
      ),
    )
    .orderBy(desc(businessDocuments.issueDate), desc(businessDocuments.documentNumber))
    .limit(500);
  return rows.map(({ d, partyName, account, chequeId, sourceNumber }) => ({
    id: d.id,
    documentType: d.documentType as CustomerItem['documentType'],
    documentNumber: d.documentNumber,
    partyId: d.partyId,
    partyName: partyName ?? 'Unknown customer',
    issueDate: d.issueDate,
    total: Number(d.total),
    balanceDue: Number(d.balanceDue),
    notes: d.notes,
    account,
    chequeId,
    sourceDocumentId: d.sourceDocumentId,
    sourceDocumentNumber: sourceNumber,
  }));
}

/** Customers, the bank accounts a cheque can go to, income accounts for a charge, and open items per customer. */
export async function chequeFormDataFor(tenantId: string) {
  const [customers, accountRows, open] = await Promise.all([
    db()
      .select({ id: parties.id, name: parties.name })
      .from(parties)
      .where(and(eq(parties.tenantId, tenantId), isNull(parties.voidedAt), isNull(parties.mergedIntoId), or(eq(parties.isCustomer, '1'), eq(parties.kind, 'customer'))))
      .orderBy(asc(parties.name)),
    db()
      .select({ code: accounts.code, name: accounts.name, type: accounts.type, isActive: accounts.isActive, isGroup: accounts.isGroup })
      .from(accounts)
      .where(and(eq(accounts.tenantId, tenantId), isNull(accounts.voidedAt)))
      .orderBy(asc(accounts.code)),
    db()
      .select({
        id: businessDocuments.id,
        documentNumber: businessDocuments.documentNumber,
        documentType: businessDocuments.documentType,
        partyId: sql<string>`COALESCE(${parties.mergedIntoId}, ${parties.id})`,
        issueDate: businessDocuments.issueDate,
        balanceDue: businessDocuments.balanceDue,
      })
      .from(businessDocuments)
      .leftJoin(parties, eq(parties.id, businessDocuments.partyId))
      .where(
        and(
          eq(businessDocuments.tenantId, tenantId),
          inArray(businessDocuments.documentType, ['sales_invoice', 'customer_invoice', 'returned_cheque', 'customer_debit_note']),
          isNull(businessDocuments.voidedAt),
          sql`${businessDocuments.postedAt} IS NOT NULL`,
          sql`CAST(${businessDocuments.balanceDue} AS numeric) > 0.005`,
        ),
      )
      .orderBy(asc(businessDocuments.issueDate)),
  ]);
  const usable = accountRows.filter((a) => a.isActive === '1' && a.isGroup !== '1');
  return {
    customers,
    bankAccounts: usable.filter((a) => a.type === 'asset' && /^11\d\d/.test(a.code)).map(({ code, name }) => ({ code, name })),
    incomeAccounts: usable.filter((a) => a.type === 'revenue' && /^4\d{3}/.test(a.code)).map(({ code, name }) => ({ code, name })),
    openItems: open.map((o) => ({ ...o, balanceDue: Number(o.balanceDue) })),
  };
}

/** The receipts a deposit wrote, for the cheque page. */
export async function receiptNumbersFor(tenantId: string, transactionIds: string[]): Promise<{ id: string; date: string; amount: number }[]> {
  if (!transactionIds.length) return [];
  const rows = await db()
    .select({ id: transactions.id, date: transactions.date, amount: transactions.amount })
    .from(transactions)
    .where(and(eq(transactions.tenantId, tenantId), inArray(transactions.id, transactionIds)));
  return rows.map((r) => ({ id: r.id, date: r.date, amount: Number(r.amount) }));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What an assistant sees of a cheque: no internal version, no account ids. */
function forAssistant(r: ChequeRow) {
  return {
    chequeId: r.id,
    customer: r.partyName,
    customerPartyId: r.partyId,
    chequeNumber: r.chequeNumber,
    bankName: r.bankName,
    chequeDate: r.chequeDate,
    receivedOn: r.receivedOn,
    amountMinor: Math.round(r.amount * 100),
    status: r.status,
    due: r.due,
    forInvoice: r.forDocumentNumber,
    depositedOn: r.depositedOn,
    dishonouredOn: r.dishonouredOn,
    dishonourReason: r.dishonourReason,
    returnedItem: r.returnedDocumentNumber,
    recordedByAssistant: r.recordedByAgent,
  };
}

/**
 * AgentBridge port (docs/CHEQUE_MANAGEMENT_DESIGN.md): read the register and write a received cheque as pending. It never
 * deposits, returns, cancels or posts; those stay with a person on /sales/cheques.
 */
export function webChequePort() {
  return {
    async list(tenantId: string, filter: { status?: string; dueWithinDays?: number }) {
      const rows = await withTenantContext(tenantId, () =>
        listChequesFor(tenantId, { status: filter.status as ChequeFilter['status'], dueWithinDays: filter.dueWithinDays, limit: 200 }),
      );
      return { ok: true, items: rows.map(forAssistant), note: 'A person deposits, returns or cancels cheques in BookOne (Sales > Cheques).' };
    },
    async summary(tenantId: string) {
      const s = await withTenantContext(tenantId, () => chequeSummaryFor(tenantId));
      return { ok: true, ...s };
    },
    async recordReceived(input: {
      tenantId: string;
      userId: string;
      agentLabel: string;
      partyId: string;
      chequeNumber: string;
      bankName: string;
      branch?: string;
      chequeDate: string;
      receivedOn: string;
      amount: number;
      forDocumentId?: string;
      note?: string;
    }) {
      if (!UUID.test(input.partyId)) return { ok: false, code: 'VALIDATION', error: 'customerPartyId is not a BookOne customer id.' };
      if (input.forDocumentId && !UUID.test(input.forDocumentId)) return { ok: false, code: 'VALIDATION', error: 'forDocumentId is not a BookOne invoice id.' };
      try {
        const { id } = await withTenantContext(input.tenantId, () =>
          recordChequeFor(
            { tenantId: input.tenantId, userId: input.userId, agentLabel: input.agentLabel },
            {
              partyId: input.partyId,
              chequeNumber: input.chequeNumber,
              bankName: input.bankName,
              branch: input.branch,
              chequeDate: input.chequeDate,
              receivedOn: input.receivedOn,
              amount: input.amount,
              forDocumentId: input.forDocumentId ?? null,
              note: input.note,
            },
          ),
        );
        return { ok: true, chequeId: id, status: 'pending', note: 'Written in the register as pending. A person deposits it in BookOne on or after the cheque date.' };
      } catch (e) {
        return { ok: false, code: 'VALIDATION', error: e instanceof Error ? e.message : 'The cheque could not be written.' };
      }
    },
  };
}
