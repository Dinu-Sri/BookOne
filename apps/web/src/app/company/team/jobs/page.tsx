import { redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { listJobMatrix, listTeamJobs, listTeamPeople, saveJobMatrix } from '@/app/actions/team';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { TeamJobsScreen } from '@/components/team/team-jobs-screen';
import { jobToShow } from '@/lib/job-descriptions';

export default async function TeamJobsPage({
  searchParams,
}: {
  searchParams: Promise<{ role?: string }>;
}) {
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login');
  }
  if (tenant.entityKind === 'personal') redirect('/cashbook');
  const params = await searchParams;
  const [jobs, people] = await Promise.all([listTeamJobs(), listTeamPeople()]);
  const peopleByJob: Record<string, number> = {};
  for (const p of people) if (p.status !== 'disabled' && p.jobSlug) peopleByJob[p.jobSlug] = (peopleByJob[p.jobSlug] ?? 0) + 1;
  // A job of another company (after switching company) or an old link opens the default job instead of failing.
  const roleId = jobToShow(jobs, params.role);
  const matrix = roleId ? await listJobMatrix(roleId) : null;

  return (
    <BookOneShell active="Jobs" tenant={tenant}>
      <div className="workspace ppl-workspace">
        <TeamJobsScreen jobs={jobs} matrix={matrix} saveAction={saveJobMatrix} peopleByJob={peopleByJob} />
      </div>
    </BookOneShell>
  );
}
