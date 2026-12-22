import { notFound, redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { TicketView } from '@/components/support/ticket-view';
import { isPlatformAdmin } from '@/lib/platform-admin';
import { ticketDetail } from '@/lib/support-tickets';
import { operatorViewer } from '@/lib/support-viewer';

export const metadata = { title: 'Ticket · Control Room' };
export const dynamic = 'force-dynamic';

export default async function ControlRoomTicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let tenant: Awaited<ReturnType<typeof getTenantInfo>>;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/control-room/support');
  }
  if (!isPlatformAdmin(tenant)) redirect('/');
  const ticket = await ticketDetail(id, await operatorViewer());
  if (!ticket) notFound();
  return (
    <BookOneShell active="Support" tenant={tenant}>
      <div className="workspace ux-page">
        <TicketView ticket={ticket} side="bookone" backHref="/control-room/support" />
      </div>
    </BookOneShell>
  );
}
