import { redirect } from 'next/navigation';
import { getAssetSetup } from '@/app/actions/assets';
import { getTenantInfo } from '@/app/actions/workspace';
import { AssetSettingsForm } from '@/components/assets/asset-forms';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'Asset settings · BookOne' };

export default async function AssetSettingsPage() {
  let tenant;
  let setup;
  try {
    [tenant, setup] = await Promise.all([getTenantInfo(), getAssetSetup()]);
  } catch {
    redirect('/login?from=/company/assets');
  }
  await assertScreenAccess('/company/assets', 'read');
  if (!tenant.modules?.assets) redirect('/company/details');
  const canWrite = jobCanWrite(tenant, 'Fixed assets');

  return (
    <BookOneShell active="Asset Settings" tenant={tenant}>
      <div className="workspace ux-page asset-form-page">
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">Asset settings</h1>
              <p>Company rules for fixed assets. Accounts and useful lives are set on each category under Fixed assets → Asset categories.</p>
            </div>
          </div>
        </header>
        <AssetSettingsForm settings={setup.settings} canWrite={canWrite} />
      </div>
    </BookOneShell>
  );
}
