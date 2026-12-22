import { redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { TicketForm } from '@/components/support/ticket-form';
import { companyLinks } from '@/lib/support-links';

export const metadata = { title: 'New ticket' };
export const dynamic = 'force-dynamic';

export default async function NewTicketPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  let tenant: Awaited<ReturnType<typeof getTenantInfo>>;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/help/new');
  }
  if (tenant.externalAccess) redirect('/?denied=1');
  const { from } = await searchParams;
  const partner = (await companyLinks(tenant.id)).find((l) => l.status === 'active');
  return (
    <BookOneShell active="Get help" tenant={tenant}>
      <div className="workspace ux-page">
        <TicketForm side="company" base="/help" page={from?.startsWith('/') ? from : undefined} partnerName={partner?.partnerName ?? null} />
      </div>
    </BookOneShell>
  );
}
