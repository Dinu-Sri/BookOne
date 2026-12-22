import { notFound, redirect } from 'next/navigation';
import { PlatformInvoiceView } from '@/components/billing/platform-invoice-view';
import { PrintButton } from '@/components/billing/print-button';
import { FormBackLink } from '@/components/ui/form-shell';
import { hubContext } from '@/lib/partner-hub-session';
import { billingCompanyProfile, invoiceSettings } from '@/lib/platform-invoices';
import { resellerInvoice } from '@/lib/reseller-invoices';
import { hubCan } from '@bookone/partners';

export const metadata = { title: 'Wholesale invoice · Partner Hub' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Partner Hub → Payouts → a wholesale invoice (design 11.4, 11.9): its lines, payments and credits, to print. */
export default async function HubWholesaleInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await hubContext();
  if (!ctx) redirect('/login?from=/hub/payouts');
  if (!ctx.current || !hubCan(ctx.current.hubRole, 'money')) redirect('/hub');
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const invoice = await resellerInvoice(id);
  if (!invoice || invoice.partnerId !== ctx.current.partnerId) notFound();
  const [seller, settings] = await Promise.all([billingCompanyProfile(invoice.billingTenantId), invoiceSettings()]);
  return (
    <div className="hub-page hub-statement">
      <div className="billing-invoice-actions">
        <FormBackLink href="/hub/payouts#wholesale" parent="Payouts" />
      </div>
      <header className="ux-head billing-invoice-actions">
        <div className="ux-head-text">
          <h1 className="page-title">Invoice {invoice.documentNumber}</h1>
          <p>What you pay BookOne for your clients. Print it, or save it as a PDF from the print window.</p>
        </div>
        <PrintButton />
      </header>
      <PlatformInvoiceView invoice={invoice} seller={seller} howToPay={settings.howToPay} />
    </div>
  );
}
