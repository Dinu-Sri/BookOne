/** postOperation and reverseOperation (guide Step 7): one database transaction per user action, in READ COMMITTED. */
import { createHash } from 'node:crypto';
import { accounts, and, auditLog, db, desc, eq, inArray, inventoryMovements, isNull, journalEntries, journalLines, parties, sql, transactions } from '@bookone/db';
import { allocate, assertNoAllocationsTo, reverseAllocations, type AllocationInput, type AllocationResult } from './allocations';
import { GuardError, OperationKeyRequiredError, UnbalancedError, ValidationError, toLedgerError } from './errors';
import { requestHash } from './hash';
import { fromCents, toCents, toQuantity } from './money';
import { lineTags, type DepartmentRule } from './tags';

export type OperationKind =
  | 'simple_entry' | 'sales_invoice' | 'customer_invoice' | 'pos_sale' | 'sales_return' | 'purchase_bill' | 'purchase_return'
  | 'cash_purchase' | 'grn' | 'receipt' | 'payment' | 'opening_balance' | 'advance' | 'advance_settlement' | 'rental'
  | 'stock_adjustment' | 'stock_transfer' | 'bank_recon' | 'incorporation' | 'cheque_dishonour' | 'customer_debit_note'
  | 'asset_opening' | 'asset_depreciation' | 'asset_disposal' | 'asset_brand_transfer' | 'loyalty_points' | 'input_vat_true_up'
  | 'general_journal' | 'department_move' | 'settlement' | 'deferred_revenue' | 'fx_revaluation';

export interface PostOperationInput {
  tenantId: string;
  userId: string;
  /** Made when the form opens and kept on a retry; 16 to 80 characters. */
  operationKey: string;
  kind: OperationKind;
  /** The document being posted. It can have one live posting. */
  source?: { kind: string; id: string };
  date: string;
  /** Customer, supplier or staff member: goes on every line of an account that must name one (G10), unless the line has its own. */
  partyId?: string;
  transaction: {
    accountingType: string; direction: string; party: string; description: string; paymentMethod: string; paymentAccountId: string;
    transferSourceAccountId?: string; brandId?: string; locationId?: string; /** For every income and expense line that names none. */ departmentId?: string; bookDomain?: string; notes?: string; receiptRef?: string;
    invoiceRef?: string; categoryCode?: string; categoryName?: string; categoryConfidence?: string; categorySource?: string;
    isAlreadySettled?: boolean;
    /** Headline amount when it is not the sum of the debits, for example a sale whose entry also has cost of sales. */
    amount?: string;
  };
  /** Set where a person enters: the company's department setting can then stop the entry. Entries BookOne makes by itself leave it out. */
  departmentRule?: DepartmentRule;
  memo: string;
  entryNotes?: string;
  lines: Array<{ accountId: string; side: 'debit' | 'credit'; amount: string; partyId?: string; memo?: string; brandId?: string; locationId?: string; departmentId?: string }>;
  stock?: Array<{
    productId: string; movementType: string; quantity: string; unitCost?: string; fromLocationId?: string; toLocationId?: string;
    referenceType: string; referenceId: string; sourceLineId: string;
  }>;
  /** Invoices, bills or credit notes this entry settles. The rest of a receipt can be allocated later. */
  allocations?: AllocationInput[];
  audit: { tableName: string; recordId?: string; newValues?: unknown; action?: string; notes?: string };
}

export type PostResult = { transactionId: string; journalId: string; replayed: boolean };
/** Accounts whose lines must name the party (guard G10). */
export const PARTY_CONTROL_ROLES = ['ar', 'ap', 'customer_advance', 'supplier_advance', 'staff_advance'];

type Stored = { transactionId: string; journalId: string };
type Tx = Parameters<Parameters<ReturnType<typeof db>['transaction']>[0]>[0];

function assertBasics(input: { operationKey: string; date: string }): void {
  assertKey(input.operationKey);
  const at = /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? Date.parse(`${input.date}T00:00:00Z`) : NaN;
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== input.date) throw new ValidationError(`Date "${input.date}" is not valid.`);
}

