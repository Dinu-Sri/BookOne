import { sriLankaToday } from '@/lib/sri-lanka-day';
import { redirect } from 'next/navigation';
import { getStocktakeFormData } from '@/app/actions/stocktakes';
import { getTenantInfo } from '@/app/actions/workspace';
import { ScheduleForm, ScheduleGuide } from '@/components/inventory/stocktake-schedule-forms';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { FormBackLink } from '@/components/ui/form-shell';
import { assertScreenAccess } from '@/lib/access';

export const metadata = { title: 'Schedule counts' };


export default async function NewStocktakeSchedulePage() {
  let tenant;
  let data;
  try {
    [tenant, data] = await Promise.all([getTenantInfo(), getStocktakeFormData()]);
  } catch {
    redirect('/login?from=/inventory/stocktakes/schedules/new');
  }
  await assertScreenAccess('/inventory/stocktakes', 'write');
  return (
    <BookOneShell active="Stocktakes" tenant={tenant}>
      <div className="workspace ux-page">
        <FormBackLink href="/inventory/stocktakes?tab=scheduled" parent="Stocktakes" />
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">Schedule counts</h1>
              <p>Count the same places on a regular date. BookOne reminds you before it is due; you start it with one click.</p>
            </div>
          </div>
        </header>
        <div className="ux-split">
          <ScheduleForm places={data.locations} categories={data.categories} today={sriLankaToday()} />
          <ScheduleGuide />
        </div>
      </div>
    </BookOneShell>
  );
}
