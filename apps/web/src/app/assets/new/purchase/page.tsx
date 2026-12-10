import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getAssetSetup, listAssets } from '@/app/actions/assets';
import { getTenantInfo } from '@/app/actions/workspace';
import { AddFromPurchaseForm } from '@/components/assets/asset-forms';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2 } from '@/components/module/list-page';
import { FormBackLink } from '@/components/ui/form-shell';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'Add assets from a purchase · BookOne' };

/** Purchases posted to an asset cost account and not yet (fully) in the register; pick one to add its assets. */
export default async function AddFromPurchasePage({ searchParams }: { searchParams: Promise<{ tx?: string; account?: string }> }) {
  const { tx, account } = await searchParams;
  let tenant;
  let setup;
  let register;
  try {
    [tenant, setup, register] = await Promise.all([getTenantInfo(), getAssetSetup(), listAssets()]);
  } catch {
    redirect('/login?from=/assets/new/purchase');
  }
  await assertScreenAccess('/assets', 'write');
  if (!tenant.modules?.assets || !jobCanWrite(tenant, 'Fixed assets')) redirect('/assets');
  const source = tx ? register.toAdd.find((p) => p.transactionId === tx && (!account || p.accountCode === account)) : undefined;
  // Fully added already (e.g. after its last asset): back to the waiting list.
  if (tx && !source) redirect('/assets/new/purchase');

  return (
    <BookOneShell active="Add asset" tenant={tenant}>
      <div className="workspace ux-page asset-form-page">
        <FormBackLink href={source ? '/assets/new/purchase' : '/assets/new'} parent={source ? 'Purchases to add' : 'Add asset'} />
        <h1 className="sr-only">{source ? 'Add an asset from a purchase' : 'Purchases to add'}</h1>
        {source ? (
          <AddFromPurchaseForm
            key={`${source.transactionId}:${source.left}`}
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
          <section className="ux-card" aria-label="Purchases to add">
            <div className="ux-card-head">
              <h2>Purchases to add</h2>
              <span>Posted to an asset cost account, not yet in the register</span>
            </div>
            {register.toAdd.length === 0 ? (
              <p className="ux-empty">
                Nothing waiting. Post a bill or cash purchase to a category’s cost account (marked “fixed asset”) and it appears here.{' '}
                <Link href="/purchase/expenses/new">New cash purchase</Link>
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
                          <Link href={`/assets/new/purchase?tx=${p.transactionId}&account=${p.accountCode}`} className="button secondary">
                            Add assets
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>
    </BookOneShell>
  );
}
