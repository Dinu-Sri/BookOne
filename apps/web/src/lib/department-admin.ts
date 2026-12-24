import { accounts, and, asc, auditLog, db, departments, departmentSettings, eq, inArray, isNull, locations, sql, tenantMemberships, users } from '@bookone/db';
import type { DepartmentRow } from '@/lib/department-words';

/** Company → Departments: reads and writes, inside the company's context. The caller has checked the permission; guard G32 checks the list. */
export const DEPARTMENT_MODES = ['off', 'optional', 'warn', 'required'] as const;
export type DepartmentSettingMode = (typeof DEPARTMENT_MODES)[number];
export type DepartmentsAdmin = {
  mode: DepartmentSettingMode;
  departments: DepartmentRow[];
  /** Names of the fixed asset departments not in the list yet: a first list. */
  suggested: string[];
  places: { id: string; name: string; departmentId: string | null }[];
  people: { id: string; name: string; departmentId: string | null }[];
  accounts: { id: string; label: string; always: boolean }[];
};
type Who = { tenantId: string; userId: string };

const audit = (who: Who, tableName: string, recordId: string, newValues: unknown, notes: string) =>
  db().insert(auditLog).values({ ...who, action: 'UPDATE', tableName, recordId, newValues, notes });

export async function departmentsAdmin(tenantId: string): Promise<DepartmentsAdmin> {
  const [settings] = await db().select({ mode: departmentSettings.mode }).from(departmentSettings).where(eq(departmentSettings.tenantId, tenantId));
  const list = await db()
    .select({ id: departments.id, code: departments.code, name: departments.name, parentId: departments.parentId, status: departments.status })
    .from(departments).where(eq(departments.tenantId, tenantId)).orderBy(asc(departments.name));
  const names = new Set(list.map((d) => d.name.trim().toLowerCase()));
  const assetNames = (await db().execute(sql`SELECT name FROM asset_departments WHERE tenant_id = ${tenantId}::uuid AND archived_at IS NULL ORDER BY name`)) as unknown as { name: string }[];
  const places = await db().select({ id: locations.id, name: locations.name, departmentId: locations.defaultDepartmentId })
    .from(locations).where(and(eq(locations.tenantId, tenantId), isNull(locations.voidedAt))).orderBy(asc(locations.name));
  const people = await db().select({ id: tenantMemberships.id, name: users.name, email: users.email, departmentId: tenantMemberships.defaultDepartmentId })
    .from(tenantMemberships).innerJoin(users, eq(users.id, tenantMemberships.userId))
    .where(and(eq(tenantMemberships.tenantId, tenantId), isNull(tenantMemberships.voidedAt), eq(tenantMemberships.status, 'active'))).orderBy(asc(users.name));
  const chart = await db().select({ id: accounts.id, code: accounts.code, name: accounts.name, since: accounts.requiresDepartmentSince })
    .from(accounts).where(and(eq(accounts.tenantId, tenantId), isNull(accounts.voidedAt), inArray(accounts.type, ['revenue', 'income', 'expense']))).orderBy(asc(accounts.code));
  return {
    mode: (settings?.mode ?? 'off') as DepartmentSettingMode,
    departments: list,
    suggested: assetNames.map((r) => r.name).filter((n) => !names.has(n.trim().toLowerCase())),
    places,
    people: people.map((p) => ({ id: p.id, name: p.name || p.email, departmentId: p.departmentId })),
    accounts: chart.map((a) => ({ id: a.id, label: `${a.code} · ${a.name}`, always: a.since !== null })),
  };
}

export async function setDepartmentMode(who: Who, mode: DepartmentSettingMode): Promise<void> {
  // "Since when" starts at the change to required and stays while it is required (check CG-D02).
  const since = mode === 'required' ? sql`COALESCE(${departmentSettings.requiredSince}, now())` : null;
  await db().insert(departmentSettings)
    .values({ tenantId: who.tenantId, mode, requiredSince: mode === 'required' ? new Date() : null, updatedBy: who.userId })
    .onConflictDoUpdate({ target: departmentSettings.tenantId, set: { mode, requiredSince: since, updatedBy: who.userId, updatedAt: new Date() } });
  await audit(who, 'department_settings', who.tenantId, { mode }, 'Changed how departments are used.');
}

export async function saveDepartment(who: Who, input: { id?: string; name: string; code: string | null; parentId: string | null }): Promise<string> {
  const values = { name: input.name, code: input.code, parentId: input.parentId, updatedAt: new Date() };
  const mine = and(eq(departments.tenantId, who.tenantId), eq(departments.id, input.id ?? ''));
  const [row] = input.id
    ? await db().update(departments).set(values).where(mine).returning({ id: departments.id })
    : await db().insert(departments).values({ ...values, tenantId: who.tenantId, createdBy: who.userId }).returning({ id: departments.id });
  if (!row) throw new Error('The department was not found. Open the screen again.');
  await audit(who, 'departments', row.id, values, input.id ? 'Changed a department.' : 'Added a department.');
  return row.id;
}

export async function setDepartmentStatus(who: Who, id: string, status: 'active' | 'archived'): Promise<void> {
  if (status === 'archived') {
    const [sub] = await db().select({ id: departments.id }).from(departments)
      .where(and(eq(departments.tenantId, who.tenantId), eq(departments.parentId, id), eq(departments.status, 'active'))).limit(1);
    if (sub) throw new Error('Archive its sub-departments first.');
  }
  const [row] = await db().update(departments).set({ status, updatedAt: new Date() })
    .where(and(eq(departments.tenantId, who.tenantId), eq(departments.id, id))).returning({ id: departments.id, parentId: departments.parentId });
  if (!row) throw new Error('The department was not found. Open the screen again.');
  await audit(who, 'departments', id, { status }, status === 'archived' ? 'Archived a department.' : 'Restored a department.');
}

/** The usual department of a location or a person: used when a form or an automatic entry names none. */
export async function setUsualDepartment(who: Who, of: 'location' | 'person', id: string, departmentId: string | null): Promise<void> {
  if (departmentId) {
    const [found] = await db().select({ id: departments.id }).from(departments)
      .where(and(eq(departments.tenantId, who.tenantId), eq(departments.id, departmentId), eq(departments.status, 'active')));
    if (!found) throw new Error('Choose a department that is in use.');
  }
  const changed = of === 'location'
    ? await db().update(locations).set({ defaultDepartmentId: departmentId }).where(and(eq(locations.tenantId, who.tenantId), eq(locations.id, id))).returning({ id: locations.id })
    : await db().update(tenantMemberships).set({ defaultDepartmentId: departmentId }).where(and(eq(tenantMemberships.tenantId, who.tenantId), eq(tenantMemberships.id, id))).returning({ id: tenantMemberships.id });
  if (!changed.length) throw new Error('Not found. Open the screen again.');
  await audit(who, of === 'location' ? 'locations' : 'tenant_memberships', id, { defaultDepartmentId: departmentId }, 'Changed the usual department.');
}

export async function setAccountNeedsDepartment(who: Who, id: string, always: boolean): Promise<void> {
  const [row] = await db().update(accounts).set({ requiresDepartmentSince: always ? new Date() : null })
    .where(and(eq(accounts.tenantId, who.tenantId), eq(accounts.id, id), inArray(accounts.type, ['revenue', 'income', 'expense']))).returning({ id: accounts.id });
  if (!row) throw new Error('Choose an income or expense account.');
  await audit(who, 'accounts', id, { alwaysNeedsDepartment: always }, 'Changed whether the account always needs a department.');
}
