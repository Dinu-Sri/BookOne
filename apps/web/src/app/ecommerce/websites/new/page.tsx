import { redirect } from 'next/navigation';
import { withTenantContext } from '@bookone/db';
import { SITE_TEMPLATES, defaultSettings } from '@bookone/commerce';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { NewWebsiteForm } from '@/components/commerce/website-new';
import { storefrontBaseDomain, websiteBrandChoices } from '@/lib/storefront-sites';
import { websitesAccess } from '../access';

export const metadata = { title: 'New website' };

/** E-commerce → Websites → New website (design section 9): a separate task on its own screen. */
export default async function NewWebsitePage() {
  const { tenant, tenantId, canWrite } = await websitesAccess('/ecommerce/websites/new');
  if (!canWrite) redirect('/ecommerce/websites');
  const brands = await withTenantContext(tenantId, () => websiteBrandChoices(tenantId));
  return (
    <BookOneShell active="Websites" tenant={tenant}>
      <div className="workspace ux-page site-new-page">
        <h1 className="sr-only">New website</h1>
        <NewWebsiteForm
          brands={brands}
          templates={SITE_TEMPLATES.map((t) => ({ id: t.id, name: t.name, summary: t.summary, defaults: defaultSettings(t) }))}
          baseDomain={storefrontBaseDomain()}
        />
      </div>
    </BookOneShell>
  );
}
