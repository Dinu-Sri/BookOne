'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { buyAiCreditsAction } from '@/app/actions/platform-billing';
import { pushStatusToast } from '@/components/layout/status-toast';
import { Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { SelectField } from '@/components/ui/select-field';

export type PackChoice = { code: string; label: string };

/**
 * Settings → Subscription → AI credits (design 6.7): choose a pack and how many; BookOne issues an invoice now and adds the
 * credits when it is paid.
 */
export function BuyAiCredits({ packs, canBuy, reason }: { packs: PackChoice[]; canBuy: boolean; reason: string }) {
  const router = useRouter();
  const [pack, setPack] = useState(packs[0]?.code ?? '');
  const [quantity, setQuantity] = useState('1');
  const [pending, startTransition] = useTransition();

  function buy() {
    const fd = new FormData();
    fd.set('pack', pack);
    fd.set('quantity', quantity);
    startTransition(() => {
      void withFormPending(async () => {
        const result = await buyAiCreditsAction(fd);
        if (!result.ok) {
          pushStatusToast({ kind: 'error', message: result.error });
          return;
        }
        pushStatusToast({
          kind: 'success',
          message: `Invoice ${result.documentNumber ?? ''} is ready. The credits are added when it is paid.`.replace('  ', ' '),
        });
        router.refresh();
      });
    });
  }

  return (
    <div className="subscription-plan-choice">
      <SelectField
        id="ai-pack"
        label="Pack"
        value={pack}
        onChange={setPack}
        options={packs.map((p) => ({ value: p.code, label: p.label }))}
        disabled={!canBuy}
        disabledReason={reason}
        emptyReason="No AI credit packs are on sale right now."
      />
      <SelectField
        id="ai-pack-qty"
        label="How many"
        value={quantity}
        onChange={setQuantity}
        options={['1', '2', '3', '4', '5'].map((n) => ({ value: n, label: n }))}
        disabled={!canBuy}
        className="subscription-qty"
      />
      <Button variant="primary" type="button" disabled={pending || !canBuy || !pack} onClick={buy}>
        {pending ? 'Preparing…' : 'Buy credits'}
      </Button>
    </div>
  );
}
