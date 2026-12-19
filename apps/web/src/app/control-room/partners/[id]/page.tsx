import { notFound, redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { PartnerScreen } from '@/components/control-room/partners-console';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { isPlatformAdmin } from '@/lib/platform-admin';
import { partnerForOperator } from '@/lib/partners';
import { partnerCommission } from '@/lib/referrals';

export const metadata = { title: 'Partner · Control Room' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Control Room → Partners → one partner (docs/PARTNER_PROGRAMME_DESIGN.md 7.1 step 6): review and decisions. */
export default async function ControlRoomPartnerPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/control-room/partners');
  }
  if (!isPlatformAdmin(tenant)) redirect('/');
  const { id } = await params;
  const { tab } = await searchParams;
  if (!UUID.test(id)) notFound();
  const p = await partnerForOperator(id);
  if (!p) notFound();
  const commission = await partnerCommission(p.id);
  return (
    <BookOneShell active="Partners" tenant={tenant}>
      <div className="workspace ux-page">
        <h1 className="sr-only">{p.legalName}</h1>
        <PartnerScreen partner={p} initial={tab} commission={commission} />
      </div>
    </BookOneShell>
  );
}
