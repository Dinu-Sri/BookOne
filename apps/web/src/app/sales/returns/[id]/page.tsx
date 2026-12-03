import { redirect } from 'next/navigation';
import { getCommercialDocument } from '@/app/actions/commercial-docs';
import { getDocumentFormOptions } from '@/app/actions/documents';
import { getRefundOptions, listDocumentPayments } from '@/app/actions/third-party-payments';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { CommercialDocumentDetail } from '@/components/purchase/commercial-document-detail';
import { DocumentPayments } from '@/components/sales/document-payments';
import { RefundCreditPanel } from '@/components/sales/refund-credit-panel';
import { jobCanWrite } from '@/lib/access';

export default async function SalesReturnDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  let tenant;
  let doc;
  try {
    [tenant, doc] = await Promise.all([getTenantInfo(), getCommercialDocument(id)]);
  } catch {
    redirect('/login');
  }
  if (!doc || doc.documentType !== 'sales_return') redirect('/sales/returns');

  const canRefund = jobCanWrite(tenant, 'Receive Payments') && doc.balanceDue > 0.005 && Boolean(doc.transactionId);
  const [payments, refund, form] = await Promise.all([
    listDocumentPayments(doc.id).catch(() => []),
    canRefund ? getRefundOptions(doc.id) : null,
    canRefund ? getDocumentFormOptions() : null,
  ]);

  return (
    <BookOneShell active="Sales Returns" tenant={tenant}>
      <CommercialDocumentDetail
        doc={doc}
        listHref="/sales/returns"
        listLabel="Sales returns"
        printHref={`/sales/returns/${doc.id}/print`}
        canWrite={jobCanWrite(tenant, 'Sales Returns')}
        extraPanel={
          refund || payments.length > 0 ? (
            <div className="set-stack">
              {refund && form ? <RefundCreditPanel key={refund.balance} creditNoteId={doc.id} options={refund} paymentAccounts={form.paymentAccounts} /> : null}
              <DocumentPayments payments={payments} partyName={doc.partyName} />
            </div>
          ) : null
        }
      />
    </BookOneShell>
  );
}
