import { notFound } from 'next/navigation';
import { deferralMonths } from '@bookone/accounting';
import { withTenantContext } from '@bookone/db';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { DeferredSchedulePage } from '@/components/sales/deferred-schedule-page';
import { accountsScreenAccess } from '@/lib/accounts-screen-access';
import { schedules } from '@/lib/deferred-revenue';

export const metadata = { title: 'Deferred revenue' };

export default async function SchedulePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { tenant, tenantId } = await accountsScreenAccess(`/sales/deferred-revenue/${id}`);
  const [schedule] = await withTenantContext(tenantId, () => schedules(tenantId, { scheduleId: id }));
  if (!schedule) notFound();
  return (
    <BookOneShell active="Deferred revenue" tenant={tenant}>
      <DeferredSchedulePage schedule={schedule} months={schedule.state === 'reversed' ? [] : deferralMonths(schedule)} />
    </BookOneShell>
  );
}
