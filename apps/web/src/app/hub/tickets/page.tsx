import Link from 'next/link';
import { redirect } from 'next/navigation';
import { hubCan } from '@bookone/partners';
import { QualityPanel } from '@/components/support/quality-panel';
import { TicketTable } from '@/components/support/ticket-list';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { hubContext } from '@/lib/partner-hub-session';
import { answeredCompanies } from '@/lib/reseller-work';
import { partnerQuality } from '@/lib/support-share';
import { listTickets } from '@/lib/support-tickets';
import { partnerViewer } from '@/lib/support-viewer';

export const metadata = { title: 'Tickets · Partner Hub' };
export const dynamic = 'force-dynamic';

/** Partner Hub → Tickets (docs/PARTNER_PROGRAMME_DESIGN.md 10.3, 10.4): the tickets of the companies this partner supports, and its service levels. */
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
  const [tickets, companies] = viewer ? await Promise.all([listTickets(viewer), answeredCompanies(viewer.partnerId)]) : [[], []];
  const supports = companies.length > 0;
  const finished = (s: string) => s === 'resolved' || s === 'closed';
  const mine = tickets.filter((t) => !finished(t.status) && (t.handler === 'partner' || t.status === 'waiting_partner'));
  const bookone = tickets.filter((t) => !finished(t.status) && t.handler === 'bookone' && t.status !== 'waiting_partner');
  const done = tickets.filter((t) => finished(t.status));
  const quality = supports ? await partnerQuality(ctx.current.partnerId) : null;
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
            <span className="muted-line">{why || 'From the companies you support or bill, the nearest time to keep first'}</span>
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
          ...(quality ? [{ id: 'quality', label: 'Quality', ...(quality.reviews[0] && quality.reviews[0].outcome !== 'ok' ? { count: 1, tone: 'warning' as const } : {}) }] : []),
        ]}
        panels={{
          mine: list(mine, 'Tickets for you', supports ? 'Nothing waits for you.' : 'No company’s tickets come to you yet. They do once you support a company, or bill one that lets you manage it.'),
          bookone: list(bookone, 'Tickets with BookOne', 'Nothing is with BookOne.'),
          done: list(done, 'Resolved tickets', 'Nothing yet.'),
          ...(quality ? { quality: <QualityPanel quality={quality} canSeeMoney={hubCan(ctx.current.hubRole, 'money')} /> } : {}),
        }}
      />
    </div>
  );
}
