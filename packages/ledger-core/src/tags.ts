/** Brand, location and department of each ledger line (docs/DEPARTMENTS_DESIGN.md rules 3, 4 and 10): one place for every posting path. */
import { ValidationError } from './errors';
import { and, db, departments, departmentSettings, eq, inArray, isNull, locations, tenantMemberships } from '@bookone/db';

type Tx = Parameters<Parameters<ReturnType<typeof db>['transaction']>[0]>[0];
type Tags = { brandId?: string; locationId?: string; departmentId?: string };
/** ask: a person is entering this, so an empty department can stop it. left_out: they chose "No department". as_given: a move between departments, where an empty one means "No department" and no default may fill it. */
export type DepartmentRule = 'ask' | 'left_out' | 'as_given';
export type UsedAccount = { code: string; name: string; type: string; needsDepartment: boolean };
type Place = { brandId: string | null; departmentId: string | null };

/** Accounts of the profit and loss. Only their lines take the entry's tags, and only they can have a department. */
const isProfitOrLoss = (type: string | undefined): boolean => type === 'revenue' || type === 'income' || type === 'expense';

/**
 * Most specific first. Brand: the line's, the entry's, the location's. Location: the line's, the entry's. Department (only when the
 * company tracks them): the line's, the entry's, the location's default, the person's default. Other lines keep what they name.
 */
export function resolveTags(
  line: Tags, entry: Tags, type: string | undefined, known: { places: Map<string, Place>; tracked: boolean; personDepartmentId?: string | null },
): Tags {
  if (!isProfitOrLoss(type)) return { brandId: line.brandId, locationId: line.locationId };
  const locationId = line.locationId ?? entry.locationId;
  const place = locationId ? known.places.get(locationId) : undefined;
  return {
    locationId,
    brandId: line.brandId ?? entry.brandId ?? place?.brandId ?? undefined,
    departmentId: known.tracked ? (line.departmentId ?? entry.departmentId ?? place?.departmentId ?? known.personDepartmentId ?? undefined) : undefined,
  };
}

/** What to tell the person whose entry leaves an income or expense line without a department, or null when it may be saved. */
export function departmentProblem(mode: string, rule: DepartmentRule | undefined, left: UsedAccount[]): string | null {
  if (!rule || rule === 'as_given' || mode === 'off' || left.length === 0) return null;
  const always = left.find((a) => a.needsDepartment);
  if (always) return `Choose a department. ${always.code} ${always.name} always needs one.`;
  if (mode === 'required') return 'Choose a department. Your company needs one on every income and expense.';
  return mode === 'warn' && rule === 'ask' ? 'Choose a department, or choose "No department".' : null;
}

export async function lineTags(
  tx: Tx, who: { tenantId: string; userId: string }, entry: Tags, lines: Array<Tags & { accountId: string }>, used: Map<string, UsedAccount>, rule?: DepartmentRule,
): Promise<Tags[]> {
  if (rule === 'as_given') return lines.map(({ brandId, locationId, departmentId }) => ({ brandId, locationId, departmentId }));
  let mode = 'off';
  const known = { places: new Map<string, Place>(), tracked: false, personDepartmentId: null as string | null };
  if (lines.some((l) => isProfitOrLoss(used.get(l.accountId)?.type))) {
    const ids = [...new Set([entry.locationId, ...lines.map((l) => l.locationId)].filter((x): x is string => !!x))];
    if (ids.length) {
      // An archived default is no default.
      const rows = await tx.select({ id: locations.id, brandId: locations.brandId, departmentId: departments.id }).from(locations)
        .leftJoin(departments, and(eq(departments.id, locations.defaultDepartmentId), eq(departments.status, 'active')))
        .where(and(eq(locations.tenantId, who.tenantId), inArray(locations.id, ids)));
      for (const r of rows) known.places.set(r.id, r);
    }
    const [settings] = await tx.select({ mode: departmentSettings.mode }).from(departmentSettings).where(eq(departmentSettings.tenantId, who.tenantId));
    mode = settings?.mode ?? 'off';
    known.tracked = !!settings && settings.mode !== 'off';
    if (known.tracked) {
      const [person] = await tx.select({ id: departments.id }).from(tenantMemberships)
        .innerJoin(departments, and(eq(departments.id, tenantMemberships.defaultDepartmentId), eq(departments.status, 'active')))
        .where(and(eq(tenantMemberships.tenantId, who.tenantId), eq(tenantMemberships.userId, who.userId), isNull(tenantMemberships.voidedAt)));
      known.personDepartmentId = person?.id ?? null;
    }
  }
  const tags = lines.map((l) => resolveTags(l, entry, used.get(l.accountId)?.type, known));
  const problem = departmentProblem(mode, rule, lines.flatMap((l, i) => {
    const account = used.get(l.accountId);
    return account && isProfitOrLoss(account.type) && !tags[i]!.departmentId ? [account] : [];
  }));
  if (problem) throw new ValidationError(problem);
  return tags;
}
