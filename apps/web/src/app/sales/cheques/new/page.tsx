import { redirect } from 'next/navigation';
import { getChequeFormData } from '@/app/actions/cheques';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { todayString } from '@/components/module/list-page';
import { RecordChequeForm } from '@/components/sales/cheque-forms';
import { FormBackLink } from '@/components/ui/form-shell';
import { assertScreenAccess } from '@/lib/access';

export const metadata = { title: 'Record cheque · BookOne' };

export default async function RecordChequePage() {
  let tenant;
  let data;
  try {
    [tenant, data] = await Promise.all([getTenantInfo(), getChequeFormData()]);
  } catch {
    redirect('/login?from=/sales/cheques/new');
  }
  await assertScreenAccess('/sales/cheques', 'write');
  return (
    <BookOneShell active="Cheques" tenant={tenant}>
      <div className="workspace ux-page">
        <FormBackLink href="/sales/cheques" parent="Cheques" />
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">Record cheque</h1>
              <p>Write a cheque a customer handed over in the register. Nothing is posted until you deposit it.</p>
            </div>
          </div>
        </header>
        <div className="ux-split">
          <RecordChequeForm customers={data.customers} openItems={data.openItems} today={todayString()} />
          <aside className="ux-guide" aria-label="About recording a cheque">
            <h2>Good to know</h2>
            <p>
              <strong>Post-dated cheque:</strong> dated later than today. It waits in the register; the invoice stays open until you deposit
              it on or after that date.
            </p>
            <p>
              <strong>Same cheque twice:</strong> BookOne refuses a cheque number of the same bank that is already in the register.
            </p>
          </aside>
        </div>
      </div>
    </BookOneShell>
  );
}
