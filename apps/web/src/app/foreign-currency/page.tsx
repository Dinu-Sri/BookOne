import { addMonths } from '@bookone/accounting';
import { withTenantContext } from '@bookone/db';
import { ForeignCurrencyScreen } from '@/components/accounting/foreign-currency-screen';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { accountsScreenAccess } from '@/lib/accounts-screen-access';
import { monthEnd } from '@/lib/assets';
import { fxSettingsOf, lastRates, monthView, openOn, ratesOf, realisedGains, revaluationDue } from '@/lib/foreign-currency';
import { sriLankaMonth, sriLankaToday } from '@/lib/sri-lanka-day';

export const metadata = { title: 'Foreign currency' };

/** Accounting → Foreign currency: what is open in another currency, the rates, month end and the exchange differences. */
export default async function ForeignCurrencyPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { tenant, tenantId, canWrite } = await accountsScreenAccess('/foreign-currency');
  const asked = (await searchParams).month;
  const today = sriLankaToday();
  const thisMonth = sriLankaMonth();
  const lastEnded = monthEnd(thisMonth) === today ? thisMonth : addMonths(thisMonth, -1);
  const month = asked && /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) && asked <= thisMonth ? asked : lastEnded;
  const data = await withTenantContext(tenantId, async () => {
    const settings = await fxSettingsOf(tenantId);
    return {
      settings,
      open: await openOn(tenantId, today),
      rates: await ratesOf(tenantId),
      last: await lastRates(tenantId),
      view: await monthView(tenantId, month),
      closing: await lastRates(tenantId, monthEnd(month)),
      due: await revaluationDue(tenantId, lastEnded),
      gains: await realisedGains(tenantId),
    };
  });
  return (
    <BookOneShell active="Foreign currency" tenant={tenant}>
      <ForeignCurrencyScreen key={month} {...data} today={today} lastDay={monthEnd(month)} months={Array.from({ length: 24 }, (_, i) => addMonths(lastEnded, -i))} canWrite={canWrite} />
    </BookOneShell>
  );
}