/**
 * Runs `write` once per operation key, in one database transaction. An identical retry returns the first result; the same
 * key with another request is refused. A failed `write` keeps nothing, not even the key.
 */
async function claimAndRun<T extends object>(
  input: { tenantId: string; operationKey: string }, kind: string, hash: string, write: (tx: Tx) => Promise<T>,
): Promise<{ result: T; replayed: boolean }> {
  try {
    return await db().transaction(async (tx) => {
      const rows = (await tx.execute(
        sql`SELECT coreguard.claim_operation(${input.tenantId}::uuid, ${input.operationKey}, ${hash}, ${kind}) AS result`,
      )) as unknown as Array<{ result: T | string | null }>;
      const seen = rows[0]?.result;
      if (seen) return { result: typeof seen === 'string' ? (JSON.parse(seen) as T) : seen, replayed: true };
      const result = await write(tx);
      const saved = (await tx.execute(
        sql`UPDATE ledger_operations SET result = ${JSON.stringify(result)}::text::jsonb
             WHERE tenant_id = ${input.tenantId}::uuid AND operation_key = ${input.operationKey} RETURNING 1 AS ok`,
      )) as unknown as unknown[];
      if (saved.length !== 1) throw new GuardError('The operation key could not be saved, so nothing was posted.');
      return { result, replayed: false };
    });
  } catch (error) {
    throw toLedgerError(error);
  }
}

const once = async (
  input: { tenantId: string; operationKey: string }, kind: string, hash: string, write: (tx: Tx) => Promise<Stored>,
): Promise<PostResult> => {
  const { result, replayed } = await claimAndRun(input, kind, hash, write);
  return { ...result, replayed };
};

const assertKey = (key: unknown): void => {
  if (typeof key !== 'string' || key.length < 16 || key.length > 80) {
    throw new OperationKeyRequiredError('An operation key of 16 to 80 characters is required.');
  }
};

/** A user action that posts more than one thing, or also writes a document: everything in `write` happens once per key. */
export async function runOperation<T extends object>(
  input: { tenantId: string; operationKey: string; kind: string; request: unknown }, write: () => Promise<T>,
): Promise<{ result: T; replayed: boolean }> {
  assertKey(input.operationKey);
  return claimAndRun(input, input.kind, requestHash(input.request), write);
}

/** Key of one posting inside an action that has its own key. */
export const childKey = (key: string, part: string): string =>
  createHash('sha256').update(`${key}\u0000${part}`).digest('hex');

