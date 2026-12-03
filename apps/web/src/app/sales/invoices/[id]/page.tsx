import { redirect } from 'next/navigation';
import { getCommercialDocument } from '@/app/actions/commercial-docs';
import { listRentalJobs, type RentalJobLine } from '@/app/actions/rental-bookings';
import { listDocumentPayments } from '@/app/actions/third-party-payments';
import { getTenantInfo } from '@/app/actions/workspace';
import { RentalOpsPanel } from '@/components/inventory/rental-ops-panel';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { CommercialDocumentDetail } from '@/components/purchase/commercial-document-detail';
import { DocumentPayments } from '@/components/sales/document-payments';
import { jobCanWrite } from '@/lib/access';

export default async function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let tenant;
  let doc;
  let hireLines: RentalJobLine[] = [];
  try {
    [tenant, doc] = await Promise.all([getTenantInfo(), getCommercialDocument(id)]);
    hireLines = doc ? await listRentalJobs({ documentId: doc.id }) : [];
  } catch {
    redirect('/login');
  }
  if (!doc) redirect('/sales/invoices');
  if (!['sales_invoice', 'customer_invoice'].includes(doc.documentType)) {
    redirect('/sales/invoices');
  }

  const payments = await listDocumentPayments(doc.id).catch(() => []);

  return (
    <BookOneShell active="Sales Invoices" tenant={tenant}>
      <CommercialDocumentDetail
        doc={doc}
        listHref="/sales/invoices"
        listLabel="Invoices"
        printHref={`/sales/invoices/${doc.id}/print`}
        canWrite={jobCanWrite(tenant, 'Sales Invoices')}
        payHref={
          jobCanWrite(tenant, 'Receive Payments') && doc.balanceDue > 0.005 && doc.transactionId
            ? `/sales/payments/new?documentId=${doc.id}`
            : null
        }
        payLabel="Receive payment"
        extraPanel={
          hireLines.length > 0 || payments.length > 0 ? (
            <div className="set-stack">
              <DocumentPayments payments={payments} partyName={doc.partyName} />
              {hireLines.length > 0 ? <RentalOpsPanel rows={hireLines} title="Event hire" compact /> : null}
            </div>
          ) : null
        }
      />
    </BookOneShell>
  );
}
