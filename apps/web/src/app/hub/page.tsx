import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Check, Circle } from 'lucide-react';
import { NotificationsList, ResubmitButton } from '@/components/hub/hub-forms';
import { Badge } from '@/components/ui/bookone-ui';
import { listInApp } from '@/lib/notify';
import { hubContext } from '@/lib/partner-hub-session';
import { hubPartner, partnerSettings } from '@/lib/partners';
import { PARTNER_STATUS, ROLE_LABEL, ROLE_STATUS } from '@bookone/partners';

/** Partner Hub → Overview (docs/PARTNER_PROGRAMME_DESIGN.md 7.1, 16.2): the application checklist, roles and notifications. */
export default async function HubOverviewPage() {
  const ctx = await hubContext();
  if (!ctx) redirect('/login?from=/hub');
  const notes = await listInApp(ctx.user.userId, 20);

  if (!ctx.current) {
    const settings = await partnerSettings();
    return (
      <div className="stack hub-page" style={{ gap: 16 }}>
        <section className="ux-card hub-hero" aria-label="Join the partner programme">
          <div className="ux-card-body stack" style={{ gap: 12 }}>
            <h1>Earn with BookOne</h1>
            <p>
              Refer businesses to BookOne and earn 15% of what they pay for their licence and add-ons, for as long as they keep paying. No fee to join, nothing to
              buy.
            </p>
            <ul className="hub-list">
              <li>Your own referral codes and links (after approval)</li>
              <li>Commission paid to your bank account every month</li>
              <li>Clear statements: every customer payment, your share and what was paid</li>
            </ul>
            <div>
              {settings.applicationsOpen ? (
                <Link href="/hub/apply" className="button primary">
                  Apply to become a partner
                </Link>
              ) : (
                <p className="muted-line">Applications are closed for now. Please check back soon.</p>
              )}
            </div>
          </div>
        </section>
        <NotificationsList items={notes} />
      </div>
    );
  }

  const p = await hubPartner(ctx.current.partnerId, ctx.user.userId);
  if (!p) redirect('/hub/apply');
  const idDoc = p.documents.find((d) => ['nic', 'passport', 'business_registration'].includes(d.kind) && d.status !== 'rejected');
  const bankDoc = p.documents.find((d) => d.kind === 'bank_proof' && d.status !== 'rejected');
  const account = p.payoutAccounts.find((a) => a.status === 'verified') ?? p.payoutAccounts.find((a) => a.status === 'pending');
  const steps = [
    { done: p.acceptances.some((a) => a.role === 'partner'), label: 'Partner agreement accepted', href: '/hub/profile?tab=agreements' },
    { done: ctx.user.twoFactor, label: 'Two-factor sign-in turned on', href: '/hub/security' },
    {
      done: Boolean(idDoc),
      label: p.kind === 'business' ? 'Business registration certificate added' : 'NIC or passport added',
      note: idDoc ? (idDoc.status === 'verified' ? 'verified' : 'waiting for review') : undefined,
      href: '/hub/profile?tab=documents',
    },
    { done: Boolean(bankDoc), label: 'Bank letter or statement added', note: bankDoc?.status === 'verified' ? 'verified' : bankDoc ? 'waiting for review' : undefined, href: '/hub/profile?tab=documents' },
    { done: Boolean(account), label: 'Payout account added', note: account?.status === 'verified' ? 'verified' : account ? 'waiting for review' : undefined, href: '/hub/profile?tab=bank' },
  ];
  const status = PARTNER_STATUS[p.status] ?? { label: p.status, tone: 'neutral' as const };
  return (
    <div className="stack hub-page" style={{ gap: 16 }}>
      <div className="hub-head">
        <div>
          <h1>{p.tradingName ?? p.legalName}</h1>
          <p className="muted-line">
            {p.kind === 'business' ? 'Business' : 'Individual'} · applied {new Date(p.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
          </p>
        </div>
        <Badge tone={status.tone}>{status.label}</Badge>
      </div>
      {p.status === 'needs_info' ? (
        <section className="ux-card hub-attention" aria-label="BookOne needs more information">
          <div className="ux-card-body stack" style={{ gap: 8 }}>
            <strong>BookOne needs more information</strong>
            <p>{p.statusReason}</p>
            {p.myRole === 'owner' || p.myRole === 'admin' ? (
              <div>
                <ResubmitButton partnerId={p.id} />
              </div>
            ) : null}
          </div>
        </section>
      ) : null}
      {p.status === 'refused' || p.status === 'terminated' || p.status === 'suspended' ? (
        <section className="ux-card hub-attention" aria-label="Status">
          <div className="ux-card-body">
            <p>
              {status.label}
              {p.statusReason ? `: ${p.statusReason}` : ''}
            </p>
          </div>
        </section>
      ) : null}
      <div className="hub-columns">
        <section className="ux-card" aria-label={p.status === 'active' ? 'Your account' : 'Getting approved'}>
          <div className="ux-card-head">
            <h2>{p.status === 'active' ? 'Your account' : 'Getting approved'}</h2>
          </div>
          <div className="ux-card-body">
            <ul className="hub-steps">
              {steps.map((s) => (
                <li key={s.label} className={s.done ? 'is-done' : undefined}>
                  {s.done ? <Check size={16} aria-hidden /> : <Circle size={16} aria-hidden />}
                  <Link href={s.href}>{s.label}</Link>
                  {s.note ? <span className="muted-line">{s.note}</span> : null}
                </li>
              ))}
            </ul>
            <p className="muted-line">
              {p.status === 'active'
                ? 'Keep these up to date: payouts go only to a verified account in your own name.'
                : 'BookOne reviews your application once these are done, usually within two working days.'}
            </p>
          </div>
        </section>
        <section className="ux-card" aria-label="Roles">
          <div className="ux-card-head">
            <h2>Roles</h2>
          </div>
          <div className="ux-card-body">
            <ul className="hub-roles">
              {p.roles.map((r) => {
                const s = ROLE_STATUS[r.status] ?? { label: r.status, tone: 'neutral' as const };
                return (
                  <li key={r.id}>
                    <span>{ROLE_LABEL[r.role] ?? r.role}</span>
                    <Badge tone={s.tone}>{s.label}</Badge>
                    {r.reason && r.status !== 'active' ? <span className="muted-line">{r.reason}</span> : null}
                  </li>
                );
              })}
            </ul>
            <p className="muted-line">Support partner, reseller and service provider roles open later.</p>
          </div>
        </section>
      </div>
      <NotificationsList items={notes} />
    </div>
  );
}
