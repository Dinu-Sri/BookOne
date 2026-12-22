import { redirect } from 'next/navigation';
import { PayoutsScreen } from '@/components/hub/payouts-screen';
import { hubContext } from '@/lib/partner-hub-session';
import { hubPayouts } from '@/lib/partner-payouts';
import { hubPartner } from '@/lib/partners';
import { invoiceSettings } from '@/lib/platform-invoices';
import { resellerInvoices } from '@/lib/reseller-invoices';
import { WholesaleInvoices } from '@/components/resellers/hub-reseller';

export const metadata = { title: 'Payouts · Partner Hub' };
export const dynamic = 'force-dynamic';

/** Partner Hub → Payouts (docs/PARTNER_PROGRAMME_DESIGN.md 9.7, 9.11, 16.2): what is payable, what was paid, statements. */
export default async function HubPayoutsPage() {
  const ctx = await hubContext();
  if (!ctx) redirect('/login?from=/hub/payouts');
  if (!ctx.current) redirect('/hub');
  const p = await hubPartner(ctx.current.partnerId, ctx.user.userId);
  if (!p) redirect('/hub');
  const data = await hubPayouts(p.id, ctx.user.userId);
  if (!data) redirect('/hub');
  const resells = data.canSeeMoney && p.roles.some((r) => r.role === 'reseller' && !['applied', 'refused'].includes(r.status));
  const invoices = resells ? await resellerInvoices({ partnerId: p.id }) : [];
  const howToPay = resells ? (await invoiceSettings()).howToPay : '';
  return (
    <div className="hub-page">
      <PayoutsScreen
        partnerId={p.id}
        data={data}
        twoFactor={ctx.user.twoFactor}
        hasAccount={p.payoutAccounts.some((a) => a.status === 'verified')}
        wholesale={resells ? { unpaid: invoices.filter((i) => i.status === 'open').length, panel: <WholesaleInvoices invoices={invoices} howToPay={howToPay} /> } : null}
      />
    </div>
  );
}
