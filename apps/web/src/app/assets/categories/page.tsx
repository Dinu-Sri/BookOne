import { redirect } from 'next/navigation';
import { getAssetSetup } from '@/app/actions/assets';
import { getTenantInfo } from '@/app/actions/workspace';
import { CategoryList } from '@/components/assets/category-list';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'Asset categories · BookOne' };

export default async function AssetCategoriesPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const { edit } = await searchParams;
  if (edit) redirect(`/assets/categories/${edit}`);
  let tenant;
  let setup;
  try {
    [tenant, setup] = await Promise.all([getTenantInfo(), getAssetSetup()]);
  } catch {
    redirect('/login?from=/assets/categories');
  }
  await assertScreenAccess('/assets', 'read');
  const canWrite = Boolean(tenant.modules?.assets) && jobCanWrite(tenant, 'Fixed assets');

  return (
    <BookOneShell active="Asset categories" tenant={tenant}>
      <h1 className="sr-only">Asset categories</h1>
      <CategoryList
        canWrite={canWrite}
        rows={setup.categories.map((c) => ({
          id: c.id,
          name: c.name,
          kind: c.kind,
          method: c.method,
          lifeMonths: c.lifeMonths,
          rateBp: c.rateBp,
          costCode: c.cost.code,
          costName: c.cost.name,
          accumulatedCode: c.accumulated?.code ?? null,
          expenseCode: c.expense?.code ?? null,
          disposalCode: c.disposal.code,
          assets: c.assets,
        }))}
      />
    </BookOneShell>
  );
}
