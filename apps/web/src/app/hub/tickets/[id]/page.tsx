import { notFound, redirect } from 'next/navigation';
import { TicketView } from '@/components/support/ticket-view';
import { ticketDetail } from '@/lib/support-tickets';
import { partnerViewer } from '@/lib/support-viewer';

export const metadata = { title: 'Ticket · Partner Hub' };
export const dynamic = 'force-dynamic';

export default async function HubTicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const viewer = await partnerViewer().catch(() => null);
  if (!viewer) redirect('/hub/tickets');
  const ticket = await ticketDetail(id, viewer);
  if (!ticket) notFound();
  return (
    <div className="hub-page">
      <TicketView ticket={ticket} side="partner" backHref="/hub/tickets" partnerId={viewer.partnerId} />
    </div>
  );
}
