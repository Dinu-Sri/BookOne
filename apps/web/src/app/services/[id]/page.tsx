import { notFound, redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { OfferView } from '@/components/services/market-screens';
import { isId, offerDetail } from '@/lib/marketplace';
import { customerViewer } from '@/lib/support-viewer';

export const metadata = { title: 'Service' };
export const dynamic = 'force-dynamic';

export default async function ServicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let tenant: Awaited<ReturnType<typeof getTenantInfo>>;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/services');
  }
  if (tenant.externalAccess) redirect('/?denied=1');
  const v = await customerViewer();
  const d = isId(id) ? await offerDetail(id, v.tenantId) : null;
  if (!d) notFound();
  return (
    <BookOneShell active="Find a service" tenant={tenant}>
      <div className="workspace ux-page">
        <OfferView d={d} canBuy={v.buyer} />
      </div>
    </BookOneShell>
  );
}
