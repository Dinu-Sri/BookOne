import { redirect } from 'next/navigation';
import { getStatementAdmin } from '@/app/actions/statement-settings';
import { getTenantInfo } from '@/app/actions/workspace';
import { AccountingStandardScreen } from '@/components/company/accounting-standard-screen';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export default async function CompanyAccountingPage() {
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/company/accounting');
  }
  await assertScreenAccess('/company/accounting', 'read');
  return (
    <BookOneShell active="Accounting Standard" tenant={tenant}>
      <div className="workspace party-workspace">
        <AccountingStandardScreen data={await getStatementAdmin()} canWrite={jobCanWrite(tenant, 'Accounting Standard')} />
      </div>
    </BookOneShell>
  );
}
