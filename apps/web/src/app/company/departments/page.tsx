import { redirect } from 'next/navigation';
import { getDepartments } from '@/app/actions/departments';
import { getTenantInfo } from '@/app/actions/workspace';
import { DepartmentsScreen } from '@/components/company/departments-screen';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export default async function CompanyDepartmentsPage() {
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/company/departments');
  }
  await assertScreenAccess('/company/departments', 'read');
  return (
    <BookOneShell active="Departments" tenant={tenant}>
      <div className="workspace party-workspace">
        <DepartmentsScreen data={await getDepartments()} canWrite={jobCanWrite(tenant, 'Departments')} />
      </div>
    </BookOneShell>
  );
}
