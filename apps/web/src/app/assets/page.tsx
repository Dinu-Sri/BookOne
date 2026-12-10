import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { getAssetSetup, listAssets } from '@/app/actions/assets';
import { getTenantInfo } from '@/app/actions/workspace';
import { AssetRegisterList } from '@/components/assets/asset-list';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';
import { registerRows } from '@/lib/asset-rows';

export const metadata = { title: 'Asset register · BookOne' };

export default async function AssetsPage() {
  let tenant;
  let register;
  let setup;
  try {
    [tenant, register, setup] = await Promise.all([getTenantInfo(), listAssets(), getAssetSetup()]);
  } catch {
    redirect('/login?from=/assets');
  }
  await assertScreenAccess('/assets', 'read');
  const canWrite = Boolean(tenant.modules?.assets) && jobCanWrite(tenant, 'Fixed assets');

  return (
    <BookOneShell active="Asset register" tenant={tenant}>
      <h1 className="sr-only">Asset register</h1>
      <Suspense fallback={<div className="workspace">Loading…</div>}>
        <AssetRegisterList
          rows={registerRows(register.assets)}
          categories={setup.categories.map((c) => ({ id: c.id, name: c.name }))}
          toAdd={register.toAdd.length}
          nextMonth={register.nextMonth}
          canWrite={canWrite}
        />
      </Suspense>
    </BookOneShell>
  );
}
