import { Suspense } from 'react';
import { withTenantContext } from '@bookone/db';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { WebsitesList } from '@/components/commerce/websites-list';
import { listWebsites, moveWebsitesToBaseDomain, websiteBrandChoices } from '@/lib/storefront-sites';
import { websitesAccess } from './access';

export const metadata = { title: 'Websites' };

/** E-commerce → Websites (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md section 9; release R2b). */
export default async function WebsitesPage() {
  const { tenant, tenantId, userId, canWrite } = await websitesAccess('/ecommerce/websites');
  const [rows, brands] = await withTenantContext(tenantId, async () => {
    await moveWebsitesToBaseDomain(tenantId, userId);
    return Promise.all([listWebsites(tenantId), websiteBrandChoices(tenantId)]);
  });
  const brandsWithout = brands.filter((b) => !b.openSite && b.locations.length > 0).length;
  return (
    <BookOneShell active="Websites" tenant={tenant}>
      <h1 className="sr-only">Websites</h1>
      <Suspense fallback={<div className="workspace">Loading…</div>}>
        <WebsitesList rows={rows} canWrite={canWrite} brandsWithout={brandsWithout} />
      </Suspense>
    </BookOneShell>
  );
}
