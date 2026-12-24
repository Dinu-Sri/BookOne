import { redirect } from 'next/navigation';
import { listProductDimensionOptions } from '@/app/actions/inventory';
import { getTenantInfo } from '@/app/actions/workspace';
import { ProductImport } from '@/components/inventory/product-import';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { probeModuleWriteDetail } from '@/lib/module-access';

export const metadata = { title: 'Import products' };

export default async function ProductImportPage() {
  let tenant;
  let locations: { id: string; name: string }[] = [];
  let canWrite = false;
  try {
    const [info, dims, write] = await Promise.all([getTenantInfo(), listProductDimensionOptions(), probeModuleWriteDetail('inventory')]);
    tenant = info;
    locations = dims.locations;
    canWrite = write.canWrite;
  } catch {
    redirect('/login?from=/inventory/products/import');
  }
  if (!canWrite) redirect('/inventory/products');
  return (
    <BookOneShell active="Products" tenant={tenant}>
      <ProductImport locations={locations} />
    </BookOneShell>
  );
}
