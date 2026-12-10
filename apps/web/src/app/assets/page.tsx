import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getAssetSetup, listAssets } from '@/app/actions/assets';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2 } from '@/components/module/list-page';
import { Badge } from '@/components/ui/bookone-ui';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'Fixed assets · BookOne' };

const VIEWS = [
  { key: 'active', label: 'In use' },
  { key: 'disposed', label: 'Disposed' },
  { key: 'all', label: 'All' },
] as const;

export default async function AssetsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view: raw } = await searchParams;
  let tenant;
  let register;
  let setup;
  try {
    [tenant, register, setup] = await Promise.all([getTenantInfo(), listAssets(), getAssetSetup()]);
  } catch {
    redirect('/login?from=/assets');
  }
  await assertScreenAccess('/assets', 'read');
  const moduleOn = Boolean(tenant.modules?.assets);
  const canWrite = moduleOn && jobCanWrite(tenant, 'Fixed assets');
  const view = VIEWS.find((v) => v.key === raw)?.key ?? 'active';
  const rows = register.assets.filter((a) => view === 'all' || a.status === view);
  const inUse = register.assets.filter((a) => a.status === 'active');
  const sum = (pick: (a: (typeof inUse)[number]) => number) => Math.round(inUse.reduce((s, a) => s + pick(a), 0) * 100) / 100;

  return (
    <BookOneShell active="Fixed assets" tenant={tenant}>
      <div className="workspace ux-page">
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">Fixed assets</h1>
              <p>What the company owns and keeps: furniture, vehicles, machines, buildings and software. Depreciate them each month and record when they leave.</p>
            </div>
          </div>
          <div className="ux-head-actions">
            <Link href="/assets/categories" className="pdh-quiet">
              Categories
            </Link>
            {canWrite && setup.categories.length ? (
              <Link href="/assets/new?opening=1" className="pdh-quiet">
                Add an asset owned before BookOne
              </Link>
            ) : null}
            {canWrite && register.nextMonth ? (
              <Link href={`/assets/depreciation?month=${register.nextMonth}`} className="button primary">
                Run depreciation for {register.nextMonth}
              </Link>
            ) : null}
          </div>
        </header>
        {!moduleOn ? (
          <p className="asset-note" role="status">
            Fixed assets is off for this company, so the register is view-only. BookOne support turns it on under Control room → Modules.
          </p>
        ) : null}
        <div className="ux-split">
          <div className="ux-main">
            {register.toAdd.length ? (
              <section className="ux-card" aria-label="Purchases to add to the register">
                <div className="ux-card-head">
                  <h2>Bought, not yet in the register</h2>
                  <span>Purchases posted to an asset cost account</span>
                </div>
                <div className="table-wrap">
                  <table className="table asset-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Purchase</th>
                        <th>Account</th>
                        <th className="num">Not yet added</th>
                        <th aria-label="Action" />
                      </tr>
                    </thead>
                    <tbody>
                      {register.toAdd.map((p) => (
                        <tr key={`${p.transactionId}:${p.accountId}`}>
                          <td>{p.date}</td>
                          <td className="asset-wrap">{[p.document, p.party].filter(Boolean).join(' · ') || p.description || 'Entry'}</td>
                          <td>
                            {p.accountCode} {p.accountName}
                          </td>
                          <td className="num">{formatLKR2(p.left)}</td>
                          <td className="asset-act">{canWrite ? <Link href={`/assets/new?tx=${p.transactionId}&account=${p.accountCode}`}>Add asset</Link> : null}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}
            <nav className="ux-tabs" aria-label="Assets">
              {VIEWS.map((v) => (
                <Link key={v.key} href={`/assets?view=${v.key}`} aria-current={v.key === view ? 'page' : undefined}>
                  {v.label}
                </Link>
              ))}
            </nav>
            <section className="ux-card" aria-label="Asset register">
              {rows.length === 0 ? (
                <p className="ux-empty">
                  {setup.categories.length === 0
                    ? 'No categories yet. Add a category with its accounts under Categories; bills posted to its cost account then appear here to add.'
                    : view === 'disposed'
                      ? 'No disposed assets.'
                      : 'No assets yet. Post a bill or cash purchase to an asset cost account and add it here, or add an asset owned before BookOne.'}
                </p>
              ) : (
                <div className="table-wrap">
                  <table className="table asset-table">
                    <thead>
                      <tr>
                        <th>Tag</th>
                        <th>Name</th>
                        <th>Category</th>
                        <th>Bought</th>
                        <th className="num">Units</th>
                        <th className="num">Cost</th>
                        <th className="num">Depreciation</th>
                        <th className="num">Book value</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((a) => (
                        <tr key={a.id}>
                          <td>
                            <Link href={`/assets/${a.id}`}>
                              <strong>{a.tag}</strong>
                            </Link>
                          </td>
                          <td className="asset-wrap">{a.name}</td>
                          <td className="asset-wrap">{a.category}</td>
                          <td>{a.acquiredOn}</td>
                          <td className="num">{a.status === 'active' ? a.now.units : a.quantity}</td>
                          <td className="num">{formatLKR2(a.now.cost)}</td>
                          <td className="num">{formatLKR2(a.now.accumulated)}</td>
                          <td className="num">{formatLKR2(a.now.bookValue)}</td>
                          <td>{a.status === 'active' ? <Badge tone="success">In use</Badge> : <Badge tone="neutral">Disposed {a.disposedOn}</Badge>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
          <aside className="ux-guide" aria-label="Assets at a glance">
            <h2>In use</h2>
            <dl className="ux-statement asset-glance">
              <div>
                <dt>Assets </dt>
                <dd>{inUse.length}</dd>
              </div>
              <div>
                <dt>Cost </dt>
                <dd>{formatLKR2(sum((a) => a.now.cost))}</dd>
              </div>
              <div>
                <dt>Depreciation to date </dt>
                <dd>{formatLKR2(sum((a) => a.now.accumulated))}</dd>
              </div>
              <div className="is-total">
                <dt>Book value </dt>
                <dd>{formatLKR2(sum((a) => a.now.bookValue))}</dd>
              </div>
            </dl>
            <p>
              {register.nextMonth
                ? `Depreciation for ${register.nextMonth} is not posted yet. Months are posted in order; a month can only be closed once it is posted.`
                : 'Depreciation is up to date.'}
            </p>
          </aside>
        </div>
      </div>
    </BookOneShell>
  );
}
