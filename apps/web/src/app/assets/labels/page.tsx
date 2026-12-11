import Link from 'next/link';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getAssetSetup, listAssets } from '@/app/actions/assets';
import { getLabelAssets } from '@/app/actions/asset-media';
import { getTenantInfo } from '@/app/actions/workspace';
import { LabelOptions } from '@/components/assets/label-options';
import { PrintSheetButton } from '@/components/print/print-sheet-button';
import { assertScreenAccess } from '@/lib/access';
import { filterAssetList } from '@/lib/asset-list';
import { registerRows } from '@/lib/asset-rows';
import { code128Svg, LABEL_SIZES, labelPages, type LabelSize } from '@/lib/asset-tracking';
import { toQrDataUrl } from '@/lib/qr-dataurl';

export const metadata = { title: 'Asset labels' };
export const dynamic = 'force-dynamic';

type Params = { ids?: string; size?: string; skip?: string; show?: string; q?: string; status?: string; category?: string; location?: string; from?: string; to?: string; sort?: string; dir?: string };

/**
 * Asset labels to print (docs/ASSETS_MODULE_DESIGN.md section 8): a QR code (link to /a/<code>, sign-in required), the tag and
 * its Code 128 barcode, and the name. Label printer roll 50 × 25 mm, or A4 sheets of 3 × 8. For the assets chosen (ids) or the
 * Asset register's filters.
 */
export default async function AssetLabelsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const p = await searchParams;
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/assets/labels');
  }
  await assertScreenAccess('/assets', 'read');
  const size: LabelSize = p.size === 'a4-3x8' ? 'a4-3x8' : '50x25';
  const spec = LABEL_SIZES[size];
  const skip = Math.max(0, Math.min(spec.perPage - 1, Number.parseInt(p.skip ?? '0', 10) || 0));
  const show = new Set((p.show ?? 'name').split(',').filter(Boolean));

  const chosen = (p.ids ?? '').split(',').filter(Boolean);
  const ids = chosen.length ? chosen.slice(0, 500) : filterAssetList(registerRows((await listAssets()).assets, (await getAssetSetup()).settings.verifyEveryMonths), p).slice(0, 500).map((a) => a.id);
  const items = await getLabelAssets(ids);
  const h = await headers();
  const origin = `${h.get('x-forwarded-proto') ?? 'https'}://${h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost'}`;
  const qrs = new Map(await Promise.all(items.map(async (i) => [i.id, await toQrDataUrl(`${origin}${i.path}`)] as const)));
  const pages = labelPages(items, size, skip);
  const back = chosen.length === 1 ? `/assets/${chosen[0]}` : `/assets?${new URLSearchParams(Object.entries(p).filter(([k, v]) => !['ids', 'size', 'skip', 'show'].includes(k) && v) as [string, string][])}`;

  return (
    <div className="tax-invoice-print-root">
      <div className="tax-invoice-toolbar no-print asset-label-toolbar">
        <Link href={back}>← {chosen.length === 1 ? 'Asset' : 'Asset register'}</Link>
        <LabelOptions size={size} skip={skip} show={[...show]} count={items.length} />
        <span>{items.length === 500 ? 'The first 500 assets. ' : ''}Print at 100% (actual size), no headers or footers.</span>
        <PrintSheetButton primary label={items.length === 1 ? 'Print label' : `Print ${items.length} labels`} />
      </div>
      <h1 className="sr-only">Asset labels</h1>
      {items.length === 0 ? (
        <p className="asset-labels-empty no-print">No assets to label. Go back and choose some.</p>
      ) : (
        pages.map((page, n) => (
          <div key={n} className={`asset-label-page is-${size}`} style={{ width: `${spec.pageMm[0]}mm`, height: `${spec.pageMm[1]}mm` }}>
            {page.map((item, i) =>
              item ? (
                <div key={item.id} className="asset-label" style={{ width: `${spec.widthMm}mm`, height: `${spec.heightMm}mm` }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {qrs.get(item.id) ? <img className="asset-label-qr" src={qrs.get(item.id)!} alt="" /> : null}
                  <div className="asset-label-body">
                    {show.has('company') ? <span className="asset-label-company">{tenant.name}</span> : null}
                    <strong className="asset-label-tag">{item.tag}</strong>
                    {show.has('name') ? <span className="asset-label-name">{item.name}</span> : null}
                    {show.has('location') && item.location ? <span className="asset-label-name">{item.location}</span> : null}
                    <span className="asset-label-bars" dangerouslySetInnerHTML={{ __html: code128Svg(item.tag) }} />
                  </div>
                </div>
              ) : (
                <div key={`empty-${i}`} className="asset-label is-empty" style={{ width: `${spec.widthMm}mm`, height: `${spec.heightMm}mm` }} />
              ),
            )}
          </div>
        ))
      )}
      <style>{`@page { size: ${spec.pageMm[0]}mm ${spec.pageMm[1]}mm; margin: 0; }`}</style>
    </div>
  );
}
