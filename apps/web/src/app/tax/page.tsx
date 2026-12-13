import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getCompanySettingsData } from '@/app/actions/company-settings';
import { getSalesSettings } from '@/app/actions/sales-settings';
import { listWithholding } from '@/app/actions/withholding';
import { getReports, getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2 } from '@/components/module/list-page';
import { Badge } from '@/components/ui/bookone-ui';

export const metadata = { title: 'Tax' };

const SCREENS: Array<{ label: string; href: string; text: string; needsPurchase?: boolean }> = [
  { label: 'VAT settings', href: '/tax/vat', text: 'VAT registration, rates, tax invoice numbers and VAT on shared costs.' },
  { label: 'Input VAT', href: '/tax/input-vat', text: 'VAT on purchases for exempt or shared use, and the year-end adjustment.', needsPurchase: true },
  { label: 'Withholding tax', href: '/tax/withholding', text: 'Tax kept from supplier payments, certificates and paying it to the IRD.', needsPurchase: true },
  { label: 'Tax numbers', href: '/tax/registrations', text: 'TIN, VAT and SVAT numbers as the tax office issued them.' },
];

/** Tax overview (v2.66.0). Each figure shows only to a job that can open the screen it comes from. */
export default async function TaxOverviewPage() {
  let tenant;
  let vat;
  let company;
  try {
    [tenant, vat, company] = await Promise.all([getTenantInfo(), getSalesSettings(), getCompanySettingsData().catch(() => null)]);
  } catch {
    redirect('/login?from=/tax');
  }
  const access = tenant.accessByLabel ?? {};
  const can = (label: string) => (access[label] ?? 'none') !== 'none';
  const purchaseOn = tenant.modules?.purchase !== false;
  const screens = SCREENS.filter((s) => can(s.label) && (!s.needsPurchase || purchaseOn));

  const [reports, wht] = await Promise.all([
    can('Reports') ? getReports('this_month').catch(() => null) : Promise.resolve(null),
    can('Withholding tax') && purchaseOn ? listWithholding().catch(() => null) : Promise.resolve(null),
  ]);
  const whtToPay = wht ? Math.round(wht.months.reduce((t, m) => t + m.toPay, 0) * 100) / 100 : null;
  const vatNumber = company?.tax?.vatNumber?.trim() || null;

  return (
    <BookOneShell active="Tax overview" tenant={tenant}>
      <div className="workspace ux-page set-page">
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">Tax</h1>
              <p className="tax-status">
                {vat.vatRegistered ? <Badge tone="success">VAT registered</Badge> : <Badge tone="neutral">Not VAT registered</Badge>}
                <span>
                  {vat.vatRegistered ? `VAT ${vat.vatRatePercent}%${vatNumber ? ` · VAT number ${vatNumber}` : ''}` : 'Invoices carry no VAT.'}
                </span>
              </p>
            </div>
          </div>
        </header>

        <div className="ux-split">
          <div className="ux-main set-stack">
            {reports || whtToPay !== null ? (
              <section className="ux-card" aria-labelledby="tax-month-title">
                <header className="ux-card-head">
                  <h2 id="tax-month-title">This month</h2>
                </header>
                <dl className="ux-statement tax-statement">
                  {reports ? (
                    <>
                      <div>
                        <dt>Output VAT (on sales)</dt>
                        <dd>{formatLKR2(reports.vat.outputVat)}</dd>
                      </div>
                      <div>
                        <dt>Input VAT (on purchases)</dt>
                        <dd>{formatLKR2(reports.vat.inputVat)}</dd>
                      </div>
                      <div className="is-total">
                        <dt>{reports.vat.netPayable < 0 ? 'VAT to claim back' : 'VAT to pay'}</dt>
                        <dd>{formatLKR2(Math.abs(reports.vat.netPayable))}</dd>
                      </div>
                    </>
                  ) : null}
                  {whtToPay !== null ? (
                    <div>
                      <dt>Withholding tax kept, not yet paid to the IRD</dt>
                      <dd>{formatLKR2(whtToPay)}</dd>
                    </div>
                  ) : null}
                </dl>
                {reports ? (
                  <p className="field-help tax-month-foot">
                    From the books. <Link href="/reports?report=vat">Open the VAT summary</Link>
                  </p>
                ) : null}
              </section>
            ) : null}

            <section className="ux-card" aria-labelledby="tax-screens-title">
              <header className="ux-card-head">
                <h2 id="tax-screens-title">Tax screens</h2>
              </header>
              <ul className="tax-links">
                {screens.map((s) => (
                  <li key={s.href}>
                    <Link href={s.href}>{s.label}</Link>
                    <span>{s.text}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <aside className="ux-guide set-guide" aria-label="About the Tax menu">
            <h2>Good to know</h2>
            <p>VAT, input VAT, withholding tax and your tax numbers used to sit under Company, Sales settings and Purchase. Old links still work.</p>
            <p>These figures come from your books. Your accountant files the returns.</p>
          </aside>
        </div>
      </div>
    </BookOneShell>
  );
}
