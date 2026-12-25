'use server';

import { createHash } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireTenantContext } from '@bookone/auth';
import { accounts, and, asc, db, eq, inArray, isNull, locations, sql, withTenantContext } from '@bookone/db';
import { postOperation } from '@bookone/ledger-core';
import { assertPermission } from '@/lib/access';
import { userMessageForError } from '@/lib/coreguard-errors';
import { DEPARTMENT_MOVE, MAX_MOVE_TARGETS, moveLines, type DepartmentAmount } from '@/lib/department-moves';
import { NO_DEPARTMENT } from '@/lib/department-words';
import { departmentChoices, departmentsInUse } from '@/lib/departments';
import { assertDimensionScope, currentDimensionScope } from '@/lib/dimension-scope';
import { profitLines } from '@/lib/profit-parts';
import { sriLankaToday } from '@/lib/sri-lanka-day';

/** Moves an amount from one department to others on the same account (docs/DEPARTMENTS_DESIGN.md G-D3). The entries it corrects stay as posted. */
const PROFIT_TYPES = ['revenue', 'income', 'expense'];
const uuid = z.string().uuid();
const department = uuid.or(z.enum(['', NO_DEPARTMENT]));
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const moveSchema = z.object({
  operationKey: z.string().min(16).max(80),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date.'),
  accountId: uuid.or(z.literal('')),
  locationId: uuid.nullish(),
  from: department,
  to: z.array(z.object({ department, amount: z.string().max(30) })).max(MAX_MOVE_TARGETS),
  reason: z.string().trim().min(3, 'Say why it moves.').max(500, 'Keep the reason under 500 characters.'),
});
/** A person limited to some locations works in one of them; the amounts of the whole company are not theirs to see. */
async function assertPlace(locationId?: string | null): Promise<void> {
  const { locationIds } = await currentDimensionScope();
  if (locationIds?.length && !locationId) throw new Error('Choose a location.');
  await assertDimensionScope({ locationId });
}

export type DepartmentMoveInput = z.input<typeof moveSchema>;

const sourceId = (key: string) => createHash('sha256').update(`department move ${key}`).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5');

/** Income and expense accounts and the locations the person may use, or null while the company does not track departments. */
export async function departmentMoveForm(): Promise<{ accounts: { id: string; code: string; name: string }[]; locations: { id: string; name: string }[]; needsLocation: boolean } | null> {
  const user = await requireTenantContext();
  await assertPermission('accounting.journal.write', 'write');
  const scope = await currentDimensionScope();
  return withTenantContext(user.tenantId, async () => {
    if (!(await departmentChoices(user.tenantId, user.id))) return null;
    const accountRows = await db()
      .select({ id: accounts.id, code: accounts.code, name: accounts.name })
      .from(accounts)
      .where(and(eq(accounts.tenantId, user.tenantId), inArray(accounts.type, PROFIT_TYPES), isNull(accounts.voidedAt)))
      .orderBy(asc(accounts.code));
    const places = await db()
      .select({ id: locations.id, name: locations.name })
      .from(locations)
      .where(and(eq(locations.tenantId, user.tenantId), isNull(locations.voidedAt)))
      .orderBy(asc(locations.name));
    return { accounts: accountRows, locations: places.filter((p) => !scope.locationIds?.length || scope.locationIds.includes(p.id)), needsLocation: !!scope.locationIds?.length };
  });
}

/** What each department has on an account in one month, on the account's own side; the same lines as the reports. */
export async function departmentAmounts(input: { accountId: string; month: string; locationId?: string | null }): Promise<DepartmentAmount[]> {
  const d = z.object({ accountId: uuid, month, locationId: uuid.nullish() }).parse(input);
  const user = await requireTenantContext();
  await assertPermission('accounting.journal.write', 'write');
  await assertPlace(d.locationId);
  const { tenantId } = user;
  return withTenantContext(tenantId, async () => {
    const rows = (await db().execute(sql`
      SELECT p.department_id, round(SUM(CASE WHEN p.side = a.normal_side THEN p.amount ELSE -p.amount END) * 100)::bigint AS cents
        FROM (${profitLines(tenantId)}) p JOIN accounts a ON a.id = p.account_id LEFT JOIN departments d ON d.id = p.department_id
       WHERE p.account_id = ${d.accountId}::uuid AND left(p.entry_date::text, 7) = ${d.month}
         AND (${d.locationId ?? null}::uuid IS NULL OR p.location_id = ${d.locationId ?? null}::uuid)
       GROUP BY p.department_id, d.name ORDER BY d.name NULLS FIRST`)) as unknown as { department_id: string | null; cents: string | number }[];
    return rows.map((r) => ({ department: r.department_id ?? NO_DEPARTMENT, cents: Number(r.cents) }));
  });
}

