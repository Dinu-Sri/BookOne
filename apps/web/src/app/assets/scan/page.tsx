import { redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { AssetScanner } from '@/components/assets/asset-scanner';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { assertScreenAccess } from '@/lib/access';

export const metadata = { title: 'Scan asset · BookOne' };

/** Phone first: point the camera at an asset label (QR code or barcode), or type its tag, to open the asset. */
export default async function AssetScanPage() {
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/assets/scan');
  }
  await assertScreenAccess('/assets', 'read');
  return (
    <BookOneShell active="Scan asset" tenant={tenant}>
      <div className="workspace ux-page">
        <h1 className="sr-only">Scan asset</h1>
        <section className="ux-card" aria-label="Scan">
          <div className="ux-card-head">
            <h2>Scan a label</h2>
            <span>Or type the tag printed on it</span>
          </div>
          <AssetScanner />
        </section>
      </div>
    </BookOneShell>
  );
}
