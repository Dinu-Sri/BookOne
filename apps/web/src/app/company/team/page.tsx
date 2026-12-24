import { redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { createTeamMember, getSeatUsage, inviteTeamMember, listAccessHistory, listPendingInvites, listTeamJobs, listTeamPeople, listTeamsWithMembers, revokeInvite } from '@/app/actions/team';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { AskedPeople } from '@/components/resellers/asked-people';
import { TeamPeopleScreen } from '@/components/team/team-people-screen';

import { askedPeople } from '@/lib/reseller-work';

export default async function TeamPeoplePage() {
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login');
  }
  if (tenant.entityKind === 'personal') redirect('/cashbook');
  const [people, jobs, invites, seats, history, teams] = await Promise.all([
    listTeamPeople(),
    listTeamJobs(),
    listPendingInvites(),
    getSeatUsage(),
    listAccessHistory(),
    listTeamsWithMembers(),
  ]);
  const asked = ['owner', 'admin'].includes(tenant.userRole ?? '') && !tenant.externalAccess ? await askedPeople(tenant.id) : [];

  return (
    <BookOneShell active="Team" tenant={tenant}>
      <div className="workspace ppl-workspace">
        <TeamPeopleScreen
          people={people}
          jobs={jobs}
          invites={invites}
          seats={seats}
          history={history}
          teams={teams}
          asked={<AskedPeople people={asked} />}
          createAction={createTeamMember}
          inviteAction={inviteTeamMember}
          revokeAction={revokeInvite}
        />
      </div>
    </BookOneShell>
  );
}
