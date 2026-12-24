'use client';

import { answerResellerAction, keepResellerAction, moveToDirectAction } from '@/app/actions/resellers';
import { letResellerManageAction } from '@/app/actions/reseller-work';
import { useSupportWrite } from '@/components/support/use-write';
import { askConfirm, askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { longDate } from '@/lib/billing-words';
import { RESELLER_MAY, RESELLER_NEVER } from '@/lib/reseller-words';
import type { CompanyReseller, ResellerLink } from '@/lib/resellers';

/** Company → Subscription: who bills the company when a BookOne reseller does, and answering a reseller's invitation. */
export function CompanyResellerCard({ data, publicPrice, canDecide }: { data: CompanyReseller; publicPrice: string | null; canDecide: boolean }) {
  const { write, busy } = useSupportWrite();
  const { current, planned, invitations, canLeaveNow } = data;
  if (!current && !planned && invitations.length === 0) return null;
  const price = publicPrice ? ` at its public price (${publicPrice})` : ' at its public price';

  async function accept(l: ResellerLink) {
    const ok = await askConfirm({
      title: `Accept ${l.partnerName}?`,
      message: `${l.partnerName} bills you for BookOne at the price you agree with it, instead of BookOne. It may ${RESELLER_MAY}. ${RESELLER_NEVER} A free trial or a period you paid for runs to its end first. Your data and your people stay as they are, and you can move to direct billing at any month's end.`,
      confirmLabel: 'Accept',
    });
    if (ok) await write(answerResellerAction, { linkId: l.id, accept: 'yes' });
  }
  async function letManage(l: ResellerLink) {
    const ok = await askConfirm({
      title: `Let ${l.partnerName} manage your package?`,
      message: `It may ${RESELLER_MAY}. ${RESELLER_NEVER} You are told of every change. This lasts while it bills you.`,
      confirmLabel: 'Let it manage',
    });
    if (ok) await write(letResellerManageAction, { linkId: l.id });
  }
  async function move() {
    if (!current) return;
    const reason = await askText({
      title: 'Move to direct billing?',
      message: `BookOne bills you from ${canLeaveNow ? 'today' : 'the 1st of next month'}${price}. Nothing in your company changes. Settle what you owe ${current.partnerName} with it.`,
      label: 'Why',
      confirmLabel: 'Move',
    });
    if (reason !== null) await write(moveToDirectAction, { linkId: current.id, reason });
  }

  return (
    <section className="ux-card" aria-label="Reseller">
      <div className="ux-card-head">
        <h2>{current ? `Billed by ${current.partnerName}` : 'Your reseller'}</h2>
        {invitations.length ? <Badge tone="warning">Waiting for your answer</Badge> : current ? <Badge tone="info">Reseller</Badge> : null}
      </div>
      <div className="ux-card-body stack" style={{ gap: 14 }}>
        {current ? (
          <div className="ux-row">
            <div className="ux-row-text">
              <strong>{current.endsOn ? `Until ${longDate(current.endsOn)}` : `Since ${longDate(current.startsOn)}`}</strong>
              <span>
                {current.endsOn
                  ? planned
                    ? `${planned.partnerName} bills you from that day.`
                    : current.endKind === 'left'
                      ? `Then BookOne bills you directly${price}.`
                      : `${current.partnerName} stops then. BookOne bills you directly after that${price}; your first invoice comes later, so you have time.`
                  : canLeaveNow
                    ? `${current.partnerName} has not paid BookOne. Your company is safe and keeps working. You can move to direct billing today.`
                    : `Pay ${current.partnerName} for your licence, and ask it about your price. AI credits you buy from BookOne.`}
                {current.partnerPhone || current.partnerEmail ? ` Contact: ${[current.partnerPhone, current.partnerEmail].filter(Boolean).join(', ')}.` : ''}
              </span>
            </div>
            {!canDecide ? null : current.endsOn && current.endKind === 'left' && !canLeaveNow ? (
              <Button variant="secondary" type="button" disabled={busy} onClick={() => void write(keepResellerAction, {})}>
                Keep {current.partnerName}
              </Button>
            ) : !current.endsOn || canLeaveNow ? (
              <Button variant="secondary" type="button" disabled={busy} onClick={() => void move()}>
                Move to direct billing
              </Button>
            ) : null}
          </div>
        ) : planned ? (
          <div className="ux-row">
            <div className="ux-row-text">
              <strong>
                {planned.partnerName} from {longDate(planned.startsOn)}
              </strong>
              <span>It bills you once the period you paid BookOne for ends.</span>
            </div>
            {canDecide ? (
              <Button variant="secondary" type="button" disabled={busy} onClick={() => void write(keepResellerAction, {})}>
                Stay with BookOne
              </Button>
            ) : null}
          </div>
        ) : null}
        {current ? (
          <div className="ux-row">
            <div className="ux-row-text">
              <strong>{current.manages ? `${current.partnerName} manages your package` : `${current.partnerName} does not manage your package yet`}</strong>
              <span>
                {current.manages ? `It may ${RESELLER_MAY}. ` : `If you let it, it may ${RESELLER_MAY}. `}
                {RESELLER_NEVER}
              </span>
            </div>
            {canDecide && !current.manages && !current.endsOn ? (
              <Button variant="secondary" type="button" disabled={busy} onClick={() => void letManage(current)}>
                Let it manage
              </Button>
            ) : null}
          </div>
        ) : null}
        {invitations.map((l) => (
          <div className="ux-row" key={l.id}>
            <div className="ux-row-text">
              <strong>{l.partnerName} would like to bill you for BookOne</strong>
              <span>
                You would pay it instead of BookOne, at the price you agree with it. It may {RESELLER_MAY}. {RESELLER_NEVER}
                {l.note ? ` It says: ${l.note}` : ''}
              </span>
            </div>
            {canDecide ? (
              <div className="support-actions">
                <Button variant="ghost" type="button" disabled={busy} onClick={() => void write(answerResellerAction, { linkId: l.id, accept: 'no' })}>
                  Decline
                </Button>
                <Button variant="primary" type="button" disabled={busy} onClick={() => void accept(l)}>
                  Accept
                </Button>
              </div>
            ) : null}
          </div>
        ))}
        {!canDecide ? <p className="ux-muted">An owner or admin of the company decides this.</p> : null}
      </div>
    </section>
  );
}
