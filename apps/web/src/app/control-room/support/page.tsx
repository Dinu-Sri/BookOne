import { redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { EmergencyPanel, HoursPanel, ServiceLevels } from '@/components/support/control-support';
import { TicketTable } from '@/components/support/ticket-list';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { emergencyCompanies, listEmergency } from '@/lib/emergency-access';
import { isPlatformAdmin } from '@/lib/platform-admin';
import { latestReviews } from '@/lib/support-share';
import { listTickets, serviceLevels, supportSettings } from '@/lib/support-tickets';
import { operatorViewer } from '@/lib/support-viewer';

export const metadata = { title: 'Support · Control Room' };
export const dynamic = 'force-dynamic';

/** Control Room → Support (docs/PARTNER_PROGRAMME_DESIGN.md 8.6, 10.4, 10.5, 16.3): BookOne's queue, the partners', emergency access. */
export default async function ControlRoomSupportPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  let tenant: Awaited<ReturnType<typeof getTenantInfo>>;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/control-room/support');
  }
  if (!isPlatformAdmin(tenant)) redirect('/');
  const me = await operatorViewer();
  const [tickets, levels, emergency, companies, settings, reviews] = await Promise.all([listTickets(me), serviceLevels(), listEmergency(), emergencyCompanies(), supportSettings(), latestReviews()]);
  const finished = (s: string) => s === 'resolved' || s === 'closed';
  const ours = tickets.filter((t) => !finished(t.status) && t.handler === 'bookone');
  const partners = tickets.filter((t) => !finished(t.status) && t.handler === 'partner');
  const done = tickets.filter((t) => finished(t.status));
  const toDecide = emergency.filter((e) => e.status === 'requested').length;
  const late = ours.filter((t) => t.overdue).length;
  const { tab } = await searchParams;
  const list = (rows: typeof tickets, title: string, none: string) => (
    <section className="ux-card" aria-label={title}>
      <div className="ux-card-body">{rows.length ? <TicketTable rows={rows} side="bookone" base="/control-room/support" /> : <p className="muted-line">{none}</p>}</div>
    </section>
  );
  return (
    <BookOneShell active="Support" tenant={tenant}>
      <div className="workspace ux-page">
        <h1 className="sr-only">Support</h1>
        <ScreenTabs
          label="Support"
          initial={tab}
          tabs={[
            { id: 'ours', label: 'For BookOne', count: ours.length || undefined, tone: late ? 'danger' : undefined },
            { id: 'partners', label: 'With partners', count: partners.length || undefined, tone: partners.some((t) => t.overdue) ? 'warning' : undefined },
            { id: 'done', label: 'Resolved', count: done.length || undefined },
            { id: 'levels', label: 'Service levels' },
            { id: 'emergency', label: 'Emergency access', count: toDecide || undefined, tone: toDecide ? 'warning' : undefined },
            { id: 'hours', label: 'Hours' },
          ]}
          panels={{
            ours: list(ours, 'Tickets for BookOne', 'Nothing waits for BookOne.'),
            partners: list(partners, 'Tickets with partners', 'No partner has an open ticket.'),
            done: list(done, 'Resolved tickets', 'Nothing yet.'),
            levels: <ServiceLevels rows={levels} reviews={reviews} />,
            emergency: <EmergencyPanel rows={emergency} companies={companies} me={me.userId} />,
            hours: <HoursPanel settings={settings} />,
          }}
        />
      </div>
    </BookOneShell>
  );
}
