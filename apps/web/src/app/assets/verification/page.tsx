import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getVerificationOverview } from '@/app/actions/asset-verification';
import { getTenantInfo } from '@/app/actions/workspace';
import { ROUND_TONE } from '@/components/assets/verification-forms';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { PagedTable } from '@/components/ui/paged-table';
import { assertScreenAccess } from '@/lib/access';
import { STATUS_LABEL } from '@/lib/asset-verification';

export const metadata = { title: 'Asset verification' };

type Tab = 'open' | 'closed' | 'cancelled' | 'due';
const TABS: { key: Tab; label: string; empty: string }[] = [
  { key: 'open', label: 'In progress', empty: 'No round is running. Start a round to count the assets in a place.' },
  { key: 'closed', label: 'Closed', empty: 'No round has been closed yet.' },
  { key: 'cancelled', label: 'Cancelled', empty: 'No round was cancelled.' },
  { key: 'due', label: 'Due', empty: 'No asset is due for verification.' },
];

const colomboToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo' }).format(new Date());

export default async function AssetVerificationPage({ searchParams }: { searchParams: Promise<{ tab?: string; all?: string }> }) {
  const { tab: raw, all: showAll } = await searchParams;
  const tab: Tab = TABS.some((t) => t.key === raw) ? (raw as Tab) : 'open';
  let tenant;
  let data;
  try {
    [tenant, data] = await Promise.all([getTenantInfo(), getVerificationOverview()]);
  } catch {
    redirect('/login?from=/assets/verification');
  }
  await assertScreenAccess('/assets', 'read');
  const today = colomboToday();
  const open = data.rounds.filter((r) => r.status === 'counting' || r.status === 'review');
  const due = data.assets.filter((a) => a.due);
  const late = open.filter((r) => r.overdue).length;
  const rounds = tab === 'open' ? open : data.rounds.filter((r) => r.status === tab);
  const dueRows = showAll ? data.assets : due;
  const current = TABS.find((t) => t.key === tab)!;

  return (
    <BookOneShell active="Asset verification" tenant={tenant}>
      <div className="workspace ux-page">
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">Asset verification</h1>
              <p>Count the assets in a place, review what was missing, moved or damaged, and close the round with a signature.</p>
            </div>
          </div>
          <div className="ux-head-actions">
            {data.access.canStart ? (
              <Link href="/assets/verification/new">
                <Button type="button" variant="primary">
                  Start a round
                </Button>
              </Link>
            ) : null}
          </div>
        </header>
        <div className="ux-split">
          <div className="ux-main">
            <nav className="ux-tabs" aria-label="Asset verification">
              {TABS.map((t) => (
                <Link key={t.key} href={`/assets/verification?tab=${t.key}`} aria-current={tab === t.key ? 'page' : undefined}>
                  {t.label}
                  {t.key === 'open' && open.length > 0 ? <span className={`ux-count${late ? ' is-danger' : ''}`}>{open.length}</span> : null}
                  {t.key === 'due' && due.length > 0 ? <span className="ux-count is-danger">{due.length}</span> : null}
                </Link>
              ))}
            </nav>
            <section className="ux-card" aria-label={current.label}>
              {tab === 'due' ? (
                <>
                  <div className="ux-card-head">
                    <h2>{showAll ? 'Every asset in use' : 'Due or overdue'}</h2>
                    <span>
                      {data.everyMonths > 0 ? `Every ${data.everyMonths} months · ` : 'Reminders are off · '}
                      <Link href={showAll ? '/assets/verification?tab=due' : '/assets/verification?tab=due&all=1'} className="pdh-quiet">
                        {showAll ? 'Show only due' : 'Show every asset'}
                      </Link>
                    </span>
                  </div>
                  {dueRows.length === 0 ? (
                    <p className="ux-empty">{data.everyMonths > 0 ? current.empty : 'Reminders are off. Set how often assets are verified in Asset Settings.'}</p>
                  ) : (
                    <PagedTable
                      className="table asset-table avr-table"
                      head={
                        <tr>
                          <th>Asset</th>
                          <th>Category</th>
                          <th>Where</th>
                          <th>Last verified</th>
                          <th>Next due</th>
                        </tr>
                      }
                      rows={dueRows.map((a) => (
                        <tr key={a.id}>
                          <td className="asset-wrap">
                            <Link href={`/assets/${a.id}`}>
                              <strong>{a.tag}</strong>
                            </Link>{' '}
                            {a.name}
                            {a.inRound ? <span className="asset-sub">Being counted in {a.inRound}</span> : null}
                          </td>
                          <td className="asset-wrap" data-label="Category">{a.category}</td>
                          <td className="asset-wrap" data-label="Where">{a.place ?? '—'}</td>
                          <td className="avr-nowrap" data-label="Last verified">{a.lastVerifiedOn ?? 'Never'}</td>
                          <td className="avr-nowrap" data-label="Next due">{a.nextDue ? a.due ? <Badge tone={a.nextDue < today ? 'danger' : 'warning'}>{a.nextDue}</Badge> : a.nextDue : '—'}</td>
                        </tr>
                      ))}
                    />
                  )}
                </>
              ) : rounds.length === 0 ? (
                <p className="ux-empty">{current.empty}</p>
              ) : (
                <PagedTable
                  className="table asset-table avr-table"
                  head={
                    <tr>
                      <th>Round</th>
                      <th>Covers</th>
                      <th>{tab === 'closed' ? 'Closed' : 'Deadline'}</th>
                      <th className="num">Counted</th>
                      <th className="num">Differences</th>
                      <th>Status</th>
                    </tr>
                  }
                  rows={rounds.map((r) => (
                    <tr key={r.id}>
                      <td className="asset-wrap">
                        <Link href={`/assets/verification/${r.id}`}>
                          <strong>{r.number}</strong>
                        </Link>{' '}
                        {r.name}
                        <span className="asset-sub">Started {r.startedOn}</span>
                      </td>
                      <td className="asset-wrap" data-label="Covers">{r.scope}</td>
                      <td className="avr-nowrap" data-label={tab === 'closed' ? 'Closed' : 'Deadline'}>
                        {tab === 'closed' ? r.closedOn : r.deadline ? r.overdue ? <Badge tone="danger">{r.deadline}</Badge> : r.deadline : '—'}
                      </td>
                      <td className="num" data-label="Counted">
                        {r.counted} of {r.total}
                      </td>
                      <td className="num" data-label="Differences">{r.differences}</td>
                      <td data-label="Status">
                        <Badge tone={ROUND_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge>
                      </td>
                    </tr>
                  ))}
                />
              )}
            </section>
          </div>
          <aside className="ux-guide" aria-label="How verification works">
            <h2>How it works</h2>
            <p>
              <strong>Start:</strong> choose the places and categories. The assets there are listed the moment the round starts.
            </p>
            <p>
              <strong>Count:</strong> scan each label or mark each asset found, somewhere else, damaged or not found, with photos. Then hand
              the round over for review.
            </p>
            <p>
              <strong>Review:</strong> decide each difference: update the location, mark under repair, keep looking or write off.
            </p>
            <p>
              <strong>Approve and close:</strong> someone who did not count signs. Write-offs and moves post then, in one step; nothing
              posts before.
            </p>
            <Link href="/docs/accounting/fixed-assets#8-verify-what-you-have" className="pdh-quiet">
              How asset verification works
            </Link>
          </aside>
        </div>
      </div>
    </BookOneShell>
  );
}