export async function moveBetweenDepartments(input: DepartmentMoveInput): Promise<{ ok: true; transactionId: string } | { ok: false; error: string }> {
  try {
    const d = moveSchema.parse(input);
    const user = await requireTenantContext();
    await assertPermission('accounting.journal.write', 'write');
    if (d.date > sriLankaToday()) return { ok: false, error: 'The date cannot be in the future.' };
    if (!d.accountId) return { ok: false, error: 'Choose an account.' };
    const locationId = d.locationId ?? undefined;
    await assertPlace(locationId);
    const posted = await withTenantContext(user.tenantId, async () => {
      const choices = await departmentChoices(user.tenantId, user.id);
      if (!choices) throw new Error('Turn on departments first, in Company → Departments.');
      const [account] = await db()
        .select({ id: accounts.id, code: accounts.code, name: accounts.name, type: accounts.type, normalSide: accounts.normalSide })
        .from(accounts)
        .where(and(eq(accounts.tenantId, user.tenantId), eq(accounts.id, d.accountId), isNull(accounts.voidedAt)))
        .limit(1);
      if (!account) throw new Error('The account was not found. Open the form again.');
      if (!PROFIT_TYPES.includes(account.type)) throw new Error(`${account.code} ${account.name} is not income or an expense, so it has no department.`);
      if (locationId) {
        const [place] = await db().select({ id: locations.id }).from(locations).where(and(eq(locations.tenantId, user.tenantId), eq(locations.id, locationId), isNull(locations.voidedAt))).limit(1);
        if (!place) throw new Error('Choose a location of this company.');
      }
      const move = moveLines(d.from, d.to, account.normalSide === 'credit' ? 'credit' : 'debit');
      if (!move.ok) throw new Error(move.error);
      const used = move.lines.map((l) => l.departmentId).filter((x): x is string => !!x);
      const inUse = await departmentsInUse(user.tenantId, used);
      if (used.some((id) => !inUse.has(id))) throw new Error('One of the departments is not in use. Open the form again.');
      const names = new Map(choices.options.map((o) => [o.id, o.label]));
      const called = (id?: string) => (id ? (names.get(id) ?? 'a department') : 'No department');
      return postOperation({
        tenantId: user.tenantId,
        userId: user.id,
        operationKey: d.operationKey,
        kind: DEPARTMENT_MOVE,
        source: { kind: DEPARTMENT_MOVE, id: sourceId(d.operationKey) },
        date: d.date,
        transaction: {
          accountingType: 'adjustment',
          direction: 'move_money',
          party: 'Move between departments',
          description: d.reason,
          paymentMethod: 'Other',
          paymentAccountId: account.id,
          categorySource: 'journal',
        },
        departmentRule: 'as_given',
        memo: d.reason,
        lines: move.lines.map((l, i) => ({ ...l, accountId: account.id, locationId, memo: `${i === 0 ? 'Out of' : 'Into'} ${called(l.departmentId)}` })),
        audit: { action: 'CREATE', tableName: 'journal_entries', newValues: { move: 'departments', date: d.date, account: account.code, locationId: locationId ?? null, lines: move.lines }, notes: d.reason },
      });
    });
    for (const path of ['/journal', '/transactions', '/reports']) revalidatePath(path);
    return { ok: true, transactionId: posted.transactionId };
  } catch (error) {
    return { ok: false, error: error instanceof z.ZodError ? (error.issues[0]?.message ?? 'Check the form.') : userMessageForError(error, 'Could not move the amount.') };
  }
}
