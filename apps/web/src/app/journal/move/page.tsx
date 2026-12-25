import Link from 'next/link';
import { redirect } from 'next/navigation';
import { departmentMoveForm } from '@/app/actions/department-moves';
import { getTenantInfo } from '@/app/actions/workspace';
import { DepartmentMoveForm } from '@/components/journal/department-move-form';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';
import { sriLankaToday } from '@/lib/sri-lanka-day';

export default async function MoveBetweenDepartmentsPage() {
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/journal/move');
  }
  await assertScreenAccess('/journal', 'read');
  if (!jobCanWrite(tenant, 'Journal')) redirect('/journal');
  const data = await departmentMoveForm();
  return (
    <BookOneShell active="Journal" tenant={tenant}>
      <div className="workspace party-workspace">
        {data ? (
          <DepartmentMoveForm {...data} today={sriLankaToday()} />
        ) : (
          <div className="ux-empty">
            <h2>Departments are off</h2>
            <p>Turn them on in Company → Departments. Then you can move income and costs between them here.</p>
            <Link href="/company/departments" className="button primary">
              Go to Departments
            </Link>
          </div>
        )}
      </div>
    </BookOneShell>
  );
}
