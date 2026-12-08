import { redirect } from 'next/navigation';
import { getCommercialDocument } from '@/app/actions/commercial-docs';
import { getSalesSettings } from '@/app/actions/sales-settings';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { CommercialDocumentDetail } from '@/components/purchase/commercial-document-detail';
import { SupplierRebateCard } from '@/components/purchase/supplier-rebate-card';
import { todayString } from '@/components/module/list-page';
import { jobCanWrite } from '@/lib/access';

export default async function PurchaseDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let tenant;
  let doc;
  let salesSettings;
  try {
    [tenant, doc, salesSettings] = await Promise.all([
      getTenantInfo(),
      getCommercialDocument(id),
      getSalesSettings().catch(() => ({ vatRegistered: false, vatRatePercent: 18 })),
    ]);
  } catch {
    redirect('/login');
  }
  if (!doc) redirect('/purchase/purchases');
  if (!['purchase', 'vendor_bill', 'import_purchase'].includes(doc.documentType)) {
    if (doc.documentType === 'import_purchase') {
      /* allow */
    } else if (doc.documentType === 'cash_purchase') {
      redirect(`/purchase/expenses/${id}`);
    } else {
      redirect('/purchase/purchases');
    }
  }

  const isImport = doc.documentType === 'import_purchase';
  const listHref = isImport ? '/purchase/import' : '/purchase/purchases';
  const listLabel = isImport ? 'Import purchases' : 'Purchases';

  return (
    <BookOneShell active={isImport ? 'Import Purchases' : 'Purchases'} tenant={tenant}>
      <CommercialDocumentDetail
        doc={doc}
        listHref={listHref}
        listLabel={listLabel}
        payHref={
          jobCanWrite(tenant, 'Pay Vendors') && doc.balanceDue > 0.005
            ? `/purchase/payments/new?documentId=${doc.id}`
            : null
        }
        printHref={`/purchase/print/${doc.id}`}
        returnFromBill
        vatRegistered={salesSettings.vatRegistered}
        vatRatePercent={salesSettings.vatRatePercent}
        canWrite={jobCanWrite(tenant, isImport ? 'Import Purchases' : 'Purchases')}
      />
      {jobCanWrite(tenant, isImport ? 'Import Purchases' : 'Purchases') && doc.balanceDue > 0.005 && !['draft', 'void', 'rejected', 'pending_approval'].includes(String(doc.status).toLowerCase()) ? (
        <div className="workspace">
          <SupplierRebateCard billId={doc.id} today={todayString()} />
        </div>
      ) : null}
    </BookOneShell>
  );
}
