import { notFound, redirect } from 'next/navigation';
import { getAssetSetup, listAssets } from '@/app/actions/assets';
import { getTenantInfo } from '@/app/actions/workspace';
import { AddFromPurchaseForm, OpeningAssetForm } from '@/components/assets/asset-forms';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { FormBackLink } from '@/components/ui/form-shell';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'Add a fixed asset · BookOne' };

export default async function NewAssetPage({ searchParams }: { searchParams: Promise<{ tx?: string; account?: string; opening?: string }> }) {
  const { tx, account, opening } = await searchParams;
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
  const source = tx ? register.toAdd.find((p) => p.transactionId === tx && (!account || p.accountCode === account)) : undefined;
  if (tx && !source) notFound();

  return (
    <BookOneShell active="Fixed assets" tenant={tenant}>
      <div className="workspace ux-page asset-form-page">
        <FormBackLink href="/assets" parent="Fixed assets" />
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">{source ? 'Add an asset from a purchase' : 'Add an asset owned before BookOne'}</h1>
              <p>
                {source
                  ? 'The purchase is already posted; this puts it in the register so it is depreciated each month. Nothing new is posted.'
                  : opening
                    ? 'For assets bought before the company started in BookOne, with their depreciation so far.'
                    : 'Choose a purchase under Bought, not yet in the register, or add an asset owned before BookOne.'}
              </p>
            </div>
          </div>
        </header>
        {source ? (
          <AddFromPurchaseForm
            source={{
              transactionId: source.transactionId,
              accountCode: source.accountCode,
              left: source.left,
              date: source.date,
              label: [source.document, source.party].filter(Boolean).join(' · ') || source.description || 'the purchase',
            }}
            categories={setup.categories}
          />
        ) : (
          <OpeningAssetForm categories={setup.categories} today={new Date().toISOString().slice(0, 10)} />
        )}
      </div>
    </BookOneShell>
  );
}
