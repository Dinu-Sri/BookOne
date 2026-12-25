/** Income and expenses by brand, location and department, for the reports. Runs inside the company's context. */
import { rollUp, type SplitRow } from '@bookone/accounting';
import { inDimensionScope, type DimensionScope } from '@bookone/auth';
import { profitLinesSql } from '@bookone/coreguard';
import { and, asc, brands, db, departments, eq, isNull, locations, sql } from '@bookone/db';
import type { SQL } from 'drizzle-orm';
import { departmentLabel, departmentTree } from '@/lib/department-words';
import { NONE, PARTS, type Part, type PartFilter, type PartOptions } from '@/lib/report-parts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (value: string) => {
  if (!UUID.test(value)) throw new Error('Not an id.');
  return value;
};
const COLUMN: Record<Part, SQL> = { location: sql.raw('p.location_id'), brand: sql.raw('p.brand_id'), department: sql.raw('p.department_id') };

export type CompanyParts = {
  options: PartOptions;
  /** Sub-department to department. */
  parentOf: Map<string, string>;
};

/** Names in the order they show. Archived ones stay: old amounts still belong to them. A person limited to some shops sees only those. */
export async function companyParts(tenantId: string, scope: DimensionScope): Promise<CompanyParts> {
  const [places, names, depts] = await Promise.all([
    db().select({ id: locations.id, name: locations.name, status: locations.status, brandId: locations.brandId }).from(locations)
      .where(and(eq(locations.tenantId, tenantId), isNull(locations.voidedAt))).orderBy(asc(locations.name)),
    db().select({ id: brands.id, name: brands.name, status: brands.status }).from(brands)
      .where(and(eq(brands.tenantId, tenantId), isNull(brands.voidedAt))).orderBy(asc(brands.name)),
    db().select().from(departments).where(eq(departments.tenantId, tenantId)),
  ]);
  const mark = (label: string, status: string) => (status === 'archived' ? `${label} (archived)` : label);
  const byId = new Map(depts.map((d) => [d.id, d]));
  const shown = (ids: string[] | null, x: string) => !ids?.length || ids.includes(x);
  return {
    options: {
      location: places.filter((l) => inDimensionScope(scope, { locationId: l.id, brandId: l.brandId })).map((l) => ({ id: l.id, label: mark(l.name, l.status) })),
      brand: names.filter((b) => shown(scope.brandIds, b.id)).map((b) => ({ id: b.id, label: mark(b.name, b.status) })),
      department: departmentTree(depts).map((d) => ({
        id: d.id,
        label: mark(d.level ? `${byId.get(d.parentId!)!.name} › ${departmentLabel(d)}` : departmentLabel(d), d.status),
      })),
    },
    parentOf: new Map(depts.flatMap((d) => (d.parentId ? [[d.id, d.parentId] as const] : []))),
  };
}

/** What a person limited to some shops may see: their shops, and what belongs to no shop. The same rule as the dashboard. */
function scopeConditions(scope: DimensionScope): SQL[] {
  const limit = (part: Part, ids: string[] | null) =>
    ids?.length ? [sql`(${COLUMN[part]} IS NULL OR ${COLUMN[part]} IN (${sql.join(ids.map((x) => sql`${id(x)}::uuid`), sql`, `)}))`] : [];
  return [...limit('location', scope.locationIds), ...limit('brand', scope.brandIds)];
}

/** Lines `p` that belong to the chosen brand, location and department. A department takes its sub-departments with it. */
export function filterConditions(filter: PartFilter, parentOf: Map<string, string>): SQL[] {
  return PARTS.flatMap((part) => {
    const v = filter[part];
    if (v === null) return [];
    if (v === NONE) return [sql`${COLUMN[part]} IS NULL`];
    const ids = part === 'department' ? [v, ...[...parentOf].filter(([, parent]) => parent === v).map(([child]) => child)] : [v];
    return [sql`${COLUMN[part]} IN (${sql.join(ids.map((x) => sql`${id(x)}::uuid`), sql`, `)})`];
  });
}

export const profitLines = (tenantId: string): SQL => sql.raw(profitLinesSql(`'${id(tenantId)}'::uuid`));

/** Debit and credit of each income and expense account, in one column for each value of `by` (or one column when `by` is null). */
export async function profitRows(input: {
  tenantId: string;
  from: string | null;
  to: string | null;
  by: Part | null;
  filter: PartFilter;
  scope: DimensionScope;
  parts: CompanyParts;
  /** Show a sub-department inside its department. */
  rolledUp?: boolean;
}): Promise<SplitRow[]> {
  const where = [
    ...(input.from ? [sql`p.entry_date >= ${input.from}`] : []),
    ...(input.to ? [sql`p.entry_date <= ${input.to}`] : []),
    ...filterConditions(input.filter, input.parts.parentOf),
    ...scopeConditions(input.scope),
  ];
  const rows = (await db().execute(sql`
    SELECT ${input.by ? COLUMN[input.by] : sql`NULL::uuid`} AS part, a.code, a.name, a.type, a.subtype, a.control_role, a.liquidity, a.cash_flow_class, a.statement_category, a.is_group,
           COALESCE(SUM(p.amount) FILTER (WHERE p.side = 'debit'), 0)::text AS debit,
           COALESCE(SUM(p.amount) FILTER (WHERE p.side = 'credit'), 0)::text AS credit
      FROM (${profitLines(input.tenantId)}) p JOIN accounts a ON a.id = p.account_id
     ${where.length ? sql`WHERE ${sql.join(where, sql` AND `)}` : sql``}
     GROUP BY 1, a.id`)) as unknown as Array<Record<string, string | null>>;
  const split = rows.map((r) => ({
    column: r.part,
    code: String(r.code),
    name: String(r.name),
    type: String(r.type),
    subtype: r.subtype,
    controlRole: r.control_role,
    liquidity: r.liquidity,
    cashFlowClass: r.cash_flow_class,
    statementCategory: r.statement_category,
    isGroup: r.is_group === '1',
    debit: Number(r.debit) || 0,
    credit: Number(r.credit) || 0,
  }));
  return input.by === 'department' && input.rolledUp ? rollUp(split, input.parts.parentOf) : split;
}
