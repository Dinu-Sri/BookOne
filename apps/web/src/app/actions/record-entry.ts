'use server';

import { sriLankaToday } from '@/lib/sri-lanka-day';
import { userMessageForError } from '@/lib/coreguard-errors';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { categoryWithAccountName, centsToString, generateJournal, inferTransaction, toCents } from '@bookone/accounting';
import { postOperation, reverseOperation } from '@bookone/ledger-core';
import { requireTenantContext } from '@bookone/auth';
import {
  db,
  transactions,
  accounts,
  businessDocuments,
  parties,
  withTenantContext,
  eq,
  and,
  isNull,
  sql,
} from '@bookone/db';
import { entrySchema, type EntryInput } from '@/lib/entry-schema';
import { resolveDimensions } from '@/lib/dimensions';
import { assertDimensionScope, currentDimensionScope } from '@/lib/dimension-scope';
import { partyForEntry } from '@/lib/entry-party';
import { parseEntityKind, resolveBookDomain } from '@/lib/entity-kind';
import { tenantAccountName } from '@/lib/tenant-account-name';

export interface RecordEntryResult {
  success: boolean;
  transactionId?: string;
  journalId?: string;
  error?: string;
  /** Soft notice when force-posted after duplicate warning */
  warning?: string;
}

export interface ReversalResult {
  success: boolean;
  reversalTransactionId?: string;
  reversalJournalId?: string;
  error?: string;
}

const exact = (amount: number) => centsToString(toCents(amount));

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let i = 0; i < 5 && current && typeof current === 'object'; i += 1) {
    if ((current as { code?: unknown }).code === '23505') return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

async function resolveAccountId(code: string, tenantId: string): Promise<string> {
  const [account] = await withTenantContext(tenantId, () =>
    db()
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.code, code), eq(accounts.tenantId, tenantId), isNull(accounts.voidedAt)))
      .limit(1),
  );

  if (!account) {
    throw new Error(`Account code ${code} not found in chart of accounts.`);
  }

  return account.id;
}

/** BR-3: in a VAT-registered company, money from a customer who owes nothing is an advance, not a payment. */
async function refuseMoneyBeforeInvoice(tenantId: string, partyId: string | undefined, name: string): Promise<void> {
  const [row] = (await db().execute(sql`
    SELECT COALESCE((SELECT vat_registered = '1' FROM sales_settings WHERE tenant_id = ${tenantId}::uuid), false) AS vat,
           COALESCE((SELECT SUM(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END)
                       FROM journal_lines l JOIN accounts a ON a.id = l.account_id JOIN parties p ON p.id = l.party_id
                      WHERE l.tenant_id = ${tenantId}::uuid AND a.control_role = 'ar' AND COALESCE(p.merged_into_id, p.id) = ${partyId ?? null}::uuid), 0) > 0 AS owes`)) as unknown as {
    vat: boolean;
    owes: boolean;
  }[];
  if (row!.vat && !row!.owes) {
    throw new Error(`${name} has no unpaid invoice. Your company is VAT registered, so record this money under Advances as a customer advance.`);
  }
}

