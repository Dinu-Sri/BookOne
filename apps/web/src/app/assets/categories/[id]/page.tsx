import { notFound, redirect } from 'next/navigation';
import { getAssetSetup } from '@/app/actions/assets';
import { getTenantInfo } from '@/app/actions/workspace';
import { CategoryForm } from '@/components/assets/asset-forms';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { FormBackLink } from '@/components/ui/form-shell';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'Asset category · BookOne' };

export default async function EditAssetCategoryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let tenant;
  let setup;
  try {
    [tenant, setup] = await Promise.all([getTenantInfo(), getAssetSetup()]);
  } catch {
    redirect('/login?from=/assets/categories');
  }
  await assertScreenAccess('/assets', 'read');
  const category = setup.categories.find((c) => c.id === id);
  if (!category) notFound();
  const canWrite = Boolean(tenant.modules?.assets) && jobCanWrite(tenant, 'Fixed assets');

  return (
    <BookOneShell active="Asset categories" tenant={tenant}>
      <div className="workspace ux-page asset-form-page">
        <FormBackLink href="/assets/categories" parent="Asset categories" />
        <h1 className="sr-only">{category.name}</h1>
        <CategoryForm category={category} accounts={setup.accounts} canWrite={canWrite} />
      </div>
    </BookOneShell>
  );
}
