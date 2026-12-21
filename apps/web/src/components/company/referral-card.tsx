'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { disputeReferralAction, enterReferralCodeAction, setReferralNameHiddenAction } from '@/app/actions/referrals';
import { pushStatusToast } from '@/components/layout/status-toast';
import { askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { TextField } from '@/components/ui/text-field';

type Attribution = {
  partnerName: string;
  source: string;
  status: string;
  startedAt: string;
  hideName: boolean;
  disputeOpen: boolean;
  canDispute: boolean;
  welcome: { ratePct: string; months: number; used: number } | null;
};

const SOURCE: Record<string, string> = {
  lead: 'They registered your business with BookOne before you signed up.',
  code: 'You entered their referral code.',
  link: 'You signed up through their referral link.',
  manual: 'BookOne recorded the introduction.',
};

/**
 * Settings → Subscription → Referred by (docs/PARTNER_PROGRAMME_DESIGN.md 9.3, 9.10, 9.11): who the company joined
 * through, a code before the first payment, "Not right?" within the dispute window, and hiding the company's name from
 * the partner.
 */
export function ReferralCard({ attribution, canEnterCode, canEdit }: { attribution: Attribution | null; canEnterCode: boolean; canEdit: boolean }) {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  async function send(action: (fd: FormData) => Promise<{ ok: true; message?: string } | { ok: false; error: string }>, fd: FormData) {
    setBusy(true);
    try {
      await withFormPending(async () => {
        const r = await action(fd);
        if (!r.ok) {
          pushStatusToast({ kind: 'error', message: r.error });
          return;
        }
        pushStatusToast({ kind: 'success', message: r.message ?? 'Saved' });
        setCode('');
        router.refresh();
      });
    } finally {
      setBusy(false);
    }
  }

  async function dispute() {
    const statement = await askText({
      title: 'Not referred by this partner?',
      message: 'Tell BookOne what happened. BookOne looks into it and tells you and the partner the decision.',
      label: 'What happened',
      placeholder: 'We found BookOne ourselves, through…',
      confirmLabel: 'Send to BookOne',
    });
    if (statement === null) return;
    const fd = new FormData();
    fd.set('statement', statement);
    await send(disputeReferralAction, fd);
  }

  if (!attribution) {
    if (!canEnterCode) return null;
    return (
      <section className="ux-card" aria-label="Referral code">
        <div className="ux-card-head">
          <h2>Referral code</h2>
        </div>
        <div className="ux-card-body stack" style={{ gap: 12 }}>
          <p className="ux-muted">
            Did a BookOne partner introduce you? Add their code before your first payment so they are thanked for it. It changes nothing
            in what you pay.
          </p>
          <form
            className="referral-code-row"
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData();
              fd.set('code', code);
              void send(enterReferralCodeAction, fd);
            }}
          >
            <TextField
              id="referral-code"
              label="Partner's code"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="KASUN-2027"
              disabled={!canEdit}
              maxLength={24}
            />
            <Button variant="secondary" type="submit" disabled={busy || !canEdit || code.trim().length < 4}>
              Add code
            </Button>
          </form>
        </div>
      </section>
    );
  }

  return (
    <section className="ux-card" aria-label="Referred by">
      <div className="ux-card-head">
        <h2>Referred by</h2>
        {attribution.disputeOpen ? <Badge tone="warning">BookOne is looking into it</Badge> : null}
      </div>
      <div className="ux-card-body">
        <div className="ux-rows">
          <div className="ux-row">
            <div className="ux-row-text">
              <strong>You joined through {attribution.partnerName}</strong>
              <span>{SOURCE[attribution.source] ?? ''} BookOne thanks them with a share of what you pay.</span>
            </div>
            {attribution.canDispute && canEdit ? (
              <Button variant="ghost" type="button" disabled={busy} onClick={() => void dispute()}>
                Not right?
              </Button>
            ) : null}
          </div>
          {attribution.welcome ? (
            <div className="ux-row">
              <div className="ux-row-text">
                <strong>
                  Welcome discount: {attribution.welcome.ratePct} % off your licence for {attribution.welcome.months} months
                </strong>
                <span>
                  {attribution.welcome.used >= attribution.welcome.months
                    ? 'Used in full on your earlier invoices.'
                    : attribution.welcome.used === 0
                      ? 'It comes off your next invoices; a yearly invoice takes all the months at once.'
                      : `${attribution.welcome.months - attribution.welcome.used} of ${attribution.welcome.months} months left. It comes off your next invoices.`}
                </span>
              </div>
              <Badge tone={attribution.welcome.used >= attribution.welcome.months ? 'neutral' : 'success'}>
                {attribution.welcome.used >= attribution.welcome.months ? 'Used' : 'Active'}
              </Badge>
            </div>
          ) : null}
          <div className="ux-row">
            <div className="ux-row-text">
              <strong>{attribution.hideName ? 'Your name is hidden from them' : 'They see your company name'}</strong>
              <span>The partner sees which companies joined through them and what they earned. They never see your books.</span>
            </div>
            {canEdit ? (
              <Button
                variant="secondary"
                type="button"
                disabled={busy}
                onClick={() => {
                  const fd = new FormData();
                  fd.set('hide', attribution.hideName ? '0' : '1');
                  void send(setReferralNameHiddenAction, fd);
                }}
              >
                {attribution.hideName ? 'Show our name' : 'Hide our name'}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
