import { sriLankaToday } from '@/lib/sri-lanka-day';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getAssetSetup, listAssets } from '@/app/actions/assets';
import { getTenantInfo } from '@/app/actions/workspace';
import { OpeningAssetForm } from '@/components/assets/asset-forms';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2 } from '@/components/module/list-page';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'Add a fixed asset' };

export default async function NewAssetPage({ searchParams }: { searchParams: Promise<{ tx?: string; account?: string; category?: string }> }) {
  const { tx, account, category } = await searchParams;
  if (tx) redirect(`/assets/new/purchase?tx=${encodeURIComponent(tx)}${account ? `&account=${encodeURIComponent(account)}` : ''}`);
  let tenant;
  let setup;
  let register;
  try {
    [tenant, setup, register] = await Promise.all([getTenantInfo(), getAssetSetup(), listAssets()]);
  } catch {
    redirect('/login?from=/assets/new');
  }
  await assertScreenAccess('/assets', 'write');
  if (!tenant.modules?.assets || !jobCanWrite(tenant, 'Fixed assets')) redirect('/assets');
  const waiting = register.toAdd.length;
  const waitingTotal = register.toAdd.reduce((s, p) => s + p.left, 0);

  return (
    <BookOneShell active="Add asset" tenant={tenant}>
      <div className="workspace ux-page asset-form-page">
        <h1 className="sr-only">Add asset</h1>
        <section className="ux-card asset-source" aria-label="From a purchase">
          <div className="asset-source-text">
            <strong>Bought through BookOne?</strong>
            <span>
              {waiting
                ? `${waiting} purchase${waiting === 1 ? '' : 's'} (${formatLKR2(waitingTotal)}) posted to an asset account ${waiting === 1 ? 'is' : 'are'} waiting to be added.`
                : 'Post a bill or cash purchase to a category’s cost account (marked “fixed asset”); it then waits here to be added.'}
            </span>
          </div>
          <Link href="/assets/new/purchase" className={`button ${waiting ? 'primary' : 'secondary'}`}>
            Add from a purchase{waiting ? ` (${waiting})` : ''}
          </Link>
        </section>
        {setup.categories.length ? (
          <OpeningAssetForm categories={setup.categories} today={sriLankaToday()} categoryId={category} />
        ) : (
          <section className="ux-card">
            <p className="ux-empty">
              No asset categories yet. <Link href="/assets/categories">Set up Asset categories</Link> first.
            </p>
          </section>
        )}
      </div>
    </BookOneShell>
  );
}