export async function recordEntry(input: EntryInput): Promise<RecordEntryResult> {
  try {
    const parsed = entrySchema.parse(input);
    const user = await requireTenantContext();
    const { assertPermission } = await import('@/lib/access');
    await assertPermission('accounting.simple_entry.write', 'write');
    // Personal / lite: skip brand-location hard requirements
    const { tenants } = await import('@bookone/db');
    const tenantRow = await withTenantContext(user.tenantId, async () => {
      const [row] = await db()
        .select({ entityKind: tenants.entityKind })
        .from(tenants)
        .where(eq(tenants.id, user.tenantId))
        .limit(1);
      return row;
    });
    const entityKind = parseEntityKind(tenantRow?.entityKind);
    const bookDomain = resolveBookDomain(entityKind, parsed.bookDomain ?? null);
    const scope = await currentDimensionScope();
    const dimensions =
      entityKind === 'personal' || entityKind === 'pending'
        ? { brandId: null as string | null, locationId: null as string | null }
        : await resolveDimensions(user.tenantId, parsed.brandId, parsed.locationId, {
            auto: true,
            allowedLocationIds: scope.locationIds,
            allowedBrandIds: scope.brandIds,
          }).catch(() => ({ brandId: null as string | null, locationId: null as string | null }));
    if (entityKind !== 'personal' && entityKind !== 'pending') {
      await assertDimensionScope(dimensions);
    }

    // CoreGuard Step 2: a locked month is refused by guard G05 in the database.

    // P0: soft block possible double-post vs commercial documents (same day, party, amount)
    if (!parsed.forceDuplicate && parsed.direction !== 'move_money') {
      const dup = await withTenantContext(user.tenantId, async () => {
        const amt = parsed.amount.toFixed(2);
        const partyQ = parsed.party.trim().toLowerCase();
        const docs = await db()
          .select({
            documentNumber: businessDocuments.documentNumber,
            documentType: businessDocuments.documentType,
            total: businessDocuments.total,
            partyName: parties.name,
          })
          .from(businessDocuments)
          .leftJoin(parties, eq(parties.id, businessDocuments.partyId))
          .where(
            and(
              eq(businessDocuments.tenantId, user.tenantId),
              eq(businessDocuments.issueDate, parsed.date),
              isNull(businessDocuments.voidedAt),
              sql`abs(CAST(${businessDocuments.total} AS numeric) - ${amt}::numeric) < 0.02`,
              sql`lower(coalesce(${parties.name}, '')) = ${partyQ}`,
            ),
          )
          .limit(3);
        return docs;
      });
      if (dup.length > 0) {
        const d = dup[0]!;
        return {
          success: false,
          error: `Possible double-post: commercial ${d.documentType} ${d.documentNumber} already exists for “${d.partyName}” on ${parsed.date} (~LKR ${d.total}). Prefer Sales/Purchase modules for invoices & bills. To force this Simple Entry, set forceDuplicate and submit again.`,
        };
      }
    }

    const engineEntry = {
      tenantId: user.tenantId,
      userId: user.id,
      ...parsed,
      entityKind,
    } as Parameters<typeof inferTransaction>[0];

    const inferred = inferTransaction(engineEntry);
    const transaction = inferred.transaction;
    let journal = inferred.journal;
    // Store the tenant's own account name (what the ledger shows), not the pack
    // name: on the transaction, the audit row and the category journal line memo.
    if (transaction.category) {
      const named = categoryWithAccountName(
        transaction.category,
        await tenantAccountName(user.tenantId, transaction.category.accountCode),
      );
      if (named !== transaction.category) {
        transaction.category = named;
        journal = generateJournal(transaction);
      }
    }

    // Resolve account codes to DB IDs for journal line inserts (scoped to this tenant)
    const accountIdMap = new Map<string, string>();
    for (const line of journal.lines) {
      if (!accountIdMap.has(line.account.code)) {
        accountIdMap.set(
          line.account.code,
          await resolveAccountId(line.account.code, user.tenantId),
        );
      }
    }
    const paymentAccountId = await resolveAccountId(
      transaction.paymentAccount.code,
      user.tenantId,
    );
    let transferSourceAccountId: string | undefined;
    if (transaction.transferSourceAccount) {
      transferSourceAccountId = await resolveAccountId(
        transaction.transferSourceAccount.code,
        user.tenantId,
      );
    }

    const { operationKey, ...entryInput } = parsed;
    const brandId = dimensions.brandId ?? undefined;
    const locationId = dimensions.locationId ?? undefined;
    const result = await withTenantContext(user.tenantId, () =>
      db().transaction(async () => {
        const partyId = await partyForEntry(user.tenantId, transaction.party, [...accountIdMap.values()]);
        if (parsed.direction === 'money_in' && parsed.moneyInType === 'customer_payment') await refuseMoneyBeforeInvoice(user.tenantId, partyId, transaction.party);
        return postOperation({
        tenantId: user.tenantId,
        userId: user.id,
        operationKey,
        kind: 'simple_entry',
        date: transaction.date,
        partyId,
        transaction: {
          accountingType: transaction.accountingType,
          direction: transaction.direction,
          party: transaction.party,
          description: transaction.description,
          amount: exact(transaction.amount),
          paymentMethod: transaction.paymentMethod,
          paymentAccountId,
          transferSourceAccountId,
          brandId,
          locationId,
          departmentId: parsed.departmentId,
          bookDomain: bookDomain ?? undefined,
          receiptRef: transaction.receiptRef ?? undefined,
          categoryCode: transaction.category?.accountCode,
          categoryName: transaction.category?.categoryName,
          categoryConfidence: transaction.category?.confidence?.toString(),
          categorySource: transaction.category?.source,
          invoiceRef: transaction.invoiceRef ?? undefined,
          isAlreadySettled: transaction.isAlreadySettled,
          notes: transaction.notes.length > 0 ? transaction.notes.join('\n') : undefined,
        },
        departmentRule: parsed.departmentRule,
        memo: journal.memo,
        lines: journal.lines.map((line) => ({
          accountId: accountIdMap.get(line.account.code)!,
          side: line.side,
          amount: exact(line.amount),
          memo: line.memo ?? undefined,
          brandId,
          locationId,
        })),
        audit: {
          tableName: 'transactions',
          newValues: {
            accountingType: transaction.accountingType,
            direction: transaction.direction,
            party: transaction.party,
            amount: transaction.amount,
            description: transaction.description,
            category: transaction.category?.categoryName ?? null,
            entryInput,
            journalMemo: journal.memo,
            journalLineCount: journal.lines.length,
          },
          notes: `Engine inference: confidence=${transaction.category?.confidence ?? 'N/A'}, source=${transaction.category?.source ?? 'N/A'}`,
        },
        });
      }),
    );

    revalidatePath('/');
    revalidatePath('/cashbook');
    revalidatePath('/cashbook/summary');
    return { success: true, transactionId: result.transactionId, journalId: result.journalId };
  } catch (error) {
    if (error instanceof z.ZodError) {
      return {
        success: false,
        error: `Validation error: ${error.issues.map((e) => e.message).join(', ')}`,
      };
    }
    const message = userMessageForError(error, 'Unknown error recording entry');
    console.error('Record entry failed:', message, error);
    return { success: false, error: message };
  }
}

