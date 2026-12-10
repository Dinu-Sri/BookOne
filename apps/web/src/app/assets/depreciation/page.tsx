import Link from 'next/link';
import { redirect } from 'next/navigation';
import { listAssets, previewDepreciation } from '@/app/actions/assets';
import { getTenantInfo } from '@/app/actions/workspace';
import { RunDepreciationForm } from '@/components/assets/asset-forms';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2 } from '@/components/module/list-page';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'Run depreciation · BookOne' };

export default async function RunDepreciationPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { month: raw } = await searchParams;
  let tenant;
  let preview;
  let month = raw ?? '';
  try {
    // Without a month in the link, open the next month that is due (or this month when nothing is).
    if (!/^\d{4}-\d{2}$/.test(month)) month = (await listAssets()).nextMonth ?? new Date().toISOString().slice(0, 7);
    [tenant, preview] = await Promise.all([getTenantInfo(), previewDepreciation(month)]);
  } catch {
    redirect('/login?from=/assets/depreciation');
  }
  await assertScreenAccess('/assets', 'read');
  const canWrite = Boolean(tenant.modules?.assets) && jobCanWrite(tenant, 'Fixed assets');

  return (
    <BookOneShell active="Depreciation" tenant={tenant}>
      <div className="workspace ux-page asset-form-page">
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">Depreciation for {month}</h1>
              <p>One entry for the month, dated its last day: Dr depreciation expense, Cr accumulated depreciation, by category.</p>
            </div>
          </div>
        </header>
        {!preview.ok ? (
          <p className="field-error asset-msg" role="alert">
            {preview.error}
          </p>
        ) : preview.earlier ? (
          <section className="ux-card">
            <p className="ux-empty">
              {preview.earlier} is not posted yet; months are posted in order. <Link href={`/assets/depreciation?month=${preview.earlier}`}>Open {preview.earlier}</Link>
            </p>
          </section>
        ) : preview.lines.length === 0 ? (
          <section className="ux-card">
            <p className="ux-empty">Nothing to depreciate for {month}: it is posted already, or no asset in use has depreciation that month.</p>
          </section>
        ) : (
          <section className="ux-card" aria-label="Depreciation preview">
            <div className="ux-card-head">
              <h2>{formatLKR2(preview.total)}</h2>
              <span>
                {preview.lines.length} asset{preview.lines.length === 1 ? '' : 's'}
              </span>
            </div>
            <div className="table-wrap">
              <table className="table asset-table">
                <thead>
                  <tr>
                    <th>Tag</th>
                    <th>Name</th>
                    <th>Category</th>
                    <th className="num">Depreciation</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.lines.map((l) => (
                    <tr key={l.tag}>
                      <td>{l.tag}</td>
                      <td className="asset-wrap">{l.name}</td>
                      <td className="asset-wrap">{l.category}</td>
                      <td className="num">{formatLKR2(l.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {canWrite ? (
              <div className="ux-card-foot">
                <RunDepreciationForm month={preview.month} total={preview.total} count={preview.lines.length} />
              </div>
            ) : null}
          </section>
        )}
      </div>
    </BookOneShell>
  );
}
