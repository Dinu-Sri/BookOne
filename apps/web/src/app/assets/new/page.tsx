import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getAssetSetup, listAssets } from '@/app/actions/assets';
import { getTenantInfo } from '@/app/actions/workspace';
import { AddFromPurchaseForm, OpeningAssetForm } from '@/components/assets/asset-forms';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2 } from '@/components/module/list-page';
import { FormBackLink } from '@/components/ui/form-shell';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'Add a fixed asset · BookOne' };

export default async function NewAssetPage({ searchParams }: { searchParams: Promise<{ tx?: string; account?: string }> }) {
  const { tx, account } = await searchParams;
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
    <BookOneShell active="Add asset" tenant={tenant}>
      <div className="workspace ux-page asset-form-page">
        {source ? <FormBackLink href="/assets/new" parent="Add asset" /> : null}
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">{source ? 'Add an asset from a purchase' : 'Add asset'}</h1>
              <p>
                {source
                  ? 'The purchase is already posted; this puts it in the register so it is depreciated each month. Nothing new is posted.'
                  : 'Buy the asset with a bill or cash purchase posted to its category cost account, then add it here. For an asset bought before the company started in BookOne, use the form below.'}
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
          <>
            <section className="ux-card" aria-label="Purchases to add">
              <div className="ux-card-head">
                <h2>From a purchase</h2>
                <span>Posted to an asset cost account, not yet in the register</span>
              </div>
              {register.toAdd.length === 0 ? (
                <p className="ux-empty">
                  {setup.categories.length === 0 ? (
                    <>
                      No categories yet. Add one under <Link href="/assets/categories">Asset categories</Link> first.
                    </>
                  ) : (
                    'No purchases to add. Post a bill or cash purchase to a category cost account and it appears here.'
                  )}
                </p>
              ) : (
                <div className="table-wrap">
                  <table className="table asset-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Purchase</th>
                        <th>Account</th>
                        <th className="num">Not yet added</th>
                        <th aria-label="Action" />
                      </tr>
                    </thead>
                    <tbody>
                      {register.toAdd.map((p) => (
                        <tr key={`${p.transactionId}:${p.accountId}`}>
                          <td>{p.date}</td>
                          <td className="asset-wrap">{[p.document, p.party].filter(Boolean).join(' · ') || p.description || 'Entry'}</td>
                          <td>
                            {p.accountCode} {p.accountName}
                          </td>
                          <td className="num">{formatLKR2(p.left)}</td>
                          <td className="asset-act">
                            <Link href={`/assets/new?tx=${p.transactionId}&account=${p.accountCode}`}>Add asset</Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            {setup.categories.length ? <OpeningAssetForm categories={setup.categories} today={new Date().toISOString().slice(0, 10)} /> : null}
          </>
        )}
      </div>
    </BookOneShell>
  );
}
