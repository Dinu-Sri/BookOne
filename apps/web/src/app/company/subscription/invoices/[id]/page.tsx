import { notFound, redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { PlatformInvoiceView } from '@/components/billing/platform-invoice-view';
import { PrintButton } from '@/components/billing/print-button';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { FormBackLink } from '@/components/ui/form-shell';
import { isPlatformAdmin } from '@/lib/platform-admin';
import { billingCompanyProfile, invoiceSettings, platformInvoice } from '@/lib/platform-invoices';

export const metadata = { title: 'BookOne invoice' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Settings → Subscription → a BookOne invoice (P0c): the company's own invoice from BookOne, printable, with how to pay.
 * Opens in a read-only or suspended company too (billing stays open). Owners and admins; only the company's own.
 */
export default async function CompanyInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/company/subscription');
  }
  if (tenant.userRole !== 'owner' && tenant.userRole !== 'admin' && !isPlatformAdmin(tenant)) redirect('/?denied=1');
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const invoice = await platformInvoice(id);
  if (!invoice || invoice.tenantId !== tenant.id) notFound();
  const [seller, settings] = await Promise.all([billingCompanyProfile(invoice.billingTenantId), invoiceSettings()]);

  return (
    <BookOneShell active="Subscription" tenant={tenant}>
      <div className="workspace ux-page">
        <div className="billing-invoice-actions">
          <FormBackLink href="/company/subscription" parent="Subscription" />
        </div>
        <header className="ux-head billing-invoice-actions">
          <div className="ux-head-text">
            <h1 className="page-title">Invoice {invoice.documentNumber}</h1>
            <p>Your invoice from BookOne. Print it, or save it as a PDF from the print window.</p>
          </div>
          <PrintButton />
        </header>
        <PlatformInvoiceView invoice={invoice} seller={seller} howToPay={settings.howToPay} />
      </div>
    </BookOneShell>
  );
}
