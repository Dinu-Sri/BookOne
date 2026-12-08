import { redirect } from 'next/navigation';
import { getChequeFormData } from '@/app/actions/cheques';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { todayString } from '@/components/module/list-page';
import { DebitNoteForm } from '@/components/sales/cheque-forms';
import { FormBackLink } from '@/components/ui/form-shell';
import { assertScreenAccess } from '@/lib/access';

export const metadata = { title: 'New debit note · BookOne' };

export default async function NewDebitNotePage() {
  let tenant;
  let data;
  try {
    [tenant, data] = await Promise.all([getTenantInfo(), getChequeFormData()]);
  } catch {
    redirect('/login?from=/sales/debit-notes/new');
  }
  await assertScreenAccess('/sales/debit-notes', 'write');
  return (
    <BookOneShell active="Cheques" tenant={tenant}>
      <div className="workspace ux-page">
        <FormBackLink href="/sales/debit-notes" parent="Returned cheques and debit notes" />
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">New debit note</h1>
              <p>Charge a customer for something that is not a sale, such as a bank fee for a returned cheque.</p>
            </div>
          </div>
        </header>
        <div className="ux-split">
          <DebitNoteForm customers={data.customers} incomeAccounts={data.incomeAccounts} today={todayString()} />
          <aside className="ux-guide" aria-label="About debit notes">
            <h2>Good to know</h2>
            <p>
              <strong>It posts:</strong> the customer owes the amount (receivables up) and the income account you choose goes up.
            </p>
            <p>
              <strong>No VAT:</strong> use it for recovering a cost, like a bank fee. For goods or services with VAT, make a sales invoice.
            </p>
          </aside>
        </div>
      </div>
    </BookOneShell>
  );
}
