'use client';

import Link from 'next/link';
import { useState } from 'react';
import { RESELLER_LINK_STATUS, ROLE_STATUS } from '@bookone/partners';
import { applyForResellerAction, inviteClientAction, stopClientAction, withdrawInvitationAction } from '@/app/actions/resellers';
import { useSupportWrite } from '@/components/support/use-write';
import { resendOwnerInvitationAction } from '@/app/actions/reseller-work';
import { askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { PagedTable } from '@/components/ui/paged-table';
import { TextField } from '@/components/ui/text-field';
import { formatPriceText, invoiceStatusLabel, invoiceStatusTone, longDate, periodSpan, productLabel, subscriptionStatusLabel, subscriptionStatusTone } from '@/lib/billing-words';
import type { ResellerInvoice } from '@/lib/reseller-invoices';
import type { ResellerLink } from '@/lib/resellers';

type Price = { code: string; amount: string };

function Prices({ prices }: { prices: Price[] }) {
  return (
    <PagedTable
      head={
        <tr>
          <th>You pay BookOne</th>
          <th className="th-num">A month, before VAT</th>
        </tr>
      }
      rows={prices.map((p) => (
        <tr key={p.code}>
          <td>{productLabel(p.code)}</td>
          <td className="td-num billing-nowrap">{formatPriceText(p.amount)}</td>
        </tr>
      ))}
    />
  );
}

/** Partner Hub → Profile → Reseller: what it is, the wholesale prices, the terms, Apply (design section 11). */
export function ResellerRolePanel({
  status,
  prices,
  terms,
  canEdit,
}: {
  /** The reseller role's status, or null when not applied. */
  status: string | null;
  prices: Price[];
  terms: { id: string; title: string; version: number; body: string } | null;
  canEdit: boolean;
}) {
  const { write, busy } = useSupportWrite();
  const [agree, setAgree] = useState(false);
  return (
    <form
      className="ux-card support-form"
      aria-label="Reseller"
      onSubmit={(e) => {
        e.preventDefault();
        void write(applyForResellerAction, { termsId: agree && terms ? terms.id : '' });
      }}
    >
      <div className="ux-card-head">
        <h2>{status ? 'Reseller' : 'Become a reseller'}</h2>
        <span>{status ? <Badge tone={ROLE_STATUS[status]?.tone ?? 'neutral'}>{ROLE_STATUS[status]?.label ?? status}</Badge> : 'Bill your clients for BookOne yourself'}</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 12 }}>
        <p>
          You buy BookOne at the wholesale price and bill your clients at your own price. On the 1st of each month BookOne sends you one invoice for all of them, for the month ahead. A client&apos;s free trial costs you nothing.
        </p>
        {prices.length ? <Prices prices={prices} /> : null}
        {!status && terms ? (
          <div className="hub-terms">
            <h3>
              {terms.title} <span className="muted-line">version {terms.version}</span>
            </h3>
            <div className="hub-terms-text" tabIndex={0}>
              {terms.body}
            </div>
            <div className="support-checks">
              <label>
                <input type="checkbox" checked={agree} disabled={!canEdit} onChange={(e) => setAgree(e.target.checked)} /> We accept these terms
              </label>
            </div>
          </div>
        ) : null}
        {!status && canEdit && terms ? (
          <div className="support-actions">
            <Button variant="primary" type="submit" disabled={busy || !agree}>
              Apply
            </Button>
          </div>
        ) : null}
        {!canEdit ? <p className="muted-line">An owner or admin of an active partnership, with two-factor sign-in on, changes this.</p> : null}
        {status === 'active' ? <p className="muted-line">Your clients are under Clients, your invoices under Payouts.</p> : null}
      </div>
    </form>
  );
}

