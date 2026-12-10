import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { listDisposals } from '@/app/actions/assets';
import { getTenantInfo } from '@/app/actions/workspace';
import { DisposalList } from '@/components/assets/asset-list';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { assertScreenAccess } from '@/lib/access';

export const metadata = { title: 'Asset disposals · BookOne' };

export default async function AssetDisposalsPage() {
  let tenant;
  let disposals: Awaited<ReturnType<typeof listDisposals>>;
  try {
    [tenant, disposals] = await Promise.all([getTenantInfo(), listDisposals()]);
  } catch {
    redirect('/login?from=/assets/disposals');
  }
  await assertScreenAccess('/assets', 'read');

  return (
    <BookOneShell active="Disposals" tenant={tenant}>
      <h1 className="sr-only">Disposals</h1>
      <Suspense fallback={<div className="workspace">Loading…</div>}>
        <DisposalList rows={disposals} />
      </Suspense>
    </BookOneShell>
  );
}
