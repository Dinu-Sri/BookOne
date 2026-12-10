import { isLiquidTenderCode } from '@bookone/accounting';
import { notFound, redirect } from 'next/navigation';
import { getAsset, getAssetSetup } from '@/app/actions/assets';
import { getAssetHistory, getAssetPlaces } from '@/app/actions/asset-tracking';
import { AssetWherePanel } from '@/components/assets/asset-tracking-forms';
import { listAssetFiles } from '@/app/actions/asset-media';
import { AssetFilesPanel, AssetLabelPanel } from '@/components/assets/asset-media-forms';
import { getTenantInfo } from '@/app/actions/workspace';
import { AssetDetailsForm, DisposeAssetForm } from '@/components/assets/asset-forms';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2 } from '@/components/module/list-page';
import { Badge } from '@/components/ui/bookone-ui';
import { AssetTabs, type AssetTab } from '@/components/assets/asset-tabs';
import { PagedTable } from '@/components/ui/paged-table';
import { DISPOSAL_WORDS, METHOD_WORDS } from '@/lib/assets';
import { EVENT_WORDS } from '@/lib/asset-tracking';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'Fixed asset · BookOne' };

const SOURCE_WORDS = {
  purchase: 'From a purchase',
  opening: 'Owned before BookOne (posted against equity)',
  in_books: 'Owned before BookOne (in the opening balances)',
} as const;

