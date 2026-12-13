'use client';

import { useState } from 'react';
import { saveInputVatSettingsFromForm } from '@/app/actions/input-vat';
import { SelectRow, SettingsForm, SettingsSection, SwitchRow, TextRow } from '@/components/settings/settings-kit';

type Settings = {
  enabled: boolean;
  ratioMethod: 'month_to_date' | 'fixed';
  provisionalRatioBp: number | null;
  deMinimis: number;
  blockedTo: 'cost' | 'account';
  blockedAccountCode: string | null;
  adjustmentAccountCode: string;
};

/**
 * Company → Sales → VAT on shared costs (docs/INPUT_VAT_APPORTIONMENT_DESIGN.md sections 6 and 12). Each choice Sri Lankan practice
 * leaves open is a setting with the recommended default. Saved settings apply to purchases posted from then on, never the past.
 */
export function InputVatSettingsCard({
  settings,
  expenseAccounts,
  readOnly,
}: {
  settings: Settings;
  expenseAccounts: { code: string; name: string }[];
  readOnly: boolean;
}) {
  const [blockedTo, setBlockedTo] = useState(settings.blockedTo);
  const [method, setMethod] = useState(settings.ratioMethod);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const accountOptions = expenseAccounts.map((a) => ({ value: a.code, label: `${a.code} ${a.name}` }));
  const adjustmentOptions = accountOptions.some((a) => a.value === '6970')
    ? accountOptions
    : [{ value: '6970', label: '6970 Input VAT apportionment adjustment (created on first use)' }, ...accountOptions];
  return (
    <>
      <SettingsForm
        id="input-vat-settings"
        title="VAT on shared costs"
        sentence="For a company that sells both taxable and exempt goods: how much input VAT it may claim on its costs."
        saveLabel="Save VAT on shared costs"
        readOnly={readOnly}
        readOnlyNote="Read only: this job cannot change sales settings."
        action={async (formData) => {
          setResult(null);
          const r = await saveInputVatSettingsFromForm(formData);
          setResult(r.ok ? { ok: true, text: 'Saved. Purchases posted from now on use these settings.' } : { ok: false, text: r.error });
        }}
      >
        <SettingsSection title="Claiming input VAT" help="When this is on, every bill, cash purchase and expense with VAT says what its VAT is for.">
          <SwitchRow
            name="enabled"
            label="We make both taxable and exempt sales"
            help="Claim all VAT on costs for taxable sales, none on costs for exempt sales, and the taxable share on shared costs."
            defaultChecked={settings.enabled}
          />
          <SelectRow
            name="ratioMethod"
            label="Taxable share of shared costs"
            help="The share is corrected to the year's actual sales by the year-end adjustment."
            defaultValue={settings.ratioMethod}
            onValue={(v) => setMethod(v === 'month_to_date' ? 'month_to_date' : 'fixed')}
            options={[
              { value: 'fixed', label: 'A fixed provisional ratio', description: 'Recommended. Set from last year or an estimate.' },
              { value: 'month_to_date', label: "This month's sales so far", description: 'Taxable sales of the month up to the bill date over all sales.' },
            ]}
          />
          <TextRow
            name="provisionalRatioPercent"
            label="Provisional ratio of taxable sales %"
            help={method === 'fixed' ? 'For example 40 claims 40% of the VAT on shared costs.' : 'Used in a month with no sales yet.'}
            inputMode="decimal"
            defaultValue={settings.provisionalRatioBp == null ? '' : (settings.provisionalRatioBp / 100).toString()}
          />
          <TextRow
            name="deMinimis"
            label="Claim all below (LKR a month)"
            help="Below this much VAT on shared costs in a month, all of it is claimed. 0 turns this off; no Sri Lankan threshold is known."
            inputMode="decimal"
            defaultValue={settings.deMinimis}
          />
        </SettingsSection>
        <SettingsSection title="VAT that is not claimed">
          <SelectRow
            name="blockedTo"
            label="Put it on"
            defaultValue={settings.blockedTo}
            onValue={(v) => setBlockedTo(v === 'account' ? 'account' : 'cost')}
            options={[
              { value: 'cost', label: 'The cost it was paid on', description: 'Recommended. Rent then includes the VAT not claimed.' },
              { value: 'account', label: 'A separate expense account', description: 'For example "Irrecoverable VAT".' },
            ]}
          />
          {blockedTo === 'account' ? (
            <SelectRow
              name="blockedAccountCode"
              label="Account"
              defaultValue={settings.blockedAccountCode ?? accountOptions[0]?.value ?? ''}
              options={accountOptions}
            />
          ) : null}
          <SelectRow
            name="adjustmentAccountCode"
            label="Year-end adjustment account"
            help="Takes the difference when the year's claims are corrected to its actual share."
            defaultValue={settings.adjustmentAccountCode}
            options={adjustmentOptions}
          />
        </SettingsSection>
      </SettingsForm>
      {result ? (
        <p className={result.ok ? 'set-notice' : 'form-error'} role={result.ok ? 'status' : 'alert'}>
          {result.text}
        </p>
      ) : null}
    </>
  );
}
