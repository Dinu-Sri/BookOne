'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireTenantContext } from '@bookone/auth';
import { db, withTenantContext } from '@bookone/db';
import { assertPermission } from '@/lib/access';
import { userMessageForError } from '@/lib/coreguard-errors';
import {
  DEPARTMENT_MODES, departmentsAdmin, saveDepartment, setAccountNeedsDepartment, setDepartmentMode, setDepartmentStatus, setUsualDepartment,
  type DepartmentsAdmin,
} from '@/lib/department-admin';

/** Company → Departments (docs/DEPARTMENTS_DESIGN.md, release DP1). */
type Result = { ok: true; message: string } | { ok: false; error: string };
type Who = { tenantId: string; userId: string };

const uuid = z.string().uuid('Open the screen again.');
const field = (fd: FormData, name: string) => String(fd.get(name) ?? '').trim();

export async function getDepartments(): Promise<DepartmentsAdmin> {
  const user = await requireTenantContext();
  await assertPermission('company.departments.read', 'read');
  return withTenantContext(user.tenantId, () => departmentsAdmin(user.tenantId));
}

async function run(work: (who: Who) => Promise<string>): Promise<Result> {
  try {
    const user = await requireTenantContext();
    await assertPermission('company.departments.write', 'write');
    const message = await withTenantContext(user.tenantId, () => db().transaction(() => work({ tenantId: user.tenantId, userId: user.id })));
    revalidatePath('/company/departments');
    return { ok: true, message };
  } catch (error) {
    if (error instanceof z.ZodError) return { ok: false, error: error.issues[0]?.message ?? 'Check the details.' };
    for (let e: unknown = error, i = 0; e && i < 5; e = (e as { cause?: unknown }).cause, i += 1) {
      const constraint = (e as { constraint_name?: string }).constraint_name;
      if (constraint === 'departments_name_uidx') return { ok: false, error: 'A department in use already has this name.' };
      if (constraint === 'departments_code_uidx') return { ok: false, error: 'A department in use already has this code.' };
    }
    return { ok: false, error: userMessageForError(error, 'Could not save.') };
  }
}

export async function setDepartmentModeAction(fd: FormData): Promise<Result> {
  return run(async (who) => {
    await setDepartmentMode(who, z.enum(DEPARTMENT_MODES).parse(field(fd, 'mode')));
    return 'Saved.';
  });
}

const details = z.object({
  name: z.string().min(1, 'Enter a name.').max(120, 'Keep the name under 120 characters.'),
  code: z.string().max(20, 'Keep the code under 20 characters.'),
  parentId: uuid.or(z.literal('')),
});

export async function saveDepartmentAction(fd: FormData): Promise<Result> {
  return run(async (who) => {
    const d = details.parse({ name: field(fd, 'name'), code: field(fd, 'code'), parentId: field(fd, 'parentId') });
    const id = field(fd, 'id');
    await saveDepartment(who, { id: id ? uuid.parse(id) : undefined, name: d.name, code: d.code || null, parentId: d.parentId || null });
    return id ? 'Saved.' : 'Department added.';
  });
}

export async function setDepartmentStatusAction(fd: FormData): Promise<Result> {
  return run(async (who) => {
    const status = z.enum(['active', 'archived']).parse(field(fd, 'status'));
    await setDepartmentStatus(who, uuid.parse(field(fd, 'id')), status);
    return status === 'archived' ? 'Archived.' : 'Restored.';
  });
}

/** Adds the fixed asset departments as a first list. */
export async function addSuggestedDepartmentsAction(): Promise<Result> {
  return run(async (who) => {
    const { suggested } = await departmentsAdmin(who.tenantId);
    for (const name of suggested) await saveDepartment(who, { name: name.trim(), code: null, parentId: null });
    return suggested.length === 1 ? 'Added 1 department.' : `Added ${suggested.length} departments.`;
  });
}

export async function setUsualDepartmentAction(fd: FormData): Promise<Result> {
  return run(async (who) => {
    const departmentId = field(fd, 'departmentId');
    await setUsualDepartment(who, z.enum(['location', 'person']).parse(field(fd, 'of')), uuid.parse(field(fd, 'id')), departmentId ? uuid.parse(departmentId) : null);
    return 'Saved.';
  });
}

export async function setAccountNeedsDepartmentAction(fd: FormData): Promise<Result> {
  return run(async (who) => {
    await setAccountNeedsDepartment(who, uuid.parse(field(fd, 'id')), field(fd, 'always') === '1');
    return 'Saved.';
  });
}
