import { redirect } from 'next/navigation';
import { getDocumentFormOptions } from '@/app/actions/documents';
import { listPhysicalProductOptions, listProductDimensionOptions } from '@/app/actions/inventory';
import { getTenantInfo } from '@/app/actions/workspace';
import { AdjustmentForm } from '@/components/inventory/adjustment-form';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { todayString } from '@/components/module/list-page';

export default async function NewAdjustmentPage() {
  let tenant;
  let products;
  let dimensions;
  let options;
  try {
    [tenant, products, dimensions, options] = await Promise.all([
      getTenantInfo(),
      listPhysicalProductOptions(),
      listProductDimensionOptions(),
      getDocumentFormOptions(),
    ]);
  } catch {
    redirect('/login');
  }

  return (
    <BookOneShell active="Stock Adjustments" tenant={tenant}>
      <div className="workspace party-workspace">
        <AdjustmentForm today={todayString()} products={products} locations={dimensions.locations} expenseAccounts={options.expenseAccounts} />
      </div>
    </BookOneShell>
  );
}
