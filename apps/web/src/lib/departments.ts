import { and, db, departments, departmentSettings, eq, inArray, isNull, locations, tenantMemberships } from '@bookone/db';
import { departmentLabel, departmentTree, type DepartmentChoices, type DepartmentMode } from '@/lib/department-words';

/** For the forms, inside the company's context. Null while the company does not track departments. */
export async function departmentChoices(tenantId: string, userId: string): Promise<DepartmentChoices | null> {
  const [settings] = await db().select({ mode: departmentSettings.mode }).from(departmentSettings).where(eq(departmentSettings.tenantId, tenantId));
  if (!settings || settings.mode === 'off') return null;
  const rows = await db().select().from(departments).where(and(eq(departments.tenantId, tenantId), eq(departments.status, 'active')));
  const places = await db()
    .select({ id: locations.id, departmentId: locations.defaultDepartmentId })
    .from(locations)
    .where(and(eq(locations.tenantId, tenantId), isNull(locations.voidedAt)));
  const [person] = await db()
    .select({ departmentId: tenantMemberships.defaultDepartmentId })
    .from(tenantMemberships)
    .where(and(eq(tenantMemberships.tenantId, tenantId), eq(tenantMemberships.userId, userId), isNull(tenantMemberships.voidedAt)));
  const inUse = new Set(rows.map((r) => r.id));
  const names = new Map(rows.map((r) => [r.id, r.name]));
  return {
    mode: settings.mode as DepartmentMode,
    options: departmentTree(rows).map((d) => ({ id: d.id, label: d.level ? `${names.get(d.parentId!)} › ${departmentLabel(d)}` : departmentLabel(d) })),
    places: Object.fromEntries(places.filter((p) => p.departmentId && inUse.has(p.departmentId)).map((p) => [p.id, p.departmentId!])),
    personDefaultId: person?.departmentId && inUse.has(person.departmentId) ? person.departmentId : null,
  };
}

/** A department copied from an earlier document: left out when it was archived since, so the new document can still be saved. */
export async function departmentStillInUse(tenantId: string, id: string | null | undefined): Promise<string | null> {
  if (!id) return null;
  const [row] = await db().select({ id: departments.id }).from(departments).where(and(eq(departments.tenantId, tenantId), eq(departments.id, id), eq(departments.status, 'active')));
  return row?.id ?? null;
}

/** Which of these are departments of the company that are still used. */
export async function departmentsInUse(tenantId: string, ids: readonly (string | null | undefined)[]): Promise<Set<string>> {
  const asked = [...new Set(ids.filter((x): x is string => !!x))];
  if (asked.length === 0) return new Set();
  const rows = await db().select({ id: departments.id }).from(departments).where(and(eq(departments.tenantId, tenantId), inArray(departments.id, asked), eq(departments.status, 'active')));
  return new Set(rows.map((r) => r.id));
}
