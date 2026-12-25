import { notFound, redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { PlatformInvoiceView } from '@/components/billing/platform-invoice-view';
import { PrintButton } from '@/components/billing/print-button';
import { FormBackLink } from '@/components/ui/form-shell';
import { billingCompanyProfile } from '@/lib/platform-invoices';
import { feeInvoice, feeStatement } from '@/lib/service-fees';
import { isPlatformAdmin } from '@/lib/platform-admin';

export const metadata = { title: 'Fee statement · Control Room' };
export const dynamic = 'force-dynamic';

export default async function ControlRoomFeeStatementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let tenant: Awaited<ReturnType<typeof getTenantInfo>>;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/control-room/marketplace');
  }
  if (!isPlatformAdmin(tenant)) redirect('/');
  const s = await feeStatement(id);
  if (!s) notFound();
  const seller = await billingCompanyProfile(s.billingTenantId);
  return (
    <BookOneShell active="Marketplace" tenant={tenant}>
      <div className="workspace ux-page">
        <div className="billing-invoice-actions">
          <FormBackLink href="/control-room/marketplace#fees" parent="Marketplace" />
        </div>
        <header className="ux-head billing-invoice-actions">
          <div className="ux-head-text">
            <h1 className="page-title">Marketplace fees {s.documentNumber}</h1>
            <p>{s.partnerName}</p>
          </div>
          <PrintButton />
        </header>
        <PlatformInvoiceView invoice={feeInvoice(s)} seller={seller} howToPay={s.howToPay ?? ''} />
      </div>
    </BookOneShell>
  );
}
