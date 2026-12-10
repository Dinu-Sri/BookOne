import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getAssetSetup } from '@/app/actions/assets';
import { getTenantInfo } from '@/app/actions/workspace';
import { CategoryForm, StandardCategoriesButton } from '@/components/assets/asset-forms';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { METHOD_WORDS } from '@/lib/assets';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'Fixed asset categories · BookOne' };

export default async function AssetCategoriesPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const { edit } = await searchParams;
  let tenant;
  let setup;
  try {
    [tenant, setup] = await Promise.all([getTenantInfo(), getAssetSetup()]);
  } catch {
    redirect('/login?from=/assets/categories');
  }
  await assertScreenAccess('/assets', 'read');
  const canWrite = Boolean(tenant.modules?.assets) && jobCanWrite(tenant, 'Fixed assets');
  const editing = edit ? (setup.categories.find((c) => c.id === edit) ?? null) : null;
  const life = (m: number | null) => (m ? (m % 12 === 0 ? `${m / 12} years` : `${m} months`) : '—');

  return (
    <BookOneShell active="Asset categories" tenant={tenant}>
      <div className="workspace ux-page">
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">Fixed asset categories</h1>
              <p>Each category names its cost, accumulated depreciation, expense and disposal accounts, and how its assets lose value.</p>
            </div>
          </div>
        </header>
        <div className="ux-split">
          <div className="ux-main">
            <section className="ux-card" aria-label="Categories">
              {setup.categories.length === 0 ? (
                <p className="ux-empty">No categories yet. Start with the usual ones below, or add your own.</p>
              ) : (
                <div className="table-wrap">
                  <table className="table asset-table">
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Depreciation</th>
                        <th>Life</th>
                        <th>Cost account</th>
                        <th>Accumulated</th>
                        <th>Expense</th>
                        <th className="num">Assets</th>
                        <th aria-label="Action" />
                      </tr>
                    </thead>
                    <tbody>
                      {setup.categories.map((c) => (
                        <tr key={c.id} aria-current={c.id === editing?.id ? 'true' : undefined}>
                          <td className="asset-wrap">
                            <strong>{c.name}</strong>
                          </td>
                          <td>
                            {METHOD_WORDS[c.method as keyof typeof METHOD_WORDS] ?? c.method}
                            {c.rateBp ? ` ${c.rateBp / 100}%` : ''}
                          </td>
                          <td>{life(c.lifeMonths)}</td>
                          <td>{c.cost.code}</td>
                          <td>{c.accumulated?.code ?? '—'}</td>
                          <td>{c.expense?.code ?? '—'}</td>
                          <td className="num">{c.assets}</td>
                          <td className="asset-act">{canWrite ? <Link href={`/assets/categories?edit=${c.id}`}>Edit</Link> : null}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            {canWrite && setup.categories.length === 0 ? <StandardCategoriesButton /> : null}
            {canWrite ? <CategoryForm key={editing?.id ?? 'new'} category={editing} accounts={setup.accounts} canWrite={canWrite} /> : null}
          </div>
          <aside className="ux-guide" aria-label="About categories">
            <h2>Categories</h2>
            <p>Bills and cash purchases posted to a category's cost account appear in the Asset register to add.</p>
            <p>When depreciation starts and the tag prefix are under Company → Asset Settings.</p>
          </aside>
        </div>
      </div>
    </BookOneShell>
  );
}
