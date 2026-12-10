import { redirect } from 'next/navigation';
import { getAssetSetup } from '@/app/actions/assets';
import { getTenantInfo } from '@/app/actions/workspace';
import { CategoryForm } from '@/components/assets/asset-forms';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { FormBackLink } from '@/components/ui/form-shell';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'New asset category · BookOne' };

export default async function NewAssetCategoryPage() {
  let tenant;
  let setup;
  try {
    [tenant, setup] = await Promise.all([getTenantInfo(), getAssetSetup()]);
  } catch {
    redirect('/login?from=/assets/categories/new');
  }
  await assertScreenAccess('/assets', 'write');
  if (!tenant.modules?.assets || !jobCanWrite(tenant, 'Fixed assets')) redirect('/assets/categories');

  return (
    <BookOneShell active="Asset categories" tenant={tenant}>
      <div className="workspace ux-page asset-form-page">
        <FormBackLink href="/assets/categories" parent="Asset categories" />
        <h1 className="sr-only">New asset category</h1>
        <CategoryForm category={null} accounts={setup.accounts} canWrite />
      </div>
    </BookOneShell>
  );
}