/** Partner Hub → Clients: the companies a reseller bills, and inviting one (design 11.9). */
export function ResellerClients({
  links,
  next,
  canDecide,
}: {
  links: ResellerLink[];
  /** The next wholesale invoice, for those who see money. */
  next: { on: string; amount: string; clients: number } | null;
  canDecide: boolean;
}) {
  const { write, busy } = useSupportWrite();
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const live = links.filter((l) => ['proposed', 'scheduled', 'active'].includes(l.status));
  async function stop(l: ResellerLink) {
    const reason = await askText({
      title: `Stop billing ${l.tenantName}?`,
      message: 'You bill it until the end of this month. From the 1st it deals with BookOne directly, and keeps everything it has.',
      label: 'Why (the company sees this)',
      confirmLabel: 'Stop',
      tone: 'danger',
    });
    if (reason !== null) await write(stopClientAction, { linkId: l.id, reason });
  }
  return (
    <section className="ux-card" aria-label="Companies you bill">
      <div className="ux-card-head">
        <h2>Companies you bill</h2>
        <span>{next?.clients ? `Next invoice from BookOne on ${longDate(next.on)}: ${formatPriceText(next.amount)} before VAT` : 'They pay you; you pay BookOne'}</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 16 }}>
        {live.length ? (
          <PagedTable
            head={
              <tr>
                <th>Company</th>
                <th>BookOne</th>
                <th>Status</th>
                <th>From</th>
                <th aria-label="Actions" />
              </tr>
            }
            rows={live.map((l) => (
              <tr key={l.id}>
                <td className="asset-wrap">
                  {l.tenantName}
                  {l.note ? <div className="muted-line">{l.note}</div> : null}
                  {l.status === 'proposed' && l.createdCompany ? <div className="muted-line">Waits for its owner to join</div> : null}
                  {l.status === 'active' && !l.manages ? <div className="muted-line">Its owner has not let you manage its package yet (Company → Subscription)</div> : null}
                </td>
                <td>{l.subscription && l.status === 'active' ? <Badge tone={subscriptionStatusTone(l.subscription)}>{subscriptionStatusLabel(l.subscription)}</Badge> : '—'}</td>
                <td>
                  <Badge tone={RESELLER_LINK_STATUS[l.status]?.tone ?? 'neutral'}>{RESELLER_LINK_STATUS[l.status]?.label ?? l.status}</Badge>
                </td>
                <td className="billing-nowrap">
                  {l.status === 'proposed' ? 'Invited' : longDate(l.startsOn)}
                  {l.endsOn ? ` until ${longDate(l.endsOn)}` : ''}
                </td>
                <td className="hub-row-actions">
                  {canDecide && l.status === 'proposed' && l.createdCompany ? (
                    <Button variant="ghost" type="button" disabled={busy} onClick={() => void write(resendOwnerInvitationAction, { linkId: l.id })}>
                      Send again
                    </Button>
                  ) : null}
                  {canDecide && l.status === 'active' && l.manages ? (
                    <Link className="button secondary" href={`/hub/clients/${l.tenantId}`}>
                      Manage
                    </Link>
                  ) : null}
                  {canDecide && l.status === 'proposed' ? (
                    <Button variant="ghost" type="button" disabled={busy} onClick={() => void write(withdrawInvitationAction, { linkId: l.id })}>
                      Withdraw
                    </Button>
                  ) : null}
                  {canDecide && l.status === 'active' && !l.endsOn ? (
                    <Button variant="ghost" type="button" disabled={busy} onClick={() => void stop(l)}>
                      Stop
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          />
        ) : (
          <p className="muted-line">None yet. Create a company for a new client, or invite one that uses BookOne already.</p>
        )}
        {canDecide ? (
          <div className="ux-row reseller-new">
            <div className="ux-row-text">
              <strong>New to BookOne?</strong>
              <span>Create the client&apos;s company here. Its owner joins from an email.</span>
            </div>
            <Link className="button primary" href="/hub/clients/new">
              New client
            </Link>
          </div>
        ) : null}
        {canDecide ? (
          <form
            className="stack"
            style={{ gap: 12 }}
            aria-label="Invite a client"
            onSubmit={(e) => {
              e.preventDefault();
              void write(inviteClientAction, { email, note }, () => {
                setEmail('');
                setNote('');
              });
            }}
          >
            <div className="hub-grid">
              <TextField id="client-email" label="Uses BookOne already? Its owner's email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={320} />
              <TextField id="client-note" label="Message (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="For example: your price a month" />
            </div>
            <div className="support-actions">
              <Button variant="secondary" type="submit" disabled={busy || !email.trim()}>
                Invite
              </Button>
            </div>
          </form>
        ) : null}
      </div>
    </section>
  );
}

/** Partner Hub → Payouts → Wholesale invoices: what the reseller owes BookOne. */
export function WholesaleInvoices({ invoices, howToPay }: { invoices: ResellerInvoice[]; howToPay: string }) {
  const open = invoices.some((i) => i.status === 'open');
  return (
    <section className="ux-card" aria-label="Wholesale invoices">
      <div className="ux-card-head">
        <h2>Wholesale invoices</h2>
        <span>One on the 1st of each month, for the month ahead</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 12 }}>
        {invoices.length === 0 ? (
          <p className="muted-line">None yet. The first comes on the 1st after a client starts.</p>
        ) : (
          <PagedTable
            head={
              <tr>
                <th>Invoice</th>
                <th>Month</th>
                <th>Due</th>
                <th className="th-num">Total</th>
                <th className="th-num">To pay</th>
                <th>Status</th>
                <th aria-label="Actions" />
              </tr>
            }
            rows={invoices.map((i) => (
              <tr key={i.id}>
                <td className="billing-nowrap">{i.documentNumber}</td>
                <td className="asset-wrap">{periodSpan(i.periodStart, i.periodEnd)}</td>
                <td className="billing-nowrap">{longDate(i.dueDate)}</td>
                <td className="td-num billing-nowrap">{formatPriceText(i.total)}</td>
                <td className="td-num billing-nowrap">{formatPriceText(i.balance)}</td>
                <td>
                  <Badge tone={invoiceStatusTone(i.status, i.daysOverdue)}>{invoiceStatusLabel(i.status, i.daysOverdue, i.paidAmount)}</Badge>
                </td>
                <td className="hub-row-actions">
                  <Link className="button ghost" href={`/hub/payouts/wholesale/${i.id}`}>
                    View
                  </Link>
                </td>
              </tr>
            ))}
          />
        )}
        {open && howToPay ? (
          <div>
            <h3 className="billing-invoice-subtitle">How to pay</h3>
            <p className="billing-how-to-pay">{howToPay}</p>
            <p className="ux-muted">Quote the invoice number as the reference.</p>
          </div>
        ) : null}
      </div>
    </section>
  );
}
