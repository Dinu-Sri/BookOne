'use client';

import { useState } from 'react';
import { SelectRow, SwitchRow } from '@/components/settings/settings-kit';

/** Payments by someone other than the customer (BR-2). The confirmation shows only when it is needed. */
export function ThirdPartySettingsRows({ allowed, attachment, sectorNeedsProof }: { allowed: boolean; attachment: 'sector' | 'yes' | 'no'; sectorNeedsProof: boolean }) {
  const [value, setValue] = useState<string>(attachment);
  const wasRequired = attachment === 'yes' || (attachment === 'sector' && sectorNeedsProof);
  const required = value === 'yes' || (value === 'sector' && sectorNeedsProof);
  return (
    <>
      <SwitchRow
        name="allowThirdPartyPayments"
        label="Let someone else pay a customer's invoice"
        help="Who paid, why and a reference are always asked. A refund goes back to who paid."
        defaultChecked={allowed}
      />
      <SelectRow
        name="requireThirdPartyAttachment"
        label="Ask for a proof"
        help="A letter or payment advice from the payer, attached to the payment."
        defaultValue={attachment}
        onValue={setValue}
        options={[
          { value: 'sector', label: `Usual for the type of business (${sectorNeedsProof ? 'always' : 'not needed'})` },
          { value: 'yes', label: 'Always' },
          { value: 'no', label: 'Not needed' },
        ]}
      />
      {wasRequired && !required ? (
        <SwitchRow
          name="confirmNoAttachment"
          label="Stop asking for a proof"
          help="Only an owner or an admin can do this. The change is logged with your name."
          defaultChecked={false}
        />
      ) : null}
    </>
  );
}
