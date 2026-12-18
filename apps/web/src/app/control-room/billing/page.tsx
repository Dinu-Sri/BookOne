import { redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { BillingPrices, BillingSettingsForm, BillingSubscriptions } from '@/components/control-room/billing-console';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { Badge } from '@/components/ui/bookone-ui';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { daysUntil, formatPriceText } from '@/lib/billing-words';
import { isPlatformAdmin } from '@/lib/platform-admin';
import { billingSettings, listPrices, listSubscriptions } from '@/lib/platform-billing';

export const metadata = { title: 'Billing · Control Room' };
export const dynamic = 'force-dynamic';

/**
 * Control Room → Billing (P0b, docs/PARTNER_PROGRAMME_DESIGN.md 6.1, 6.5, 6.11): every company's subscription, the
 * licence and add-on prices (versioned) and the billing settings. Invoices and payments come in P0c.
 */
export default async function ControlRoomBillingPage() {
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/control-room/billing');
  }
  if (!isPlatformAdmin(tenant)) redirect('/');

  const [subscriptions, prices, settings] = await Promise.all([listSubscriptions(), listPrices(), billingSettings()]);
  const endingSoon = subscriptions.filter((s) => s.status === 'trial' && (daysUntil(s.trialEndsAt) ?? 99) <= 7).length;
  const without = subscriptions.filter((s) => !s.status).length;
  const attention = endingSoon + without;
  const licence = prices.find((p) => p.productCode === 'licence' && p.audience === 'public' && p.period === 'month' && p.standing === 'current');
  const wholesale = prices.find((p) => p.productCode === 'licence' && p.audience === 'wholesale' && p.period === 'month' && p.standing === 'current');
  const count = (status: string) => subscriptions.filter((s) => s.status === status && !s.extraOf).length;
  const upcoming = prices.filter((p) => p.standing === 'upcoming').length;

  return (
    <BookOneShell active="Billing" tenant={tenant}>
      <div className="workspace ux-page cr-billing">
        <h1 className="sr-only">Billing</h1>
        <ScreenTabs
          label="Billing"
          head={
            <div className="screen-head">
              <p className="cr-billing-head">
                <span>
                  Licence <strong>{licence ? formatPriceText(licence.amount) : '—'}</strong> a month
                  {wholesale ? <> · partners {formatPriceText(wholesale.amount)}</> : null} + VAT
                </span>
                <span>
                  <Badge tone="success">{count('active')} active</Badge> <Badge tone="info">{count('trial')} on trial</Badge>{' '}
                  <Badge tone="neutral">{count('complimentary')} complimentary</Badge>
                </span>
              </p>
            </div>
          }
          tabs={[
            { id: 'subscriptions', label: 'Subscriptions', count: attention || undefined, tone: attention ? 'warning' : undefined },
            { id: 'prices', label: 'Prices', count: upcoming || undefined },
            { id: 'settings', label: 'Settings' },
          ]}
          panels={{
            subscriptions: <BillingSubscriptions rows={subscriptions} />,
            prices: <BillingPrices prices={prices} />,
            settings: <BillingSettingsForm settings={settings} />,
          }}
        />
      </div>
    </BookOneShell>
  );
}
