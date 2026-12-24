/** Departments (docs/DEPARTMENTS_DESIGN.md): the choice on a form. No database here. */
export type DepartmentMode = 'optional' | 'warn' | 'required';
/** What a form needs while a company tracks departments; null when it does not. */
export type DepartmentChoices = {
  mode: DepartmentMode;
  options: { id: string; label: string }[];
  /** The location's default department, and the person's: what an empty field becomes. */
  places: Record<string, string>;
  personDefaultId: string | null;
};
export const NO_DEPARTMENT = 'none';

/** A form's department value: an id, "none" when the person chose no department, or empty. */
export function departmentFromForm(value: unknown): { departmentId: string | null; departmentRule: 'ask' | 'left_out' } {
  const text = String(value ?? '').trim();
  return text === NO_DEPARTMENT ? { departmentId: null, departmentRule: 'left_out' } : { departmentId: text || null, departmentRule: 'ask' };
}

export type DepartmentRow = { id: string; code: string | null; name: string; parentId: string | null; status: string };

export const departmentLabel = (d: Pick<DepartmentRow, 'code' | 'name'>): string => (d.code ? `${d.code} · ${d.name}` : d.name);

/** Departments by name, each followed by its sub-departments. */
export function departmentTree<T extends DepartmentRow>(rows: T[]): (T & { level: 0 | 1 })[] {
  const byName = [...rows].sort((a, b) => a.name.localeCompare(b.name));
  const here = new Set(rows.map((r) => r.id));
  const under = (id: string) => byName.filter((r) => r.parentId === id).map((r) => ({ ...r, level: 1 as const }));
  return byName.filter((r) => !r.parentId || !here.has(r.parentId)).flatMap((r) => [{ ...r, level: 0 as const }, ...under(r.id)]);
}
