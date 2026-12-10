import Link from 'next/link';
import { redirect } from 'next/navigation';
import { listDisposals } from '@/app/actions/assets';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2 } from '@/components/module/list-page';
import { DISPOSAL_WORDS } from '@/lib/assets';
import { assertScreenAccess } from '@/lib/access';

export const metadata = { title: 'Asset disposals · BookOne' };

export default async function AssetDisposalsPage() {
  let tenant;
  let disposals: Awaited<ReturnType<typeof listDisposals>>;
  try {
    [tenant, disposals] = await Promise.all([getTenantInfo(), listDisposals()]);
  } catch {
    redirect('/login?from=/assets/disposals');
  }
  await assertScreenAccess('/assets', 'read');
  const total = (pick: (d: (typeof disposals)[number]) => number) => Math.round(disposals.reduce((s, d) => s + pick(d), 0) * 100) / 100;
  const gains = total((d) => Math.max(d.gain, 0));
  const losses = total((d) => Math.min(d.gain, 0));

  return (
    <BookOneShell active="Disposals" tenant={tenant}>
      <div className="workspace ux-page">
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">Disposals</h1>
              <p>Assets sold, scrapped, lost, given away or written off, with the cost and depreciation that left the books and the gain or loss. To dispose of an asset, open it in the register.</p>
            </div>
          </div>
        </header>
        <div className="ux-split">
          <div className="ux-main">
            <section className="ux-card" aria-label="Disposals">
              {disposals.length === 0 ? (
                <p className="ux-empty">
                  No disposals yet. Open an asset in the <Link href="/assets">Asset register</Link> and use Dispose when it is sold or written off.
                </p>
              ) : (
                <div className="table-wrap">
                  <table className="table asset-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Asset</th>
                        <th>What happened</th>
                        <th className="num">Units</th>
                        <th className="num">Cost</th>
                        <th className="num">Depreciation</th>
                        <th className="num">Proceeds</th>
                        <th className="num">Gain or loss</th>
                      </tr>
                    </thead>
                    <tbody>
                      {disposals.map((d) => (
                        <tr key={d.id}>
                          <td>{d.date}</td>
                          <td className="asset-wrap">
                            <Link href={`/assets/${d.assetId}`}>
                              <strong>{d.tag}</strong>
                            </Link>{' '}
                            {d.name}
                          </td>
                          <td className="asset-wrap">
                            {DISPOSAL_WORDS[d.kind as keyof typeof DISPOSAL_WORDS] ?? d.kind}
                            {d.reason ? ` · ${d.reason}` : ''}
                          </td>
                          <td className="num">{d.units}</td>
                          <td className="num">{formatLKR2(d.cost)}</td>
                          <td className="num">{formatLKR2(d.accumulated)}</td>
                          <td className="num">{formatLKR2(d.proceeds)}</td>
                          <td className="num">{formatLKR2(d.gain)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
          <aside className="ux-guide" aria-label="Disposals at a glance">
            <h2>All disposals</h2>
            <dl className="ux-statement asset-glance">
              <div>
                <dt>Disposals </dt>
                <dd>{disposals.length}</dd>
              </div>
              <div>
                <dt>Cost removed </dt>
                <dd>{formatLKR2(total((d) => d.cost))}</dd>
              </div>
              <div>
                <dt>Gains </dt>
                <dd>{formatLKR2(gains)}</dd>
              </div>
              <div>
                <dt>Losses </dt>
                <dd>{formatLKR2(losses)}</dd>
              </div>
            </dl>
          </aside>
        </div>
      </div>
    </BookOneShell>
  );
}
