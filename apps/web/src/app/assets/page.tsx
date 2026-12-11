import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { getAssetSetup, listAssets } from '@/app/actions/assets';
import { getAssetPlaces } from '@/app/actions/asset-tracking';
import { getTenantInfo } from '@/app/actions/workspace';
import { AssetRegisterList } from '@/components/assets/asset-list';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';
import { registerRows } from '@/lib/asset-rows';

export const metadata = { title: 'Asset register' };

export default async function AssetsPage() {
  let tenant;
  let register;
  let setup;
  let places;
  try {
    [tenant, register, setup, places] = await Promise.all([getTenantInfo(), listAssets(), getAssetSetup(), getAssetPlaces()]);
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
          rows={registerRows(register.assets, setup.settings.verifyEveryMonths)}
          categories={setup.categories.map((c) => ({ id: c.id, name: c.name }))}
          locations={places.locations.map((l) => ({ id: l.id, name: l.name }))}
          toAdd={register.toAdd.length}
          nextMonth={register.nextMonth}
          canWrite={canWrite}
        />
      </Suspense>
    </BookOneShell>
  );
}
