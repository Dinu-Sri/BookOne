import { notFound } from 'next/navigation';
import { withTenantContext } from '@bookone/db';
import { SITE_TEMPLATES, SRI_LANKA_DISTRICTS, publishChecklist } from '@bookone/commerce';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { WebsiteEditor, type EditorSite, type EditorTemplate } from '@/components/commerce/website-editor';
import { cardIssues, cardSettings } from '@/lib/shop-cards';
import { listChannels } from '@/lib/settlements';
import { ownDomainsOn, ownDomainTarget } from '@/lib/shop-domains';
import { storefrontApiEnabled } from '@/lib/storefront-api';
import { getWebsite, moveWebsitesToBaseDomain, storefrontShopsOpen } from '@/lib/storefront-sites';
import { websitesAccess } from '../access';
import '../website-pages.css';

export const metadata = { title: 'Website' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The site editor (design section 9): Design, Pages, Delivery and payment, Products, Domains, Publish. */
export default async function WebsitePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { tenant, tenantId, userId, canWrite } = await websitesAccess(`/ecommerce/websites/${id}`);
  if (!UUID.test(id)) notFound();
  const site = await withTenantContext(tenantId, async () => {
    await moveWebsitesToBaseDomain(tenantId, userId);
    const found = await getWebsite(tenantId, id);
    if (!found) return null;
    const [saved, channels, issues] = [await cardSettings(id), await listChannels(tenantId), await cardIssues(id)];
    return { ...found, card: { saved, issues, channels: channels.filter((c) => c.kind === 'gateway').map((c) => ({ id: c.id, name: c.name, clearing: `${c.clearing.code} ${c.clearing.name}` })) } };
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
  return (
    <BookOneShell active="Websites" tenant={tenant}>
      <div className="workspace ux-page screen-page">
        <h1 className="sr-only">{site.displayName}</h1>
        <WebsiteEditor
          site={site as unknown as EditorSite}
          templates={SITE_TEMPLATES as unknown as EditorTemplate[]}
          checklist={checklist}
          districts={[...SRI_LANKA_DISTRICTS]}
          canWrite={canWrite}
          previewAvailable={storefrontApiEnabled()}
          ownDomains={{ on: ownDomainsOn(), target: ownDomainTarget() }}
          mediaBase={`/api/commerce/media/${tenantId}`}
        />
      </div>
    </BookOneShell>
  );
}
