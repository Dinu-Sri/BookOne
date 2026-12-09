import Link from 'next/link';
import { redirect } from 'next/navigation';
import { listStocktakes } from '@/app/actions/stocktakes';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';
import { STOCKTAKE_STATE_LABELS, STOCKTAKE_STATE_TONE as STATE_TONE, STOCKTAKE_TYPE_LABELS } from '@/lib/stocktake';

export const metadata = { title: 'Stocktakes · BookOne' };

type Tab = 'open' | 'awaiting_posting' | 'closed' | 'cancelled';
const TABS: { key: Tab; label: string; empty: string }[] = [
  { key: 'open', label: 'Open', empty: 'No count is running. Start a stocktake to count a location.' },
  { key: 'awaiting_posting', label: 'Awaiting posting', empty: 'No differences are waiting for posting.' },
  { key: 'closed', label: 'Closed', empty: 'No stocktake has been closed yet.' },
  { key: 'cancelled', label: 'Cancelled', empty: 'No stocktake was cancelled.' },
];

export default async function StocktakesPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: raw } = await searchParams;
  const tab: Tab = TABS.some((t) => t.key === raw) ? (raw as Tab) : 'open';
  let tenant;
  let all;
  try {
    [tenant, all] = await Promise.all([getTenantInfo(), listStocktakes()]);
  } catch {
    redirect('/login?from=/inventory/stocktakes');
  }
  await assertScreenAccess('/inventory/stocktakes', 'read');
  const canWrite = jobCanWrite(tenant, 'Stocktakes');
  const rows = all.filter((r) => (tab === 'open' ? r.state === 'counting' || r.state === 'in_review' : r.state === tab));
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
                </Link>
              ))}
            </nav>
            <section className="ux-card" aria-label={current.label}>
              {rows.length === 0 ? (
                <p className="ux-empty">{current.empty}</p>
              ) : (
                <div className="table-wrap">
                  <table className="table stk-table">
                    <thead>
                      <tr>
                        <th>Reference</th>
                        <th>Location</th>
                        <th>Count</th>
                        <th>Count date</th>
                        <th className="num">Lines</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.id}>
                          <td>
                            <Link href={`/inventory/stocktakes/${r.id}`}>
                              <strong>{r.reference}</strong>
                            </Link>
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
                    </tbody>
                  </table>
                </div>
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
