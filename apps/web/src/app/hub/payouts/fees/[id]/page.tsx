import { notFound, redirect } from 'next/navigation';
import { hubCan } from '@bookone/partners';
import { PlatformInvoiceView } from '@/components/billing/platform-invoice-view';
import { PrintButton } from '@/components/billing/print-button';
import { FormBackLink } from '@/components/ui/form-shell';
import { hubContext } from '@/lib/partner-hub-session';
import { billingCompanyProfile } from '@/lib/platform-invoices';
import { feeInvoice, feeStatement } from '@/lib/service-fees';

export const metadata = { title: 'Marketplace fees · Partner Hub' };
export const dynamic = 'force-dynamic';

/** Partner Hub → Payouts → a marketplace fee statement (design 12.8): its orders, refunds and payments, to print. */
export default async function HubFeeStatementPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await hubContext();
  if (!ctx) redirect('/login?from=/hub/payouts');
  if (!ctx.current || !hubCan(ctx.current.hubRole, 'money')) redirect('/hub');
  const s = await feeStatement((await params).id, ctx.current.partnerId);
  if (!s) notFound();
  const seller = await billingCompanyProfile(s.billingTenantId);
  return (
    <div className="hub-page hub-statement">
      <div className="billing-invoice-actions">
        <FormBackLink href="/hub/payouts#fees" parent="Payouts" />
      </div>
      <header className="ux-head billing-invoice-actions">
        <div className="ux-head-text">
          <h1 className="page-title">Marketplace fees {s.documentNumber}</h1>
          <p>What you pay BookOne for orders that customers paid you. Print it, or save it as a PDF from the print window.</p>
        </div>
        <PrintButton />
      </header>
      <PlatformInvoiceView invoice={feeInvoice(s)} seller={seller} howToPay={s.howToPay ?? ''} />
    </div>
  );
}
