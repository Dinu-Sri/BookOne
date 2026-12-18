import { notFound, redirect } from 'next/navigation';
import { getPlatformCompany } from '@/app/actions/platform';
import { getTenantInfo } from '@/app/actions/workspace';
import { isPlatformAdmin } from '@/lib/platform-admin';
import { subscriptionForTenant } from '@/lib/platform-billing';
import { listPlatformInvoices } from '@/lib/platform-invoices';
import { CompanyEditForm } from '@/components/control-room/company-form';
import { BookOneShell } from '@/components/layout/bookone-shell';

export default async function CompanyDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  let tenant;
  let company;
  let subscription: Awaited<ReturnType<typeof subscriptionForTenant>> = null;
  let invoices: Awaited<ReturnType<typeof listPlatformInvoices>> = [];
  try {
    tenant = await getTenantInfo();
    if (!isPlatformAdmin(tenant)) {
      redirect('/');
    }
    company = await getPlatformCompany(id);
    subscription = company ? await subscriptionForTenant(id) : null;
    invoices = subscription && subscription.tenantId === id ? await listPlatformInvoices({ tenantId: id }) : [];
  } catch {
    redirect('/login');
  }

  if (!company) notFound();

  return (
    <BookOneShell active="Companies" tenant={tenant}>
      <div className="workspace party-workspace">
        <CompanyEditForm company={company} subscription={subscription} invoices={invoices} />
      </div>
    </BookOneShell>
  );
}
