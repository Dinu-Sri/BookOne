import { PARTY_CONTROL_ROLES } from '@bookone/ledger-core';
import { redirect } from 'next/navigation';
import { getTenantInfo, listAccountsWithBalances } from '@/app/actions/workspace';
import { listAdvanceParties } from '@/app/actions/advances';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { CoaOpening } from '@/components/accounts/coa-opening';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export default async function OpeningBalancesPage() {
  let tenant;
  let accounts;
  let parties;
  try {
    [tenant, accounts, parties] = await Promise.all([getTenantInfo(), listAccountsWithBalances(), listAdvanceParties()]);
  } catch {
    redirect('/login?from=/accounts/opening');
  }
  await assertScreenAccess('/accounts', 'read');
  if (!jobCanWrite(tenant, 'Accounts')) redirect('/accounts');
  return (
    <BookOneShell active="Accounts" tenant={tenant}>
      <div className="workspace party-workspace">
        <CoaOpening
          accounts={accounts.map(({ code, name, isGroup, controlRole }) => ({
            code, name, isGroup, needsParty: PARTY_CONTROL_ROLES.includes(controlRole ?? ''),
          }))}
          parties={parties.map(({ id, name }) => ({ id, name }))}
        />
      </div>
    </BookOneShell>
  );
}
