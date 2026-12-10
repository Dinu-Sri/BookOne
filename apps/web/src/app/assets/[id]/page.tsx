import { isLiquidTenderCode } from '@bookone/accounting';
import { notFound, redirect } from 'next/navigation';
import { getAsset, getAssetSetup } from '@/app/actions/assets';
import { getTenantInfo } from '@/app/actions/workspace';
import { AssetDetailsForm, DisposeAssetForm } from '@/components/assets/asset-forms';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2 } from '@/components/module/list-page';
import { Badge } from '@/components/ui/bookone-ui';
import { FormBackLink } from '@/components/ui/form-shell';
import { DISPOSAL_WORDS, METHOD_WORDS } from '@/lib/assets';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'Fixed asset · BookOne' };

const SOURCE_WORDS = { purchase: 'From a purchase', opening: 'Owned before BookOne (posted against equity)', in_books: 'Owned before BookOne (in the opening balances)' } as const;

export default async function AssetPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let tenant;
  let found;
  let setup;
  try {
    [tenant, found, setup] = await Promise.all([getTenantInfo(), getAsset(id), getAssetSetup()]);
  } catch {
    redirect(`/login?from=/assets/${id}`);
  }
  await assertScreenAccess('/assets', 'read');
  if (!found) notFound();
  const { asset, lines, disposals, schedule } = found;
  const canWrite = Boolean(tenant.modules?.assets) && jobCanWrite(tenant, 'Fixed assets');
  const s = asset.state;
  const paying = setup.accounts.filter((a) => a.type === 'asset' && isLiquidTenderCode(a.code));

  return (
    <BookOneShell active="Asset register" tenant={tenant}>
      <div className="workspace ux-page">
        <FormBackLink href="/assets" parent="Asset register" />
        <h1 className="sr-only">
          {asset.tag} {asset.name}
        </h1>
        <section className="ux-card asset-ident" aria-label="Asset">
          <span className="party-snapshot-chip">{asset.tag}</span>
          <strong>{asset.name}</strong>
          <span className="asset-sub">
            {asset.category} · bought {asset.acquiredOn}
            {asset.sourceDocument ? ` · ${asset.sourceDocument}` : ''}
          </span>
          <span className="asset-ident-status">{asset.status === 'active' ? <Badge tone="success">In use</Badge> : <Badge tone="neutral">Disposed {asset.disposedOn}</Badge>}</span>
        </section>
        <div className="ux-split">
          <div className="ux-main">
            <section className="ux-card" aria-label="Depreciation">
              <div className="ux-card-head">
                <h2>Depreciation</h2>
                <span>
                  {METHOD_WORDS[s.method]}
                  {s.method === 'reducing_balance' && s.rateBp ? ` ${s.rateBp / 100}% a year` : ''}
                  {s.lifeMonths ? ` · ${s.lifeMonths} months from ${s.startMonth}` : ''}
                </span>
              </div>
              {lines.length === 0 && schedule.length === 0 ? (
                <p className="ux-empty">{s.method === 'none' ? 'This asset is not depreciated.' : 'No depreciation posted yet.'}</p>
              ) : (
                <div className="table-wrap">
                  <table className="table asset-table">
                    <thead>
                      <tr>
                        <th>Month</th>
                        <th className="num">Depreciation</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((l) => (
                        <tr key={l.month}>
                          <td>{l.month}</td>
                          <td className="num">{formatLKR2(l.amount)}</td>
                          <td>
                            <Badge tone="success">Posted</Badge>
                          </td>
                        </tr>
                      ))}
                      {schedule.map((l) => (
                        <tr key={l.month}>
                          <td>{l.month}</td>
                          <td className="num">{formatLKR2(l.amount)}</td>
                          <td>
                            <Badge tone="neutral">To come · book value {formatLKR2(l.bookValue)}</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            {disposals.length ? (
              <section className="ux-card" aria-label="Disposals">
                <div className="ux-card-head">
                  <h2>Disposals</h2>
                </div>
                <div className="table-wrap">
                  <table className="table asset-table">
                    <thead>
                      <tr>
                        <th>Date</th>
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
                        <tr key={d.transactionId}>
                          <td>{d.date}</td>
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
              </section>
            ) : null}
            {canWrite && asset.status === 'active' ? (
              <DisposeAssetForm
                asset={{ id: asset.id, tag: asset.tag, units: asset.now.units, bookValue: asset.now.bookValue, acquiredOn: asset.acquiredOn }}
                paymentAccounts={paying}
                today={new Date().toISOString().slice(0, 10)}
              />
            ) : null}
            {canWrite ? <AssetDetailsForm asset={asset} canRemove={!asset.hasHistory && asset.source !== 'opening'} /> : null}
          </div>
          <aside className="ux-guide" aria-label="Value">
            <h2>Value now</h2>
            <dl className="ux-statement asset-glance">
              <div>
                <dt>Units </dt>
                <dd>{asset.now.units}</dd>
              </div>
              <div>
                <dt>Cost </dt>
                <dd>{formatLKR2(asset.now.cost)}</dd>
              </div>
              <div>
                <dt>Residual </dt>
                <dd>{formatLKR2(asset.now.residual)}</dd>
              </div>
              <div>
                <dt>Depreciation to date </dt>
                <dd>{formatLKR2(asset.now.accumulated)}</dd>
              </div>
              <div className="is-total">
                <dt>Book value </dt>
                <dd>{formatLKR2(asset.now.bookValue)}</dd>
              </div>
            </dl>
            <p>{SOURCE_WORDS[asset.source]}.</p>
            {asset.serialNumber ? <p>Serial {asset.serialNumber}</p> : null}
          </aside>
        </div>
      </div>
    </BookOneShell>
  );
}