export async function createReversingEntry(formData: FormData): Promise<ReversalResult> {
  try {
    const transactionId = String(formData.get('transactionId') ?? '');
    if (!transactionId) return { success: false, error: 'Missing transaction id.' };

    const user = await requireTenantContext();
    const { assertPermission } = await import('@/lib/access');
    await assertPermission('accounting.simple_entry.write', 'write');
    const reversalDate = sriLankaToday();

    // CoreGuard Step 2: a locked month is refused by guard G05 in the database.

    const result = await withTenantContext(user.tenantId, async () => {
      const [original] = await db()
        .select({ brandId: transactions.brandId, locationId: transactions.locationId, sourceKind: transactions.sourceKind })
        .from(transactions)
        .where(and(eq(transactions.tenantId, user.tenantId), eq(transactions.id, transactionId), isNull(transactions.voidedAt)))
        .limit(1);
      if (!original) throw new Error('Original transaction not found.');
      // Journal entries have their own permission and reversal date.
      if (original.sourceKind === 'general_journal' || original.sourceKind === 'department_move') throw new Error('This is a journal entry. Reverse it in Accounting → Journal.');
      await assertDimensionScope(original);
      const { withholdingReversalProblem } = await import('@/lib/withholding-db');
      const { assetReversalProblem } = await import('@/lib/assets-db');
      const { loyaltyReversalProblem } = await import('@/lib/loyalty-db');
      const { inputVatReversalProblem, markInputVatReversed } = await import('@/lib/input-vat-db');
      const { settlementReversalProblem } = await import('@/lib/settlements');
      const { deferredReversalProblem, markDeferredReversed } = await import('@/lib/deferred-revenue');
      const { foreignReversalProblem } = await import('@/lib/foreign-currency');
      const problem =
        (await foreignReversalProblem(user.tenantId, transactionId)) ??
        (await deferredReversalProblem(user.tenantId, transactionId)) ??
        (await settlementReversalProblem(user.tenantId, transactionId)) ??
        (await withholdingReversalProblem(user.tenantId, transactionId)) ??
        (await assetReversalProblem(user.tenantId, transactionId)) ??
        (await loyaltyReversalProblem(user.tenantId, transactionId)) ??
        (await inputVatReversalProblem(user.tenantId, transactionId));
      if (problem) throw new Error(problem);
      const reversal = await reverseOperation({
        tenantId: user.tenantId,
        userId: user.id,
        operationKey: String(formData.get('idempotencyKey') ?? ''),
        transactionId,
        date: reversalDate,
        reason: 'Created reversing entry without editing the original transaction.',
      });
      // An apportioned purchase or a year-end VAT adjustment records its undo in the same transaction (guard G20, CG-T04).
      await markInputVatReversed(user.tenantId, transactionId, reversal.transactionId);
      await markDeferredReversed(user.tenantId, transactionId, reversal.transactionId);
      return reversal;
    });

    revalidatePath('/transactions');
    revalidatePath('/journal');
    revalidatePath('/reports');
    revalidatePath('/accounts');
    return { success: true, reversalTransactionId: result.transactionId, reversalJournalId: result.journalId };
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { success: false, error: 'This transaction already has a reversing entry.' };
    }
    const message = userMessageForError(error, 'Unknown error creating reversing entry');
    console.error('createReversingEntry failed:', message, error);
    return { success: false, error: message };
  }
}

export async function reverseTransactionFromForm(formData: FormData): Promise<void> {
  const result = await createReversingEntry(formData);
  if (result.success) return;
  const denied = result.error === 'You do not have permission to do that.';
  if (denied) redirect('/transactions?flash=denied_write');
  redirect(`/transactions?err=${encodeURIComponent(result.error ?? 'Could not reverse that entry.')}`);
}

/** Programmatic reverse for cashbook edit (reverse + re-post). */
export async function reverseTransactionById(transactionId: string, operationKey: string): Promise<ReversalResult> {
  const fd = new FormData();
  fd.set('transactionId', transactionId);
  fd.set('idempotencyKey', operationKey);
  return createReversingEntry(fd);
}
