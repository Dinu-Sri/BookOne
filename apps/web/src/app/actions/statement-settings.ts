'use server';

import { ACCOUNTING_STANDARDS, STATEMENT_CATEGORIES, yearStart } from '@bookone/accounting';
import { requireTenantContext } from '@bookone/auth';
import { db, withTenantContext } from '@bookone/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { assertPermission } from '@/lib/access';
import { userMessageForError } from '@/lib/coreguard-errors';
import { sriLankaToday } from '@/lib/sri-lanka-day';
import { categoryRows, confirmSureCategories, layoutOf, readStatementSettings, saveCategory, saveStatementSettings, type CategoryRow, type StatementSettings } from '@/lib/statement-settings';

/** Company → Accounting standard (docs/SLFRS18_PRESENTATION_DESIGN.md). */
export type StatementAdmin = Omit<StatementSettings, 'years'> & {
  accounts: CategoryRow[];
  /** Years an early start can be chosen for: those that begin before 2027. */
  earlyYears: string[];
  /** The reports of today already have the SLFRS 18 layout. */
  now: boolean;
};
type Result = { ok: true; message: string } | { ok: false; error: string };
type Who = { tenantId: string; userId: string };

const field = (fd: FormData, name: string) => String(fd.get(name) ?? '').trim();

function earlyYears(settings: StatementSettings): string[] {
  const start = yearStart(sriLankaToday(), settings.years);
  const before = `${Number(start.slice(0, 4)) - 1}${start.slice(4)}`;
  return [...new Set([before, start, ...(settings.earlyFrom ? [settings.earlyFrom] : [])])].filter((d) => d < '2027-01-01' && d.endsWith('-01')).sort();
}

export async function getStatementAdmin(): Promise<StatementAdmin> {
  const user = await requireTenantContext();
  await assertPermission('company.accounting.read', 'read');
  return withTenantContext(user.tenantId, async () => {
    const settings = await readStatementSettings(user.tenantId);
    const { years: _years, ...rest } = settings;
    return { ...rest, accounts: await categoryRows(user.tenantId), earlyYears: earlyYears(settings), now: layoutOf(settings, null) === 'slfrs18' };
  });
}

async function run(work: (who: Who) => Promise<string>): Promise<Result> {
  try {
    const user = await requireTenantContext();
    await assertPermission('company.accounting.write', 'write');
    const message = await withTenantContext(user.tenantId, () => db().transaction(() => work({ tenantId: user.tenantId, userId: user.id })));
    revalidatePath('/company/accounting');
    revalidatePath('/reports');
    return { ok: true, message };
  } catch (error) {
    if (error instanceof z.ZodError) return { ok: false, error: error.issues[0]?.message ?? 'Check the details.' };
    return { ok: false, error: userMessageForError(error, 'Could not save.') };
  }
}

export async function saveStatementSettingsAction(fd: FormData): Promise<Result> {
  return run(async (who) => {
    const standard = z.enum(ACCOUNTING_STANDARDS).parse(field(fd, 'standard'));
    const early = field(fd, 'earlyFrom');
    if (early && !earlyYears(await readStatementSettings(who.tenantId)).includes(early)) throw new Error('Choose one of the years in the list.');
    await saveStatementSettings(who, { standard, earlyFrom: early || null, financeBusiness: field(fd, 'financeBusiness') === '1' });
    return 'Saved.';
  });
}

export async function saveCategoryAction(fd: FormData): Promise<Result> {
  return run(async (who) => {
    await saveCategory(who, z.string().uuid('Open the screen again.').parse(field(fd, 'id')), z.enum(STATEMENT_CATEGORIES).parse(field(fd, 'category')));
    return 'Category confirmed.';
  });
}

export async function confirmSureCategoriesAction(): Promise<Result> {
  return run(async (who) => {
    const n = await confirmSureCategories(who);
    return n === 1 ? 'Confirmed 1 account.' : `Confirmed ${n} accounts.`;
  });
}
