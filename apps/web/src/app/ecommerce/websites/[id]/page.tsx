import { notFound } from 'next/navigation';
import { withTenantContext } from '@bookone/db';
import { SITE_TEMPLATES, SRI_LANKA_DISTRICTS, publishChecklist, starterPages } from '@bookone/commerce';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { WebsiteEditor, type EditorSite, type EditorTemplate } from '@/components/commerce/website-editor';
import { storefrontApiEnabled } from '@/lib/storefront-api';
import { getWebsite, moveWebsitesToBaseDomain, storefrontShopsOpen } from '@/lib/storefront-sites';
import { websitesAccess } from '../access';

export const metadata = { title: 'Website' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The site editor (design section 9): Design, Pages, Delivery and payment, Products, Domains, Publish. */
export default async function WebsitePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { tenant, tenantId, userId, canWrite } = await websitesAccess(`/ecommerce/websites/${id}`);
  if (!UUID.test(id)) notFound();
  const site = await withTenantContext(tenantId, async () => {
    await moveWebsitesToBaseDomain(tenantId, userId);
    return getWebsite(tenantId, id);
  });
  if (!site) notFound();
  const checklist = publishChecklist({
    productCount: site.products,
    hasLocation: Boolean(site.connection.locationId),
    pages: site.pages,
    delivery: site.delivery,
    brandBankDetails: site.brand.bankDetails,
    shopsOpen: storefrontShopsOpen(),
  });
  const starter = starterPages(site.brand.name, { cod: site.delivery.cod, bankTransfer: site.delivery.bankTransfer });
  return (
    <BookOneShell active="Websites" tenant={tenant}>
      <div className="workspace ux-page screen-page">
        <h1 className="sr-only">{site.displayName}</h1>
        <WebsiteEditor
          site={site as unknown as EditorSite}
          templates={SITE_TEMPLATES as unknown as EditorTemplate[]}
          checklist={checklist}
          starter={starter}
          districts={[...SRI_LANKA_DISTRICTS]}
          canWrite={canWrite}
          previewAvailable={storefrontApiEnabled()}
        />
      </div>
    </BookOneShell>
  );
}
