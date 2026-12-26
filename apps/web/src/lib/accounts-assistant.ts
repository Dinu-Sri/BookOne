import 'server-only';
import { addMonths } from '@bookone/accounting';
import type { AccountsPort } from '@bookone/agent-bridge';
import { withTenantContext } from '@bookone/db';
import { nextRelease, schedules } from '@/lib/deferred-revenue';
import { fxSettingsOf, lastRates, monthView, openOn, revaluationDue } from '@/lib/foreign-currency';
import { sriLankaMonth, sriLankaToday } from '@/lib/sri-lanka-day';

/** What assistants may read of deferred revenue and foreign currency (AgentBridge). Amounts are cents. */
export const webAccountsPort = (): AccountsPort => ({
  deferredRevenue: (tenantId, { status }) =>
    withTenantContext(tenantId, async () => {
      const all = await schedules(tenantId);
      const next = nextRelease(all);
      return {
        ok: true,
        stillToEarnMinor: all.reduce((t, s) => t + s.left, 0),
        nextRelease: next.month ? { month: next.month, monthHasEnded: next.ready, amountMinor: next.total, lines: next.lines.length } : null,
        items: all.filter((s) => !status || s.state === status).map((s) => ({
          customer: s.customer, invoice: s.invoice, description: s.description, firstMonth: s.firstMonth, months: s.months, incomeAccount: s.income.code, billedMinor: s.amount, stillToEarnMinor: s.left, status: s.state,
        })),
      };
    }),
  foreignCurrency: (tenantId, { month = addMonths(sriLankaMonth(), -1) }) =>
    withTenantContext(tenantId, async () => {
      const settings = await fxSettingsOf(tenantId);
      const view = await monthView(tenantId, month);
      return {
        ok: true,
        switchedOn: settings.on,
        monthEndValuation: settings.revalue,
        lastRates: Object.values(await lastRates(tenantId)),
        open: (await openOn(tenantId, sriLankaToday())).map((l) => ({
          document: l.number, documentType: l.documentType, date: l.date, party: l.party, side: l.side, currency: l.currency, openForeignMinor: l.foreign, rate: l.rate, inTheBooksLkrMinor: l.carrying,
        })),
        month: { month, stillToValue: await revaluationDue(tenantId, month), openAtMonthEnd: view.lines.length, posted: view.runs.map((r) => ({ currency: r.currency, rate: r.rate, gainMinor: r.gain, postedOn: r.on })) },
      };
    }),
});
