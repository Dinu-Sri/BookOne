import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { listParties, listPartyDuplicates, type PartyListFilter } from '@/app/actions/parties';
import { getTenantInfo } from '@/app/actions/workspace';
import { listProductDimensionOptions } from '@/app/actions/inventory';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { PartyDuplicatesCard } from '@/components/parties/party-duplicates-card';
import { PartyListScreen } from '@/components/parties/party-list';
import { jobCanWrite } from '@/lib/access';

interface SearchParams {
  q?: string;
  sort?: string;
  dir?: string;
  from?: string;
  to?: string;
  page?: string;
  brand?: string;
  location?: string;
}

export default async function CustomersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const filter: PartyListFilter = {
    kind: 'customer',
    q: params.q,
    status: 'active',
    sort: (params.sort as PartyListFilter['sort']) || 'name',
    dir: (params.dir as PartyListFilter['dir']) || 'asc',
    brandId: params.brand || undefined,
    locationId: params.location || undefined,
  };

  let tenant;
  let rows;
  try {
    [tenant, rows] = await Promise.all([getTenantInfo(), listParties(filter)]);
  } catch {
    redirect('/login');
  }
  // Merge needs an Owner/Admin grant; others never see the repair card.
  const dims = await listProductDimensionOptions().catch(() => ({ brands: [], locations: [] }));
  const duplicates = jobCanWrite(tenant, 'Team') ? await listPartyDuplicates().catch(() => []) : [];

  return (
    <BookOneShell active="Customers" tenant={tenant}>
      <PartyDuplicatesCard pairs={duplicates} back="/parties/customers" />
      <Suspense fallback={<div className="workspace">Loading…</div>}>
        <PartyListScreen role="customer" rows={rows} filter={filter} brands={dims.brands} locations={dims.locations} canWrite={jobCanWrite(tenant, 'Customers')} />
      </Suspense>
    </BookOneShell>
  );
}
