import { sriLankaToday } from '@/lib/sri-lanka-day';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getAssetSetup, listAssets, listDisposals } from '@/app/actions/assets';
import { getTenantInfo } from '@/app/actions/workspace';
import { formatLKR2 } from '@/components/module/list-page';
import { PrintSheetButton } from '@/components/print/print-sheet-button';
import { assertScreenAccess } from '@/lib/access';
import { ASSET_STATUS_WORDS, filterAssetList, filterDisposalList, listTotals } from '@/lib/asset-list';
import { registerRows } from '@/lib/asset-rows';
import { DISPOSAL_WORDS } from '@/lib/assets';

export const metadata = { title: 'Print fixed assets' };

type Params = { list?: string; q?: string; status?: string; category?: string; kind?: string; from?: string; to?: string; sort?: string; dir?: string };

/** Printable Asset register or Disposals, with the filters of the screen it was opened from. */
export default async function AssetPrintPage({ searchParams }: { searchParams: Promise<Params> }) {
  const p = await searchParams;
  const disposalsList = p.list === 'disposals';
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/assets');
  }
  await assertScreenAccess('/assets', 'read');
  const today = sriLankaToday();
  const period = p.from || p.to ? `Bought ${p.from || 'from the start'} to ${p.to || today}` : null;
  const back = `/assets${disposalsList ? '/disposals' : ''}?${new URLSearchParams(Object.entries(p).filter(([k, v]) => k !== 'list' && v) as [string, string][])}`;

  let body;
  if (disposalsList) {
    const rows = filterDisposalList(await listDisposals(), p);
    const sum = (f: (r: (typeof rows)[number]) => number) => Math.round(rows.reduce((s, r) => s + f(r), 0) * 100) / 100;
    body = (
      <>
        <h1>Asset disposals</h1>
        <p className="asset-print-meta">
          {tenant.name} · printed {today}
          {p.kind ? ` · ${DISPOSAL_WORDS[p.kind as keyof typeof DISPOSAL_WORDS] ?? p.kind}` : ''}
          {p.from || p.to ? ` · ${p.from || 'from the start'} to ${p.to || today}` : ''}
          {p.q ? ` · search “${p.q}”` : ''}
        </p>
        <table className="table asset-print-table">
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
            {rows.map((d) => (
              <tr key={d.id}>
                <td>{d.date}</td>
                <td>
                  {d.tag} {d.name}
                </td>
                <td>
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
            {rows.length === 0 ? (
              <tr>
                <td colSpan={8}>No disposals match.</td>
              </tr>
            ) : null}
          </tbody>
          <tfoot>
            <tr>
              <th colSpan={4}>{rows.length} disposals</th>
              <th className="num">{formatLKR2(sum((r) => r.cost))}</th>
              <th className="num">{formatLKR2(sum((r) => r.accumulated))}</th>
              <th className="num">{formatLKR2(sum((r) => r.proceeds))}</th>
              <th className="num">{formatLKR2(sum((r) => r.gain))}</th>
            </tr>
          </tfoot>
        </table>
      </>
    );
  } else {
    const [register, setup] = await Promise.all([listAssets(), getAssetSetup()]);
    const rows = filterAssetList(registerRows(register.assets, setup.settings.verifyEveryMonths), p);
    const t = listTotals(rows);
    const status = p.status === 'all' || p.status === 'disposed' || p.status === 'due' ? p.status : 'active';
    const category = setup.categories.find((c) => c.id === p.category)?.name;
    body = (
      <>
        <h1>Fixed asset register</h1>
        <p className="asset-print-meta">
          {tenant.name} · as at {today} · {ASSET_STATUS_WORDS[status]}
          {category ? ` · ${category}` : ''}
          {period ? ` · ${period}` : ''}
          {p.q ? ` · search “${p.q}”` : ''}
        </p>
        <table className="table asset-print-table">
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
                <td>{a.tag}</td>
                <td>
                  {a.name}
                  {a.serialNumber ? ` (${a.serialNumber})` : ''}
                </td>
                <td>{a.category}</td>
                <td>{a.acquiredOn}</td>
                <td className="num">{a.units}</td>
                <td className="num">{formatLKR2(a.cost)}</td>
                <td className="num">{formatLKR2(a.accumulated)}</td>
                <td className="num">{formatLKR2(a.bookValue)}</td>
                <td>{a.status === 'active' ? 'In use' : 'Disposed'}</td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={9}>No assets match.</td>
              </tr>
            ) : null}
          </tbody>
          <tfoot>
            <tr>
              <th colSpan={5}>{t.count} assets</th>
              <th className="num">{formatLKR2(t.cost)}</th>
              <th className="num">{formatLKR2(t.accumulated)}</th>
              <th className="num">{formatLKR2(t.bookValue)}</th>
              <th />
            </tr>
          </tfoot>
        </table>
      </>
    );
  }

  return (
    <div className="tax-invoice-print-root">
      <div className="tax-invoice-toolbar no-print">
        <Link href={back}>← {disposalsList ? 'Disposals' : 'Asset register'}</Link>
        <span>Choose “Save as PDF” in the print dialog for a PDF.</span>
        <PrintSheetButton />
      </div>
      <article className="tax-invoice-sheet asset-print">{body}</article>
      <style>{'@page { size: A4 landscape; margin: 12mm; }'}</style>
    </div>
  );
}
