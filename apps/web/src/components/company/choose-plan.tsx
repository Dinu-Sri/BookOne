'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { choosePlanAction } from '@/app/actions/platform-billing';
import { pushStatusToast } from '@/components/layout/status-toast';
import { Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { SelectField } from '@/components/ui/select-field';

/**
 * Settings → Subscription: the owner chooses monthly or yearly and BookOne issues the first invoice (P0c, design 6.3).
 * Paying it makes the subscription active.
 */
export function ChoosePlan({ monthly, yearly, canChoose }: { monthly: string; yearly: string; canChoose: boolean }) {
  const router = useRouter();
  const [period, setPeriod] = useState('month');
  const [pending, startTransition] = useTransition();

  function choose() {
    const fd = new FormData();
    fd.set('period', period);
    startTransition(() => {
      void withFormPending(async () => {
        const result = await choosePlanAction(fd);
        if (!result.ok) {
          pushStatusToast({ kind: 'error', message: result.error });
          return;
        }
        pushStatusToast({ kind: 'success', message: 'Your invoice is ready' });
        router.refresh();
      });
    });
  }

  return (
    <div className="subscription-plan-choice">
      <SelectField
        id="plan-period"
        label="Billing"
        value={period}
        onChange={setPeriod}
        disabled={!canChoose}
        disabledReason="Only the company's owner can choose the plan."
        options={[
          { value: 'month', label: `Monthly · ${monthly}` },
          { value: 'year', label: `Yearly · ${yearly} (two months free)` },
        ]}
      />
      <Button variant="primary" type="button" disabled={pending || !canChoose} onClick={choose}>
        {pending ? 'Preparing…' : 'Get my invoice'}
      </Button>
    </div>
  );
}
