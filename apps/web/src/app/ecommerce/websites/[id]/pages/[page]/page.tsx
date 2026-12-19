import { notFound } from 'next/navigation';
import { withTenantContext } from '@bookone/db';
import { emptyDoc, PAGE_KEYS, PAGE_LABELS, REQUIRED_PAGES, textToDoc, type PageKey } from '@bookone/commerce';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { WebsitePageEditor, type PageEditorProps } from '@/components/commerce/website-page-editor';
import { getSitePage, getWebsite } from '@/lib/storefront-sites';
import { websitesAccess } from '../../../access';
import '../../../website-pages.css';

export const metadata = { title: 'Website page' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const POLICY_HELP: Record<PageKey, string> = {
  about: 'Who you are and what you sell.',
  delivery: 'Where you deliver, how long it takes and how fees work.',
  returns: 'How a customer returns an item and gets money back.',
  privacy: 'What you do with customer details.',
  terms: 'Prices, when an order is accepted, and what happens if stock runs out.',
};

/**
 * The page editor (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md section 18): `/ecommerce/websites/{site}/pages/{page}` where {page}
 * is a policy (about, delivery, returns, privacy, terms), an own page's id, or `new`.
 */
export default async function WebsitePageScreen({ params }: { params: Promise<{ id: string; page: string }> }) {
  const { id, page: which } = await params;
  const { tenant, tenantId, canWrite } = await websitesAccess(`/ecommerce/websites/${id}/pages/${which}`);
  if (!UUID.test(id)) notFound();
  const loaded = await withTenantContext(tenantId, async () => {
    const site = await getWebsite(tenantId, id);
    if (!site) return null;
    if ((PAGE_KEYS as readonly string[]).includes(which)) {
      const key = which as PageKey;
      const doc = site.pages.docs?.[key] ?? (site.pages[key].trim() ? textToDoc(site.pages[key]) : emptyDoc());
      return { site, page: { kind: 'policy' as const, key, title: PAGE_LABELS[key], required: REQUIRED_PAGES.includes(key), help: POLICY_HELP[key], doc } };
    }
    if (which === 'new') {
      return { site, page: { kind: 'own' as const, id: null, title: '', slug: '', status: 'published' as const, placement: 'footer' as const, doc: emptyDoc() } };
    }
    if (!UUID.test(which)) return null;
    const own = await getSitePage(tenantId, id, which);
    return own ? { site, page: { kind: 'own' as const, id: own.id, title: own.title, slug: own.slug, status: own.status, placement: own.placement, doc: own.body } } : null;
  });
  if (!loaded) notFound();
  const { site, page } = loaded;
  const host = site.hosts.find((h) => h.primary && h.status !== 'removed')?.host ?? null;
  return (
    <BookOneShell active="Websites" tenant={tenant}>
      <div className="workspace ux-page">
        <WebsitePageEditor
          site={{ id: site.id, displayName: site.displayName, host, status: site.status }}
          page={page as PageEditorProps['page']}
          mediaBase={`/api/commerce/media/${tenantId}`}
          canWrite={canWrite}
        />
      </div>
    </BookOneShell>
  );
}
