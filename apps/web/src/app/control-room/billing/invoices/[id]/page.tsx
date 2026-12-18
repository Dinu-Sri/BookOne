import { notFound, redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { PlatformInvoiceView } from '@/components/billing/platform-invoice-view';
import { PrintButton } from '@/components/billing/print-button';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { FormBackLink } from '@/components/ui/form-shell';
import { isPlatformAdmin } from '@/lib/platform-admin';
import { billingCompanyProfile, invoiceSettings, platformInvoice } from '@/lib/platform-invoices';

export const metadata = { title: 'BookOne invoice · Control Room' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Control Room → Billing → an invoice (P0c): what the customer receives, its payments and what dunning did. */
export default async function ControlRoomInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/control-room/billing');
  }
  if (!isPlatformAdmin(tenant)) redirect('/');
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const invoice = await platformInvoice(id);
  if (!invoice) notFound();
  const [seller, settings] = await Promise.all([billingCompanyProfile(invoice.billingTenantId), invoiceSettings()]);

  return (
    <BookOneShell active="Billing" tenant={tenant}>
      <div className="workspace ux-page">
        <div className="billing-invoice-actions">
          <FormBackLink href="/control-room/billing" parent="Billing" />
        </div>
        <header className="ux-head billing-invoice-actions">
          <div className="ux-head-text">
            <h1 className="page-title">Invoice {invoice.documentNumber}</h1>
            <p>
              {invoice.tenantName} · posted in {invoice.billingTenantName} as sales invoice {invoice.documentNumber}
            </p>
          </div>
          <PrintButton />
        </header>
        <PlatformInvoiceView invoice={invoice} seller={seller} howToPay={settings.howToPay} />
      </div>
    </BookOneShell>
  );
}
