import { notFound, redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { TicketView } from '@/components/support/ticket-view';
import { ticketDetail } from '@/lib/support-tickets';
import { companyViewer } from '@/lib/support-viewer';

export const metadata = { title: 'Ticket' };
export const dynamic = 'force-dynamic';

export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let tenant: Awaited<ReturnType<typeof getTenantInfo>>;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/help');
  }
  if (tenant.externalAccess) redirect('/?denied=1');
  const ticket = await ticketDetail(id, await companyViewer());
  if (!ticket) notFound();
  return (
    <BookOneShell active="Get help" tenant={tenant}>
      <div className="workspace ux-page">
        <TicketView ticket={ticket} side="company" backHref="/help" />
      </div>
    </BookOneShell>
  );
}
