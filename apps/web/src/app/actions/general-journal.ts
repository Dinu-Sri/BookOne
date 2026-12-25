'use server';

import { sriLankaToday } from '@/lib/sri-lanka-day';
import { createHash } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireTenantContext } from '@bookone/auth';
import { accounts, and, asc, brands, db, eq, inArray, isNull, sql, transactions, withTenantContext } from '@bookone/db';
import { postOperation, reverseOperation } from '@bookone/ledger-core';
import { assertPermission } from '@/lib/access';
import { DEPARTMENT_MOVE } from '@/lib/department-moves';
import { NO_DEPARTMENT } from '@/lib/department-words';
import { userMessageForError } from '@/lib/coreguard-errors';
import { assertDimensionScope } from '@/lib/dimension-scope';
import { JOURNAL_REFUSALS, MAX_JOURNAL_LINES, journalPostingLines, type JournalEntryInput } from '@/lib/general-journal';

/**
 * General journal (roadmap item 18, S4). For adjustments that are not a sale, a purchase, a payment or stock. The database function
 * coreguard.general_journal_refusal says which accounts BookOne keeps itself; guard G31 refuses them with the same function.
 */
export type JournalResult = { ok: true; transactionId: string } | { ok: false; error: string };

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date.');
const operationKey = z.string().min(16).max(80);
/** The form's key names the entry, so a retry finds the same one. */
const entryId = (key: string) => createHash('sha256').update(key).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5');
const entrySchema = z.object({
  operationKey,
  date: day,
  reason: z.string().trim().min(3, 'Say what the entry is for.').max(500, 'Keep the reason under 500 characters.'),
  reference: z.string().trim().max(100, 'Keep the reference under 100 characters.').optional(),
  brandId: uuid.nullish(),
  lines: z.array(z.object({ accountId: uuid.or(z.literal('')), debit: z.string().max(30), credit: z.string().max(30), note: z.string().max(500).optional(), department: uuid.or(z.enum(['', NO_DEPARTMENT])).optional() })).max(MAX_JOURNAL_LINES),
});

const problem = (error: unknown, fallback: string) =>
  error instanceof z.ZodError ? (error.issues[0]?.message ?? fallback) : userMessageForError(error, fallback);

const refusal = (tenantId: string) => sql<string | null>`coreguard.general_journal_refusal(${tenantId}::uuid, ${accounts.id})`;

/** Accounts a journal entry may use, and the company's brands. */
export async function journalFormData(): Promise<{ accounts: { id: string; code: string; name: string; hasDepartment: boolean }[]; brands: { id: string; name: string }[] }> {
  const user = await requireTenantContext();
  await assertPermission('accounting.journal.write', 'write');
  return withTenantContext(user.tenantId, async () => {
    const rows = await db()
      .select({ id: accounts.id, code: accounts.code, name: accounts.name, type: accounts.type, refused: refusal(user.tenantId) })
      .from(accounts)
      .where(and(eq(accounts.tenantId, user.tenantId), isNull(accounts.voidedAt)))
      .orderBy(asc(accounts.code));
    const brandRows = await db()
      .select({ id: brands.id, name: brands.name })
      .from(brands)
      .where(and(eq(brands.tenantId, user.tenantId), isNull(brands.voidedAt)))
      .orderBy(asc(brands.name));
    return { accounts: rows.filter((r) => !r.refused).map(({ id, code, name, type }) => ({ id, code, name, hasDepartment: ['revenue', 'income', 'expense'].includes(type) })), brands: brandRows };
  });
}