export async function postOperation(input: PostOperationInput): Promise<PostResult> {
  assertBasics(input);
  const lines = input.lines.map((line) => ({ ...line, cents: toCents(line.amount) }));
  const total = (side: string) => lines.filter((l) => l.side === side).reduce((sum, l) => sum + l.cents, 0n);
  if (lines.some((l) => l.side !== 'debit' && l.side !== 'credit')) throw new ValidationError('Every line needs the side debit or credit.');
  if (lines.some((l) => l.cents <= 0n)) throw new ValidationError('Every line amount must be greater than zero.');
  const debit = total('debit');
  if (debit !== total('credit')) throw new UnbalancedError(`Debits ${fromCents(debit)} and credits ${fromCents(total('credit'))} are not equal.`);
  if (debit === 0n) throw new ValidationError('An entry needs at least one debit and one credit line.');
  const stock = (input.stock ?? []).map((s) => ({ ...s, units: toQuantity(s.quantity), costCents: toCents(s.unitCost ?? '0') }));
  if (stock.some((s) => s.units === 0n)) throw new ValidationError('A stock movement needs a quantity.');

  const amount = input.transaction.amount === undefined ? debit : toCents(input.transaction.amount);
  if (amount < 0n) throw new ValidationError('The amount cannot be negative.');

  const { operationKey: _key, audit: _audit, kind, departmentRule, ...request } = input;
  const hash = requestHash({
    ...request,
    transaction: { ...input.transaction, amount },
    lines: lines.map(({ amount: _amount, ...line }) => line),
    stock: stock.map(({ quantity: _quantity, unitCost: _unitCost, ...movement }) => movement),
  });
  const { tenantId, userId, date, transaction: t } = input;

  return once(input, kind, hash, async (tx) => {
    const { isAlreadySettled, amount: _amount, departmentId: _department, ...fields } = t;
    const [posted] = await tx
      .insert(transactions)
      .values({
        ...fields, tenantId, userId, date, amount: fromCents(amount), currency: 'LKR', isAlreadySettled: isAlreadySettled === false ? '0' : '1',
        sourceKind: input.source?.kind ?? null, sourceId: input.source?.id ?? null,
      })
      .returning({ id: transactions.id });
    const transactionId = posted!.id;
    const [journal] = await tx
      .insert(journalEntries)
      .values({
        tenantId, userId, transactionId, brandId: t.brandId, locationId: t.locationId, bookDomain: t.bookDomain,
        memo: input.memo, entryDate: date, isBalanced: '1', notes: input.entryNotes,
      })
      .returning({ id: journalEntries.id });
    const journalId = journal!.id;
    const used = await tx.select({ id: accounts.id, code: accounts.code, name: accounts.name, type: accounts.type, role: accounts.controlRole, since: accounts.requiresDepartmentSince }).from(accounts)
      .where(and(eq(accounts.tenantId, tenantId), inArray(accounts.id, lines.map((l) => l.accountId))));
    const named = new Set(used.filter((a) => a.role && PARTY_CONTROL_ROLES.includes(a.role)).map((a) => a.id));
    const tags = await lineTags(tx, { tenantId, userId }, t, lines, new Map(used.map((a) => [a.id, { ...a, needsDepartment: a.since !== null }])), departmentRule);
    await tx.insert(journalLines).values(
      lines.map((l, i) => ({
        tenantId, journalEntryId: journalId, accountId: l.accountId, side: l.side, amount: fromCents(l.cents),
        partyId: l.partyId ?? (named.has(l.accountId) ? input.partyId : undefined),
        memo: l.memo, ...tags[i],
      })),
    );
    if (stock.length) {
      await tx.insert(inventoryMovements).values(
        stock.map((s) => ({
          tenantId, userId, transactionId, movementDate: date, movementType: s.movementType, productId: s.productId, quantity: s.quantity,
          unitCost: fromCents(s.costCents), fromLocationId: s.fromLocationId, toLocationId: s.toLocationId,
          referenceType: s.referenceType, referenceId: s.referenceId, sourceLineId: s.sourceLineId, memo: input.memo.slice(0, 500),
        })),
      );
    }
    for (const [index, row] of (input.allocations ?? []).entries()) {
      await allocate({ ...row, tenantId, paymentTransactionId: transactionId, operationKey: index ? childKey(input.operationKey, `allocation ${index}`) : input.operationKey });
    }
    await tx.insert(auditLog).values({
      tenantId, userId, action: input.audit.action ?? 'CREATE', tableName: input.audit.tableName,
      recordId: input.audit.recordId ?? transactionId, newValues: input.audit.newValues ?? null, notes: input.audit.notes,
    });
    return { transactionId, journalId };
  });
}

/** Allocates more of an existing receipt or payment (BR-1). No journal: the money is already on the customer or supplier. */
export async function allocateOperation(
  input: AllocationInput & { tenantId: string; userId: string; operationKey: string; paymentTransactionId: string },
): Promise<AllocationResult & { replayed: boolean }> {
  const { operationKey, ...request } = input;
  const { result, replayed } = await runOperation({ tenantId: input.tenantId, operationKey, kind: 'allocation', request }, async () => {
    const done = await allocate(input);
    await db().insert(auditLog).values({
      tenantId: input.tenantId, userId: input.userId, action: 'ALLOCATE', tableName: 'settlement_allocations', recordId: done.allocationId,
      newValues: { paymentTransactionId: input.paymentTransactionId, amount: input.amount }, notes: 'Allocated more of an existing payment.',
    });
    return done;
  });
  return { ...result, replayed };
}

