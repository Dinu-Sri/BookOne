import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { TicketTable } from '@/components/support/ticket-list';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { companyLinks } from '@/lib/support-links';
import { listTickets } from '@/lib/support-tickets';
import { companyViewer } from '@/lib/support-viewer';

export const metadata = { title: 'Get help' };
export const dynamic = 'force-dynamic';

/** Get help (docs/PARTNER_PROGRAMME_DESIGN.md 10.4): the person's tickets; owners and admins see the whole company's. */
export default async function HelpPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  let tenant: Awaited<ReturnType<typeof getTenantInfo>>;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/help');
  }
  // A partner's or BookOne's person in the books works on tickets from the Hub or Control Room.
  if (tenant.externalAccess) redirect('/?denied=1');
  const v = await companyViewer();
  const [tickets, links] = await Promise.all([listTickets(v), companyLinks(v.tenantId)]);
  const partner = links.find((l) => l.status === 'active')?.partnerName;
  const { from } = await searchParams;
  const open = tickets.filter((t) => !['resolved', 'closed'].includes(t.status));
  const done = tickets.filter((t) => ['resolved', 'closed'].includes(t.status));
  const waiting = open.filter((t) => t.status === 'waiting_customer').length;
  const list = (rows: typeof tickets, title: string, none: string) => (
    <section className="ux-card" aria-label={title}>
      <div className="ux-card-body">{rows.length ? <TicketTable rows={rows} side="company" base="/help" /> : <p className="muted-line">{none}</p>}</div>
    </section>
  );
  return (
    <BookOneShell active="Get help" tenant={tenant}>
      <div className="workspace ux-page">
        <h1 className="sr-only">Get help</h1>
        <ScreenTabs
          label="Get help"
          head={
            <div className="screen-head">
              <strong>{partner ? `${partner} helps you with BookOne` : 'BookOne support helps you'}</strong>
              <span className="muted-line">
                Many answers are in the{' '}
                <a href="/docs" target="_blank" rel="noopener noreferrer">
                  guides
                </a>
                .
              </span>
            </div>
          }
          actions={
            <Link className="button primary" href={`/help/new${from && from.startsWith('/') ? `?from=${encodeURIComponent(from.slice(0, 200))}` : ''}`}>
              New ticket
            </Link>
          }
          tabs={[
            { id: 'open', label: 'Open', count: open.length || undefined, tone: waiting ? 'warning' : undefined },
            { id: 'done', label: 'Resolved', count: done.length || undefined },
          ]}
          panels={{ open: list(open, 'Open tickets', 'No open tickets. Press New ticket when something is not clear or not working.'), done: list(done, 'Resolved tickets', 'Nothing yet.') }}
        />
      </div>
    </BookOneShell>
  );
}
