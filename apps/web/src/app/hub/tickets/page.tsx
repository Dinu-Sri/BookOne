import Link from 'next/link';
import { redirect } from 'next/navigation';
import { TicketTable } from '@/components/support/ticket-list';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { hubContext } from '@/lib/partner-hub-session';
import { partnerLinks } from '@/lib/support-links';
import { listTickets } from '@/lib/support-tickets';
import { partnerViewer } from '@/lib/support-viewer';

export const metadata = { title: 'Tickets · Partner Hub' };
export const dynamic = 'force-dynamic';

/** Partner Hub → Tickets (docs/PARTNER_PROGRAMME_DESIGN.md 10.4): the tickets of the companies this partner supports. */
export default async function HubTicketsPage() {
  const ctx = await hubContext();
  if (!ctx) redirect('/login?from=/hub/tickets');
  if (!ctx.current) redirect('/hub');
  let viewer: Awaited<ReturnType<typeof partnerViewer>> | null = null;
  let why = '';
  try {
    viewer = await partnerViewer();
  } catch (error) {
    why = error instanceof Error ? error.message : 'You cannot open tickets.';
  }
  const [tickets, links] = viewer ? await Promise.all([listTickets(viewer), partnerLinks(viewer.partnerId)]) : [[], []];
  const supports = links.some((l) => l.status === 'active');
  const finished = (s: string) => s === 'resolved' || s === 'closed';
  const mine = tickets.filter((t) => !finished(t.status) && (t.handler === 'partner' || t.status === 'waiting_partner'));
  const bookone = tickets.filter((t) => !finished(t.status) && t.handler === 'bookone' && t.status !== 'waiting_partner');
  const done = tickets.filter((t) => finished(t.status));
  const late = mine.some((t) => t.overdue);
  const list = (rows: typeof tickets, title: string, none: string) => (
    <section className="ux-card" aria-label={title}>
      <div className="ux-card-body">{rows.length ? <TicketTable rows={rows} side="partner" base="/hub/tickets" /> : <p className="muted-line">{none}</p>}</div>
    </section>
  );
  return (
    <div className="hub-page">
      <ScreenTabs
        label="Tickets"
        head={
          <div className="screen-head hub-screen-head">
            <strong>Tickets</strong>
            <span className="muted-line">{why || 'From the companies you support, the nearest time to keep first'}</span>
          </div>
        }
        actions={
          supports ? (
            <Link className="button primary" href="/hub/tickets/new">
              New ticket
            </Link>
          ) : null
        }
        tabs={[
          { id: 'mine', label: 'For you', count: mine.length || undefined, tone: late ? 'danger' : undefined },
          { id: 'bookone', label: 'With BookOne', count: bookone.length || undefined },
          { id: 'done', label: 'Resolved', count: done.length || undefined },
        ]}
        panels={{
          mine: list(mine, 'Tickets for you', supports ? 'Nothing waits for you.' : 'You support no company yet. Apply in Profile → Support, then invite a company in Clients.'),
          bookone: list(bookone, 'Tickets with BookOne', 'Nothing is with BookOne.'),
          done: list(done, 'Resolved tickets', 'Nothing yet.'),
        }}
      />
    </div>
  );
}
