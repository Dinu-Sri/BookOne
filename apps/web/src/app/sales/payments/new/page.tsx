import { redirect } from 'next/navigation';
import { listOpenArInvoices } from '@/app/actions/commercial-docs';
import { getDocumentFormOptions } from '@/app/actions/documents';
import { getThirdPartyFormOptions } from '@/app/actions/third-party-payments';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { ReceivePaymentsForm } from '@/components/sales/receive-payments-form';
import { jobCanWrite } from '@/lib/access';

export default async function NewReceivePaymentPage({
  searchParams,
}: {
  searchParams: Promise<{ documentId?: string }>;
}) {
  const sp = await searchParams;
  let tenant;
  let invoices;
  let options;
  let thirdParty;
  try {
    [tenant, invoices, options, thirdParty] = await Promise.all([
      getTenantInfo(),
      listOpenArInvoices(),
      getDocumentFormOptions(),
      getThirdPartyFormOptions(),
    ]);
  } catch {
    redirect('/login');
  }

  return (
    <BookOneShell active="Receive Payments" tenant={tenant}>
      <ReceivePaymentsForm
        invoices={invoices}
        paymentAccounts={options.paymentAccounts}
        preselectId={sp.documentId ?? null}
        thirdParty={thirdParty}
        canRecordAdvance={jobCanWrite(tenant, 'Receive Payments') && ['read', 'write'].includes(tenant.accessByLabel?.Accounts ?? '')}
      />
    </BookOneShell>
  );
}