/** Posts the mirror of an entry and links both. The original is never changed otherwise, and its document can then be posted again. */
export async function reverseOperation(input: {
  tenantId: string; userId: string; operationKey: string; transactionId: string; date: string; reason: string;
}): Promise<PostResult> {
  assertBasics(input);
  if (!input.reason.trim()) throw new ValidationError('A reversal needs a reason.');
  const { tenantId, userId, transactionId: originalId, date, reason } = input;
  const hash = requestHash({ tenantId, userId, originalId, date, reason });

  return once(input, 'reversal', hash, async (tx) => {
    const [original] = await tx
      .select()
      .from(transactions)
      .where(and(eq(transactions.tenantId, tenantId), eq(transactions.id, originalId), isNull(transactions.voidedAt)))
      .for('update');
    if (!original) throw new ValidationError('Original transaction not found.');
    if (original.reversedByTransactionId) throw new ValidationError('This transaction already has a reversing entry.');
    if (original.reversesTransactionId) throw new ValidationError('A reversing entry cannot be reversed again.');
    await assertNoAllocationsTo(tenantId, originalId);
    await reverseAllocations({ tenantId, userId, operationKey: input.operationKey, paymentTransactionId: originalId });
    const [entry] = await tx
      .select()
      .from(journalEntries)
      .where(and(eq(journalEntries.tenantId, tenantId), eq(journalEntries.transactionId, originalId), isNull(journalEntries.voidedAt)))
      .orderBy(desc(journalEntries.createdAt))
      .limit(1);
    if (!entry) throw new ValidationError('Original journal entry not found.');
    const originalLines = await tx
      .select()
      .from(journalLines)
      .where(and(eq(journalLines.tenantId, tenantId), eq(journalLines.journalEntryId, entry.id), isNull(journalLines.voidedAt)));
    if (!originalLines.length) throw new ValidationError('Original journal lines not found.');

    const { id: _id, createdAt: _c, updatedAt: _u, voidedAt: _v, reversedByTransactionId: _r, ...copy } = original;
    const [posted] = await tx
      .insert(transactions)
      .values({
        ...copy, userId, date, reversesTransactionId: originalId, categorySource: 'reversal',
        description: `Reversal: ${original.description}`.slice(0, 1000), notes: `Reverses transaction ${originalId}`,
      })
      .returning({ id: transactions.id });
    const transactionId = posted!.id;
    const [journal] = await tx
      .insert(journalEntries)
      .values({
        tenantId, userId, transactionId, brandId: entry.brandId, locationId: entry.locationId, bookDomain: entry.bookDomain,
        memo: `Reversal of ${entry.memo}`.slice(0, 1000), entryDate: date, isBalanced: '1',
      })
      .returning({ id: journalEntries.id });
    const journalId = journal!.id;
    // The party of a merged duplicate is archived; its lines are reversed on the party it was merged into.
    const partyIds = [...new Set(originalLines.flatMap((l) => l.partyId ?? []))];
    const merged = partyIds.length
      ? await tx.select({ id: parties.id, into: parties.mergedIntoId }).from(parties).where(and(eq(parties.tenantId, tenantId), inArray(parties.id, partyIds)))
      : [];
    const now = new Map(merged.map((p) => [p.id, p.into ?? p.id]));
    await tx.insert(journalLines).values(
      originalLines.map((l) => ({
        tenantId, journalEntryId: journalId, accountId: l.accountId, brandId: l.brandId, locationId: l.locationId, departmentId: l.departmentId, partyId: l.partyId && (now.get(l.partyId) ?? l.partyId),
        side: l.side === 'debit' ? 'credit' : 'debit', amount: l.amount, memo: l.memo ? `Reverse: ${l.memo}`.slice(0, 500) : 'Reversal line',
      })),
    );
    await tx
      .update(transactions)
      .set({ reversedByTransactionId: transactionId, updatedAt: new Date() })
      .where(and(eq(transactions.tenantId, tenantId), eq(transactions.id, originalId)));
    await tx.insert(auditLog).values({
      tenantId, userId, action: 'REVERSE', tableName: 'transactions', recordId: transactionId,
      newValues: { reversesTransactionId: originalId, reversalJournalId: journalId, reversalDate: date }, notes: reason,
    });
    return { transactionId, journalId };
  });
}
