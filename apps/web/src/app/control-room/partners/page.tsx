import { redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { OutboxList, PartnerSettingsForm, PartnersList, TermsPanel } from '@/components/control-room/partners-console';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { Badge } from '@/components/ui/bookone-ui';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { listOutbox } from '@/lib/notify';
import { isPlatformAdmin } from '@/lib/platform-admin';
import { listPartnersForOperator, listTerms, partnerSettings } from '@/lib/partners';

export const metadata = { title: 'Partners · Control Room' };
export const dynamic = 'force-dynamic';

/** Control Room → Partners (docs/PARTNER_PROGRAMME_DESIGN.md 7, 9.2, 16.3, 17): applications, partners, terms, emails, settings. */
export default async function ControlRoomPartnersPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/control-room/partners');
  }
  if (!isPlatformAdmin(tenant)) redirect('/');
  const [rows, terms, settings, outbox] = await Promise.all([listPartnersForOperator(), listTerms(), partnerSettings(), listOutbox()]);
  const { tab } = await searchParams;
  const waiting = rows.filter(
    (r) => ['applied', 'needs_info'].includes(r.status) || r.roles.some((x) => x.status === 'applied') || r.waitingDocuments > 0 || r.waitingAccounts > 0,
  ).length;
  const active = rows.filter((r) => r.status === 'active').length;
  const failed = outbox.filter((o) => o.status === 'failed').length;
  return (
    <BookOneShell active="Partners" tenant={tenant}>
      <div className="workspace ux-page">
        <h1 className="sr-only">Partners</h1>
        <ScreenTabs
          label="Partners"
          initial={tab}
          head={
            <div className="screen-head">
              <p className="cr-billing-head">
                <span>
                  <Badge tone="success">{active} active</Badge> <Badge tone={waiting ? 'warning' : 'neutral'}>{waiting} to review</Badge>
                </span>
                <span className="muted-line">Applications {settings.applicationsOpen ? 'open' : 'closed'}</span>
              </p>
            </div>
          }
          tabs={[
            { id: 'review', label: 'To review', count: waiting || undefined, tone: waiting ? 'warning' : undefined },
            { id: 'partners', label: 'Partners', count: rows.length || undefined },
            { id: 'terms', label: 'Terms' },
            { id: 'emails', label: 'Emails', count: failed || undefined, tone: failed ? 'warning' : undefined },
            { id: 'settings', label: 'Settings' },
          ]}
          panels={{
            review: <PartnersList rows={rows} waitingOnly />,
            partners: <PartnersList rows={rows} />,
            terms: <TermsPanel terms={terms} />,
            emails: <OutboxList rows={outbox} />,
            settings: <PartnerSettingsForm settings={settings} />,
          }}
        />
      </div>
    </BookOneShell>
  );
}