export async function postJournalEntry(input: JournalEntryInput & { operationKey: string }): Promise<JournalResult> {
  try {
    const d = entrySchema.parse(input);
    const user = await requireTenantContext();
    await assertPermission('accounting.journal.write', 'write');
    if (d.date > sriLankaToday()) return { ok: false, error: 'The date cannot be in the future.' };
    const checked = journalPostingLines(d.lines);
    if (!checked.ok) return checked;
    const brandId = d.brandId ?? undefined;
    await assertDimensionScope({ brandId });

    const posted = await withTenantContext(user.tenantId, async () => {
      const used = await db()
        .select({ id: accounts.id, code: accounts.code, name: accounts.name, refused: refusal(user.tenantId) })
        .from(accounts)
        .where(and(eq(accounts.tenantId, user.tenantId), inArray(accounts.id, checked.lines.map((l) => l.accountId)), isNull(accounts.voidedAt)));
      const found = new Map(used.map((a) => [a.id, a]));
      for (const line of checked.lines) {
        const account = found.get(line.accountId);
        if (!account) throw new Error('One of the accounts was not found. Open the form again.');
        if (account.refused) throw new Error(`${account.code} ${account.name} ${JOURNAL_REFUSALS[account.refused] ?? 'cannot be used in a journal entry.'}`);
      }
      if (brandId) {
        const [brand] = await db().select({ id: brands.id }).from(brands).where(and(eq(brands.tenantId, user.tenantId), eq(brands.id, brandId), isNull(brands.voidedAt))).limit(1);
        if (!brand) throw new Error('Choose a brand of this company.');
      }
      return postOperation({
        tenantId: user.tenantId,
        userId: user.id,
        operationKey: d.operationKey,
        kind: 'general_journal',
        source: { kind: 'general_journal', id: entryId(d.operationKey) },
        date: d.date,
        transaction: {
          accountingType: 'adjustment',
          direction: 'move_money',
          party: 'Journal entry',
          description: d.reason,
          paymentMethod: 'Other',
          paymentAccountId: checked.lines[0]!.accountId,
          brandId,
          invoiceRef: d.reference || undefined,
          categorySource: 'journal',
        },
        // "No department" on a line answers for the lines that have none.
        departmentRule: d.lines.some((l) => l.department === NO_DEPARTMENT) ? 'left_out' : 'ask',
        memo: d.reason,
        lines: checked.lines.map((l) => ({ ...l, brandId })),
        audit: { action: 'CREATE', tableName: 'journal_entries', newValues: { date: d.date, reference: d.reference || null, brandId: brandId ?? null, lines: checked.lines }, notes: d.reason },
      });
    });
    refresh();
    return { ok: true, transactionId: posted.transactionId };
  } catch (error) {
    return { ok: false, error: problem(error, 'Could not post the entry.') };
  }
}

const reversalSchema = z.object({ operationKey, transactionId: uuid, date: day, reason: z.string().trim().min(3, 'Say why it is reversed.').max(500) });

/** Reverses a journal entry on a date of its own: an accrual is usually reversed on the first day of the next month. */
export async function reverseJournalEntry(input: z.input<typeof reversalSchema>): Promise<JournalResult> {
  try {
    const d = reversalSchema.parse(input);
    const user = await requireTenantContext();
    await assertPermission('accounting.journal.write', 'write');
    if (d.date > sriLankaToday()) return { ok: false, error: 'The date cannot be in the future.' };
    const posted = await withTenantContext(user.tenantId, async () => {
      const [original] = await db()
        .select({ date: transactions.date, sourceKind: transactions.sourceKind, brandId: transactions.brandId, locationId: transactions.locationId })
        .from(transactions)
        .where(and(eq(transactions.tenantId, user.tenantId), eq(transactions.id, d.transactionId), isNull(transactions.voidedAt)))
        .limit(1);
      if (!original || !['general_journal', DEPARTMENT_MOVE].includes(original.sourceKind ?? '')) throw new Error('Only a journal entry can be reversed here.');
      if (d.date < original.date) throw new Error(`The entry is dated ${original.date}. Reverse it on that day or later.`);
      await assertDimensionScope(original);
      return reverseOperation({ tenantId: user.tenantId, userId: user.id, operationKey: d.operationKey, transactionId: d.transactionId, date: d.date, reason: d.reason });
    });
    refresh();
    return { ok: true, transactionId: posted.transactionId };
  } catch (error) {
    return { ok: false, error: problem(error, 'Could not reverse the entry.') };
  }
}

function refresh() {
  for (const path of ['/journal', '/transactions', '/reports', '/accounts']) revalidatePath(path);
}
