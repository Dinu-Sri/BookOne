import { redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { AccessConsole } from '@/components/company/access-console';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { assertPermission } from '@/lib/access';
import { changeNotice } from '@/lib/access-notices';
import { companyAccessLog, companyGrants, companyJobs } from '@/lib/access-grants';

export const metadata = { title: 'Access' };
export const dynamic = 'force-dynamic';

/** Company → Access, "Who can see my books" (docs/PARTNER_PROGRAMME_DESIGN.md 8.4; migration 106). */
export default async function CompanyAccessPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  let tenant: Awaited<ReturnType<typeof getTenantInfo>>;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/company/access');
  }
  // A partner's person never sees who else can see the books (design 8.7).
  if (tenant.externalAccess) redirect('/?denied=1');
  await assertPermission('team.people.read', 'read', { surface: 'rsc' });
  await searchParams;
  const [grants, log, jobs, notice] = await Promise.all([companyGrants(tenant.id), companyAccessLog(tenant.id), companyJobs(tenant.id), changeNotice(tenant.id)]);
  return (
    <BookOneShell active="Access" tenant={tenant}>
      <div className="workspace ux-page">
        <AccessConsole grants={grants} log={log} jobs={jobs} notice={notice} canWrite={tenant.accessByLabel?.Access === 'write'} companyName={tenant.name} />
      </div>
    </BookOneShell>
  );
}
