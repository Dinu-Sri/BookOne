import { notFound, redirect } from 'next/navigation';
import { listStocktakeSchedules } from '@/app/actions/stocktake-schedules';
import { getStocktakeFormData } from '@/app/actions/stocktakes';
import { getTenantInfo } from '@/app/actions/workspace';
import { ScheduleForm, ScheduleGuide } from '@/components/inventory/stocktake-schedule-forms';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { FormBackLink } from '@/components/ui/form-shell';
import { assertScreenAccess } from '@/lib/access';

export const metadata = { title: 'Edit schedule' };

const colomboToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo' }).format(new Date());

export default async function EditStocktakeSchedulePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let tenant;
  let data;
  let schedules;
  try {
    [tenant, data, schedules] = await Promise.all([getTenantInfo(), getStocktakeFormData(), listStocktakeSchedules()]);
  } catch {
    redirect(`/login?from=/inventory/stocktakes/schedules/${id}`);
  }
  await assertScreenAccess('/inventory/stocktakes', 'write');
  const schedule = schedules.find((s) => s.id === id);
  if (!schedule) notFound();
  return (
    <BookOneShell active="Stocktakes" tenant={tenant}>
      <div className="workspace ux-page">
        <FormBackLink href="/inventory/stocktakes?tab=scheduled" parent="Stocktakes" />
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">{schedule.name}</h1>
              <p>Change where, what and when. The next reminder follows the new date.</p>
            </div>
          </div>
        </header>
        <div className="ux-split">
          <ScheduleForm schedule={schedule} places={data.locations} categories={data.categories} today={colomboToday()} />
          <ScheduleGuide />
        </div>
      </div>
    </BookOneShell>
  );
}
