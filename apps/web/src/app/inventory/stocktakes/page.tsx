import Link from 'next/link';
import { redirect } from 'next/navigation';
import { listStocktakeSchedules } from '@/app/actions/stocktake-schedules';
import { listStocktakes } from '@/app/actions/stocktakes';
import { ScheduleTable } from '@/components/inventory/stocktake-schedule-forms';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { PagedTable } from '@/components/ui/paged-table';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';
import { STOCKTAKE_STATE_LABELS, STOCKTAKE_STATE_TONE as STATE_TONE, STOCKTAKE_TYPE_LABELS } from '@/lib/stocktake';

export const metadata = { title: 'Stocktakes' };

type Tab = 'open' | 'awaiting_posting' | 'closed' | 'cancelled' | 'scheduled';
const TABS: { key: Tab; label: string; empty: string }[] = [
  { key: 'open', label: 'Open', empty: 'No count is running. Start a stocktake to count a location.' },
  { key: 'awaiting_posting', label: 'Awaiting posting', empty: 'No differences are waiting for posting.' },
  { key: 'closed', label: 'Finished', empty: 'No stocktake has been closed or posted yet.' },
  { key: 'cancelled', label: 'Cancelled', empty: 'No stocktake was cancelled.' },
  { key: 'scheduled', label: 'Scheduled', empty: 'No count is scheduled. Schedule counts to be reminded when one is due.' },
];

const colomboToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo' }).format(new Date());

export default async function StocktakesPage({ searchParams }: { searchParams: Promise<{ tab?: string; campaign?: string }> }) {
  const { tab: raw, campaign: campaignId } = await searchParams;
  const tab: Tab = TABS.some((t) => t.key === raw) ? (raw as Tab) : 'open';
  let tenant;
  let all;
  let schedules;
  try {
    [tenant, all, schedules] = await Promise.all([getTenantInfo(), listStocktakes(), listStocktakeSchedules()]);
  } catch {
    redirect('/login?from=/inventory/stocktakes');
  }
  const today = colomboToday();
  const overdue = schedules.filter((s) => s.due === 'overdue').length;
  const dueNow = schedules.filter((s) => s.due === 'overdue' || s.due === 'due' || s.due === 'soon').length;
  // A campaign (several places counted together) shows its counts in every state, in one list.
  const campaign = campaignId ? (all.find((r) => r.campaign?.id === campaignId)?.campaign ?? null) : null;
  await assertScreenAccess('/inventory/stocktakes', 'read');
  const canWrite = jobCanWrite(tenant, 'Stocktakes');
  // Finished: closed (matched), posted, and posted then undone.
  const rows = campaign ? all.filter((r) => r.campaign?.id === campaign.id) : all.filter((r) =>
    tab === 'open' ? r.state === 'counting' || r.state === 'in_review' : tab === 'closed' ? ['closed', 'posted', 'reversed'].includes(r.state) : r.state === tab,
  );
  const counting = all.filter((r) => r.state === 'counting');
  const current = TABS.find((t) => t.key === tab)!;

  return (
    <BookOneShell active="Stocktakes" tenant={tenant}>
      <div className="workspace ux-page">
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">Stocktakes</h1>
              <p>Count what is on the shelf and compare it with the books. While a location is counted, its stock does not move.</p>
            </div>
          </div>
          <div className="ux-head-actions">
            {canWrite ? (
              <Link href="/inventory/stocktakes/schedules/new">
                <Button type="button" variant="secondary">
                  Schedule counts
                </Button>
              </Link>
            ) : null}
            {canWrite ? (
              <Link href="/inventory/stocktakes/new">
                <Button type="button" variant="primary">
                  Start stocktake
                </Button>
              </Link>
            ) : null}
          </div>
        </header>
        <div className="ux-split">
          <div className="ux-main">
            <nav className="ux-tabs" aria-label="Stocktakes">
              {TABS.map((t) => (
                <Link key={t.key} href={`/inventory/stocktakes?tab=${t.key}`} aria-current={tab === t.key ? 'page' : undefined}>
                  {t.label}
                  {t.key === 'open' && counting.length > 0 ? <span className="ux-count">{counting.length}</span> : null}
                  {t.key === 'scheduled' && dueNow > 0 ? <span className={`ux-count${overdue ? ' is-danger' : ''}`}>{dueNow}</span> : null}
                </Link>
              ))}
            </nav>
            {campaign ? (
              <div className="stk-campaign-strip" role="status">
                <span>
                  <strong>{campaign.reference}</strong> {campaign.name !== campaign.reference ? `· ${campaign.name}` : ''} · {rows.length} locations ·{' '}
                  {rows.filter((r) => ['closed', 'posted', 'reversed', 'cancelled'].includes(r.state)).length} finished
                </span>
                <Link href="/inventory/stocktakes" className="pdh-quiet">
                  Show all stocktakes
                </Link>
              </div>
            ) : null}
            <section className="ux-card" aria-label={campaign ? campaign.reference : current.label}>
              {!campaign && tab === 'scheduled' ? (
                schedules.length === 0 ? (
                  <p className="ux-empty">{current.empty}</p>
                ) : (
                  <ScheduleTable schedules={schedules} canWrite={canWrite} today={today} />
                )
              ) : rows.length === 0 ? (
                <p className="ux-empty">{current.empty}</p>
              ) : (
                <PagedTable
                  className="table stk-table"
                  head={
                    <tr>
                      <th>Reference</th>
                      <th>Location</th>
                      <th>Count</th>
                      <th>Count date</th>
                      <th className="num">Lines</th>
                      <th>Status</th>
                    </tr>
                  }
                  rows={rows.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <Link href={`/inventory/stocktakes/${r.id}`}>
                          <strong>{r.reference}</strong>
                        </Link>
                        {r.campaign && !campaign ? (
                          <Link href={`/inventory/stocktakes?campaign=${r.campaign.id}`} className="stk-sku">
                            {r.campaign.reference}
                          </Link>
                        ) : null}
                      </td>
                      <td>{r.locationName}</td>
                      <td>{STOCKTAKE_TYPE_LABELS[r.countType] ?? r.countType}</td>
                      <td className="stk-nowrap">{r.accountingDate}</td>
                      <td className="num">{r.lines}</td>
                      <td>
                        <Badge tone={STATE_TONE[r.state] ?? 'neutral'}>{STOCKTAKE_STATE_LABELS[r.state] ?? r.state}</Badge>
                      </td>
                    </tr>
                  ))}
                />
              )}
            </section>
          </div>
          <aside className="ux-guide" aria-label="How a stocktake works">
            <h2>How it works</h2>
            <p>
              <strong>Counting:</strong> sales, receipts, transfers and adjustments at the location wait until counting finishes. Other
              locations carry on.
            </p>
            <p>
              <strong>Blind count:</strong> people who only count see the items, not the quantity the books expect.
            </p>
            <p>
              <strong>Review:</strong> compare counted with expected, recount lines that look wrong, then close the stocktake or hand the
              differences over for posting.
            </p>
            <p>
              <strong>Scheduled counts:</strong> repeat a count every week, month, quarter or year, for one place or several together. It
              shows under Scheduled and on the dashboard when it is due.
            </p>
            {counting.length ? (
              <p>
                <strong>Counting now:</strong> {counting.map((c) => `${c.locationName} (${c.reference})`).join(', ')}.
              </p>
            ) : null}
            <Link href="/docs/inventory/stocktake" className="pdh-quiet">
              How stocktakes work
            </Link>
          </aside>
        </div>
      </div>
    </BookOneShell>
  );
}
