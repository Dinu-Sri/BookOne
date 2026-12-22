import { notFound, redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { PlatformInvoiceView } from '@/components/billing/platform-invoice-view';
import { PrintButton } from '@/components/billing/print-button';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { FormBackLink } from '@/components/ui/form-shell';
import { isPlatformAdmin } from '@/lib/platform-admin';
import { billingCompanyProfile, invoiceSettings } from '@/lib/platform-invoices';
import { resellerInvoice } from '@/lib/reseller-invoices';

export const metadata = { title: 'Wholesale invoice · Control Room' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Control Room → Billing → Resellers → an invoice (design 11.9): what the reseller receives, its payments and credits. */
export default async function ControlRoomWholesaleInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/control-room/billing');
  }
  if (!isPlatformAdmin(tenant)) redirect('/');
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const invoice = await resellerInvoice(id);
  if (!invoice) notFound();
  const [seller, settings] = await Promise.all([billingCompanyProfile(invoice.billingTenantId), invoiceSettings()]);

  return (
    <BookOneShell active="Billing" tenant={tenant}>
      <div className="workspace ux-page">
        <div className="billing-invoice-actions">
          <FormBackLink href="/control-room/billing#resellers" parent="Billing" />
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
