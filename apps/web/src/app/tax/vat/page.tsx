import { TAX_INVOICE_CODE_PATTERN, TAX_INVOICE_CODE_RULE } from '@bookone/accounting';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSalesSettings, saveVatSettingsFromForm } from '@/app/actions/sales-settings';
import { getInputVatSettingsForPage } from '@/app/actions/input-vat';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { SelectRow, SettingsForm, SettingsSection, SwitchRow, TextRow } from '@/components/settings/settings-kit';
import { InputVatSettingsCard } from '@/components/settings/input-vat-settings-card';
import { jobCanWrite } from '@/lib/access';

export const metadata = { title: 'VAT settings' };

/** Tax → VAT settings (v2.66.0): the VAT part of Sales settings and the VAT on shared costs card, under the Sales settings permission. */
export default async function VatSettingsPage() {
  let tenant;
  let settings;
  try {
    [tenant, settings] = await Promise.all([getTenantInfo(), getSalesSettings()]);
  } catch {
    redirect('/login?from=/tax/vat');
  }
  const inputVat = settings.vatRegistered ? await getInputVatSettingsForPage().catch(() => null) : null;
  const canWrite = jobCanWrite(tenant, 'VAT settings');

  return (
    <BookOneShell active="VAT settings" tenant={tenant}>
      <div className="workspace ux-page set-page">
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">VAT settings</h1>
              <p>Whether you are VAT registered, your VAT rates and how tax invoices are numbered.</p>
            </div>
          </div>
        </header>

        <div className="ux-split">
          <div className="ux-main set-stack">
            <SettingsForm
              id="vat-settings"
              action={canWrite ? saveVatSettingsFromForm : undefined}
              title="VAT"
              saveLabel="Save VAT settings"
              readOnly={!canWrite}
              readOnlyNote="Read only: this job cannot change VAT settings."
            >
              <SettingsSection title="Registration and rates">
                <SwitchRow
                  name="vatRegistered"
                  label="VAT registered"
                  help="Turns on tax invoices for office invoices and the POS."
                  defaultChecked={settings.vatRegistered}
                />
                <TextRow name="vatRatePercent" label="VAT rate %" help="For local tax invoices." inputMode="decimal" defaultValue={settings.vatRatePercent} />
                <TextRow name="exportVatRatePercent" label="Export VAT rate %" inputMode="decimal" defaultValue={settings.exportVatRatePercent} />
              </SettingsSection>
              <SettingsSection title="Tax invoice numbers" help="The form set by gazette 2481/22. Invoices already issued keep their numbers.">
                <TextRow
                  name="taxInvoiceDeptCode"
                  label="Branch or unit code"
                  help={`Up to 15 letters and numbers, with at least one number. Numbers look like 26JUL_${settings.taxInvoiceDeptCode}_1.`}
                  defaultValue={settings.taxInvoiceDeptCode}
                  rule={{ pattern: TAX_INVOICE_CODE_PATTERN, message: TAX_INVOICE_CODE_RULE, maxLength: 15 }}
                />
                <SelectRow
                  name="taxInvoiceSerialReset"
                  wide
                  label="Last part of the number"
                  help="The gazette allows a restart only where it is necessary."
                  defaultValue={settings.taxInvoiceSerialReset}
                  options={[
                    { value: 'never', label: 'Continue each month (recommended)' },
                    { value: 'monthly', label: 'Restart each month' },
                    { value: 'yearly', label: 'Restart each year' },
                  ]}
                />
              </SettingsSection>
              <SettingsSection title="Delivery fees" help="The delivery fee your websites charge customers.">
                <SelectRow
                  name="vatOnDelivery"
                  wide
                  label="VAT on delivery fees"
                  help="With VAT, the fee is taxed like the goods."
                  defaultValue={settings.vatOnDelivery ? '1' : '0'}
                  options={[
                    { value: '1', label: 'Charge VAT (recommended)' },
                    { value: '0', label: 'Outside VAT' },
                  ]}
                />
              </SettingsSection>
            </SettingsForm>

            {inputVat ? (
              <InputVatSettingsCard settings={inputVat.settings} expenseAccounts={inputVat.expenseAccounts} readOnly={!canWrite} />
            ) : (
              <p className="set-notice">VAT on shared costs appears here once the company is VAT registered.</p>
            )}
          </div>

          <aside className="ux-guide set-guide" aria-label="About VAT settings">
            <h2>Good to know</h2>
            <p>A change applies to documents saved after it. Posted invoices and purchases keep the VAT they were posted with.</p>
            <p>
              Your VAT and TIN numbers are on <Link href="/tax/registrations">Tax numbers</Link>. What you owe each month is in{' '}
              <Link href="/reports?report=vat">Reports → VAT summary</Link>.
            </p>
          </aside>
        </div>
      </div>
    </BookOneShell>
  );
}
