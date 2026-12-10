import { redirect } from 'next/navigation';
import { getStocktakeFormData } from '@/app/actions/stocktakes';
import { getTenantInfo } from '@/app/actions/workspace';
import { StartStocktakeForm } from '@/components/inventory/stocktake-forms';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { todayString } from '@/components/module/list-page';
import { FormBackLink } from '@/components/ui/form-shell';
import { assertScreenAccess } from '@/lib/access';

export const metadata = { title: 'Start stocktake' };

export default async function StartStocktakePage() {
  let tenant;
  let data;
  try {
    [tenant, data] = await Promise.all([getTenantInfo(), getStocktakeFormData()]);
  } catch {
    redirect('/login?from=/inventory/stocktakes/new');
  }
  await assertScreenAccess('/inventory/stocktakes', 'write');
  return (
    <BookOneShell active="Stocktakes" tenant={tenant}>
      <div className="workspace ux-page">
        <FormBackLink href="/inventory/stocktakes" parent="Stocktakes" />
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">Start stocktake</h1>
              <p>Choose a location and what to count. The expected quantities are taken the moment counting starts.</p>
            </div>
          </div>
        </header>
        <div className="ux-split">
          <StartStocktakeForm locations={data.locations} products={data.products} categories={data.categories} today={todayString()} costingMethod={data.costingMethod} />
          <aside className="ux-guide" aria-label="Before you start">
            <h2>Before you start</h2>
            <p>
              <strong>The location is held:</strong> from the moment you start until counting finishes, sales, receipts, POS, transfers and
              adjustments there are refused. Finish counting promptly.
            </p>
            <p>
              <strong>Full count:</strong> every product with a stock record at the location. Products found on the shelf that are not on the
              list can be added while counting.
            </p>
            <p>
              <strong>Not counted here:</strong> rental fleet and services. Stock with no location is counted as <strong>Default (no location)</strong>.
            </p>
          </aside>
        </div>
      </div>
    </BookOneShell>
  );
}
