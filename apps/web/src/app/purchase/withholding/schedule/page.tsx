import { redirect } from 'next/navigation';
import { getWithholdingSchedule } from '@/app/actions/withholding';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2 } from '@/components/module/list-page';
import { PrintSheetButton } from '@/components/print/print-sheet-button';
import { WhtScheduleTable } from '@/components/purchase/wht-schedule-table';
import { FormBackLink } from '@/components/ui/form-shell';
import { assertScreenAccess } from '@/lib/access';

export const metadata = { title: 'Withholding tax schedule' };

/** Printable monthly schedule to send to the IRD with the payment. */
export default async function WithholdingSchedulePage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { month = '' } = await searchParams;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) redirect('/purchase/withholding');
  let tenant;
  let schedule;
  try {
    [tenant, schedule] = await Promise.all([getTenantInfo(), getWithholdingSchedule(month)]);
  } catch {
    redirect(`/login?from=/purchase/withholding/schedule?month=${month}`);
  }
  await assertScreenAccess('/purchase/withholding', 'read');

  return (
    <BookOneShell active="Withholding tax" tenant={tenant}>
      <div className="workspace ux-page wht-cert wht-schedule-page">
        <div className="wht-cert-actions">
          <FormBackLink href={`/purchase/withholding?month=${month}#schedule`} parent="Withholding tax" />
        </div>
        <section className="ux-card wht-sheet" aria-label="Withholding tax schedule">
          <header className="wht-sheet-head">
            <div>
              <h1>Withholding tax schedule · {month}</h1>
              <p>
                {schedule.company.name}
                {schedule.company.tin ? ` · TIN ${schedule.company.tin}` : ' · TIN not set in Company profile'}
                {schedule.company.address ? ` · ${schedule.company.address}` : ''}
              </p>
            </div>
            <div className="wht-cert-actions">
              <a className="button secondary" href={`/api/withholding/schedule?month=${month}`}>
                Download CSV
              </a>
              <PrintSheetButton label="Print schedule" className="button primary" />
            </div>
          </header>
          <dl className="ux-statement wht-sheet-sum">
            <div>
              <dt>Tax kept in {month} </dt>
              <dd>{formatLKR2(schedule.total.taxKept)}</dd>
            </div>
            <div>
              <dt>Due to the IRD by </dt>
              <dd>{schedule.dueOn}</dd>
            </div>
            <div className="is-total">
              <dt>Paid to the IRD </dt>
              <dd>{schedule.remittance ? `${schedule.remittance.on}${schedule.remittance.reference ? ` · ${schedule.remittance.reference}` : ''}` : 'Not yet'}</dd>
            </div>
          </dl>
          {schedule.missingId.length ? (
            <p className="field-error wht-msg" role="alert">
              No TIN or NIC for {schedule.missingId.join(', ')}. Add one on the supplier (Tax tab) before sending the schedule.
            </p>
          ) : null}
          <WhtScheduleTable schedule={schedule} />
          <div className="wht-cert-sign">
            <span>Prepared by</span>
            <span>Authorised signature</span>
          </div>
        </section>
      </div>
    </BookOneShell>
  );
}