export default async function AssetPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ label?: string }> }) {
  const { id } = await params;
  const { label } = await searchParams;
  let tenant;
  let found;
  let setup;
  let places;
  let history;
  let files;
  try {
    [tenant, found, setup, places, history, files] = await Promise.all([
      getTenantInfo(),
      getAsset(id),
      getAssetSetup(),
      getAssetPlaces(),
      getAssetHistory(id),
      listAssetFiles(id),
    ]);
  } catch {
    redirect(`/login?from=/assets/${id}`);
  }
  await assertScreenAccess('/assets', 'read');
  if (!found) notFound();
  const { asset, lines, disposals, schedule } = found;
  const canWrite = Boolean(tenant.modules?.assets) && jobCanWrite(tenant, 'Fixed assets');
  const s = asset.state;
  const paying = setup.accounts.filter((a) => a.type === 'asset' && isLiquidTenderCode(a.code));

  const where = [asset.location, asset.area].filter(Boolean).join(' · ');
  const tabs: AssetTab[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'where', label: 'Where and who' },
    { id: 'label', label: 'Label' },
    { id: 'files', label: 'Photos and files', count: files.length },
    { id: 'depreciation', label: 'Depreciation' },
    { id: 'history', label: 'History', count: history.length },
    ...(disposals.length ? [{ id: 'disposals', label: 'Disposals', count: disposals.length }] : []),
    ...(canWrite && asset.status === 'active' ? [{ id: 'dispose', label: 'Sell or write off' }] : []),
    ...(canWrite ? [{ id: 'details', label: 'Edit details' }] : []),
  ];

  return (
    <BookOneShell active="Asset register" tenant={tenant}>
      <div className="workspace ux-page asset-page">
        <h1 className="sr-only">
          {asset.tag} {asset.name}
        </h1>
        <AssetTabs
          backHref="/assets"
          backLabel="Asset register"
          tabs={tabs}
          initial={label === 'replaced' ? 'label' : 'overview'}
          head={
            <div className="asset-ident" aria-label="Asset">
              <span className="party-snapshot-chip">{asset.tag}</span>
              <strong title={asset.name}>{asset.name}</strong>
              <span className="asset-sub">
                {asset.category} · bought {asset.acquiredOn}
                {asset.sourceDocument ? ` · ${asset.sourceDocument}` : ''}
              </span>
              <span className="asset-ident-status">
                {asset.status === 'active' ? <Badge tone="success">In use</Badge> : <Badge tone="neutral">Disposed {asset.disposedOn}</Badge>}
              </span>
            </div>
          }
          panels={{
            overview: (
              <div className="asset-overview">
                <section className="asset-overview-card" aria-label="Value now">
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
                </section>
                <section className="asset-overview-card" aria-label="Where and who">
                  <h2>Where and who</h2>
                  <dl className="ux-statement asset-glance">
                    <div>
                      <dt>Brand </dt>
                      <dd>{asset.brand ?? 'No brand'}</dd>
                    </div>
                    <div>
                      <dt>Where </dt>
                      <dd>{where || 'Not placed yet'}</dd>
                    </div>
                    <div>
                      <dt>With </dt>
                      <dd>{asset.custodian ?? 'No one'}</dd>
                    </div>
                    <div>
                      <dt>Category </dt>
                      <dd>{asset.category}</dd>
                    </div>
                    <div>
                      <dt>Depreciation </dt>
                      <dd>
                        {METHOD_WORDS[s.method]}
                        {s.lifeMonths ? `, ${s.lifeMonths} months` : ''}
                      </dd>
                    </div>
                  </dl>
                </section>
              </div>
            ),
            where: (
              <AssetWherePanel
                asset={{
                  id: asset.id,
                  tag: asset.tag,
                  acquiredOn: asset.acquiredOn,
                  brandId: asset.brandId,
                  brand: asset.brand,
                  locationId: asset.locationId,
                  location: asset.location,
                  areaId: asset.areaId,
                  area: asset.area,
                  custodian: asset.custodian,
                  custodianPartyId: asset.custodianPartyId,
                  custodianDepartmentId: asset.custodianDepartmentId,
                  assignedOn: asset.assignedOn,
                  acceptance: asset.acceptance,
                  cost: asset.now.cost,
                  accumulated: asset.now.accumulated,
                }}
                places={places}
                tenantId={tenant.id}
                canWrite={canWrite && asset.status === 'active'}
                today={new Date().toISOString().slice(0, 10)}
              />
            ),
            label: <AssetLabelPanel assetId={asset.id} tag={asset.tag} code={asset.code} canWrite={canWrite} replaced={label === 'replaced'} />,
            files: <AssetFilesPanel assetId={asset.id} files={files} canWrite={canWrite} />,
            depreciation: (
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
                  <PagedTable
                    startAt={lines.length}
                    head={
                      <tr>
                        <th>Month</th>
                        <th className="num">Depreciation</th>
                        <th className="num">Book value after</th>
                        <th>Status</th>
                      </tr>
                    }
                    rows={[
                      ...lines.map((l) => (
                        <tr key={l.month}>
                          <td>{l.month}</td>
                          <td className="num">{formatLKR2(l.amount)}</td>
                          <td className="num asset-muted">—</td>
                          <td>
                            <Badge tone="success">Posted</Badge>
                          </td>
                        </tr>
                      )),
                      ...schedule.map((l) => (
                        <tr key={l.month}>
                          <td>{l.month}</td>
                          <td className="num">{formatLKR2(l.amount)}</td>
                          <td className="num">{formatLKR2(l.bookValue)}</td>
                          <td>
                            <Badge tone="neutral">To come</Badge>
                          </td>
                        </tr>
                      )),
                    ]}
                    extra={` · ${lines.length} posted, ${schedule.length} to come`}
                  />
                )}
              </section>
            ),
            history: (
              <section className="ux-card" aria-label="History">
                <div className="ux-card-head">
                  <h2>History</h2>
                  <span>Added {asset.acquiredOn}; every move, assignment, signature, label and file is kept</span>
                </div>
                {history.length === 0 ? (
                  <p className="ux-empty">Nothing yet.</p>
                ) : (
                  <div className="table-wrap">
                    <table className="table asset-table">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>What happened</th>
                          <th>From</th>
                          <th>To</th>
                          <th>Note</th>
                          <th>By</th>
                        </tr>
                      </thead>
                      <tbody>
                        {history.map((e) => (
                          <tr key={e.id}>
                            <td>{e.date}</td>
                            <td className="asset-wrap">
                              {EVENT_WORDS[e.kind] ?? e.kind}
                              {e.transactionId ? (
                                <span className="asset-sub">
                                  {' '}
                                  · brand transfer: cost {formatLKR2(e.costMoved ?? 0)}
                                  {e.accumulatedMoved ? `, depreciation ${formatLKR2(e.accumulatedMoved)}` : ''}
                                </span>
                              ) : null}
                              {e.signed ? (
                                <span className="asset-sub">
                                  {' '}
                                  · signed by {e.signed.name}
                                  {e.acceptanceId ? (
                                    <>
                                      {' '}
                                      ·{' '}
                                      <a href={`/api/assets/files/sig-${e.acceptanceId}`} target="_blank" rel="noreferrer">
                                        signature
                                      </a>
                                    </>
                                  ) : null}
                                </span>
                              ) : e.acceptanceId && e.kind === 'assigned' ? (
                                <span className="asset-sub"> · signature asked</span>
                              ) : null}
                            </td>
                            <td className="asset-wrap">{e.from ?? '—'}</td>
                            <td className="asset-wrap">{e.to ?? '—'}</td>
                            <td className="asset-wrap">{e.note ?? ''}</td>
                            <td className="asset-wrap">{e.by ?? (e.kind === 'accepted' ? 'On their phone' : '')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            ),
            disposals: (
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
            ),
            dispose: (
              <DisposeAssetForm
                asset={{
                  id: asset.id,
                  tag: asset.tag,
                  units: asset.now.units,
                  bookValue: asset.now.bookValue,
                  acquiredOn: asset.acquiredOn,
                }}
                paymentAccounts={paying}
                today={new Date().toISOString().slice(0, 10)}
              />
            ),
            details: <AssetDetailsForm asset={asset} canRemove={!asset.hasHistory && asset.source !== 'opening'} />,
          }}
        />
      </div>
    </BookOneShell>
  );
}
