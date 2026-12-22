import { redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { authUserIdForEmail, requireTenantContext } from '@bookone/auth';
import { OutboxList, PartnerSettingsForm, PartnersList, ShareStartForm, TermsPanel } from '@/components/control-room/partners-console';
import { AttributionsPanel, DisputesPanel } from '@/components/control-room/referrals-console';
import { PayoutsPanel } from '@/components/control-room/payouts-console';
import { AdjustmentsPanel, FraudReviewPanel } from '@/components/control-room/partner-review-console';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { Badge } from '@/components/ui/bookone-ui';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { listOutbox } from '@/lib/notify';
import { isPlatformAdmin } from '@/lib/platform-admin';
import { listPartnersForOperator, listTerms, partnerSettings } from '@/lib/partners';
import { listAttributions, listDisputes, manualAttributionChoices } from '@/lib/referrals';
import { listPayoutRuns, openHolds, payablePartners, payoutRunDetail, payoutSettings } from '@/lib/partner-payouts';
import { shareStart } from '@/lib/support-share';
import { adjustmentChoices, listAdjustments, listFraudFindings } from '@/lib/partner-review';

export const metadata = { title: 'Partners · Control Room' };
export const dynamic = 'force-dynamic';

/** Control Room → Partners (docs/PARTNER_PROGRAMME_DESIGN.md 7, 9.2, 16.3, 17): applications, partners, referral attributions
 * and disputes (9.3, 9.10), payouts (9.7), fraud review (9.8), adjustments (9.12), terms, emails, settings. */
export default async function ControlRoomPartnersPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/control-room/partners');
  }
  if (!isPlatformAdmin(tenant)) redirect('/');
  const [rows, terms, settings, outbox, attributions, disputes, choices, payable, runs, holds, payoutSet, findings, adjustments, adjustChoices, start] = await Promise.all([
    listPartnersForOperator(),
    listTerms(),
    partnerSettings(),
    listOutbox(),
    listAttributions(),
    listDisputes(),
    manualAttributionChoices(),
    payablePartners(),
    listPayoutRuns(),
    openHolds(),
    payoutSettings(),
    listFraudFindings(),
    listAdjustments(),
    adjustmentChoices(),
    shareStart(),
  ]);
  // The partners of the open run and the last ten runs (returned transfers are recorded from a paid run).
  const details = await Promise.all(runs.slice(0, 10).map((r) => payoutRunDetail(r.id)));
  const runLines = Object.fromEntries(details.filter((d) => d !== null).map((d) => [d.run.id, d.lines]));
  const toApprove = runs.filter((r) => r.status === 'draft' || r.status === 'checked').length;
  const user = await requireTenantContext();
  const me = (await authUserIdForEmail(user.email)) ?? `user:${user.id}`;
  const proposed = attributions.filter((a) => a.status === 'proposed').length;
  const openDisputes = disputes.filter((d) => d.status === 'open').length;
  const openFindings = findings.filter((f) => f.status === 'open').length;
  const waitingAdjustments = adjustments.filter((a) => a.status === 'proposed').length;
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
            { id: 'attributions', label: 'Attributions', count: proposed || undefined, tone: proposed ? 'warning' : undefined },
            { id: 'disputes', label: 'Disputes', count: openDisputes || undefined, tone: openDisputes ? 'warning' : undefined },
            { id: 'payouts', label: 'Payouts', count: toApprove || holds.length || undefined, tone: toApprove || holds.length ? 'warning' : undefined },
            { id: 'fraud', label: 'Fraud review', count: openFindings || undefined, tone: openFindings ? 'warning' : undefined },
            { id: 'adjustments', label: 'Adjustments', count: waitingAdjustments || undefined, tone: waitingAdjustments ? 'warning' : undefined },
            { id: 'terms', label: 'Terms' },
            { id: 'emails', label: 'Emails', count: failed || undefined, tone: failed ? 'warning' : undefined },
            { id: 'settings', label: 'Settings' },
          ]}
          panels={{
            review: <PartnersList rows={rows} waitingOnly />,
            partners: <PartnersList rows={rows} />,
            attributions: <AttributionsPanel rows={attributions} companies={choices.companies} partners={choices.partners} me={me} />,
            disputes: <DisputesPanel rows={disputes} />,
            payouts: <PayoutsPanel payable={payable} runs={runs} lines={runLines} holds={holds} settings={payoutSet} me={me} />,
            fraud: <FraudReviewPanel rows={findings} />,
            adjustments: <AdjustmentsPanel rows={adjustments} choices={adjustChoices} me={me} />,
            terms: <TermsPanel terms={terms} />,
            emails: <OutboxList rows={outbox} />,
            settings: (
              <div className="stack" style={{ gap: 16 }}>
                <PartnerSettingsForm settings={settings} />
                <ShareStartForm start={start} />
              </div>
            ),
          }}
        />
      </div>
    </BookOneShell>
  );
}
