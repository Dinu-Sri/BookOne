import { redirect } from 'next/navigation';
import { resolveAssetCode } from '@/app/actions/asset-media';
import { FormBackLink } from '@/components/ui/form-shell';

export const metadata = { title: 'Asset label · BookOne', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * Where an asset label's QR code points (docs/ASSETS_MODULE_DESIGN.md section 8). Sign-in is required (middleware); the code is
 * random, so a label says nothing about the company. A replaced label still opens its asset, with a note that it was replaced.
 */
export default async function AssetCodePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const hit = await resolveAssetCode(code).catch(() => null);
  if (hit) redirect(`/assets/${hit.assetId}${hit.retired ? '?label=replaced' : ''}`);
  return (
    <div className="page-stack">
      <h1 className="sr-only">Asset label</h1>
      <div className="ux-empty">
        <p>This label is not in this company. If you work for more than one company, switch to the company the asset belongs to.</p>
        <FormBackLink href="/assets/scan" parent="Scan another label" />
      </div>
    </div>
  );
}
