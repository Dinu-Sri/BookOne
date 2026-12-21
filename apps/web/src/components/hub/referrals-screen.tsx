'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  createReferralCodeAction,
  registerLeadAction,
  renewLeadAction,
  setReferralCodeActiveAction,
  withdrawLeadAction,
} from '@/app/actions/referrals';
import { pushStatusToast } from '@/components/layout/status-toast';
import { askConfirm, askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { PagedTable } from '@/components/ui/paged-table';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { TextAreaField, TextField } from '@/components/ui/text-field';
import type { HubReferrals } from '@/lib/referrals';

type Result = { ok: true; message?: string } | { ok: false; error: string };
type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

const lkr = (v: string) => `LKR ${Number(v).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Colombo' }) : '—';

const ATTRIBUTION: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'Signed up', tone: 'info' },
  active: { label: 'Paying', tone: 'success' },
  ended: { label: 'Ended', tone: 'neutral' },
  void: { label: 'Not counted', tone: 'neutral' },
};
const LEAD: Record<string, { label: string; tone: Tone }> = {
  active: { label: 'Registered', tone: 'info' },
  converted: { label: 'Signed up', tone: 'success' },
  expired: { label: 'Expired', tone: 'neutral' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
};
const SOURCE: Record<string, string> = { lead: 'Lead', code: 'Code', link: 'Link', manual: 'Recorded by BookOne' };
const ENTRY: Record<string, string> = { accrue: 'Earned', release: 'Released', clawback: 'Taken back', adjust: 'Adjustment', payout: 'Paid out', payout_return: 'Payout returned' };

/**
 * Partner Hub → Referrals (docs/PARTNER_PROGRAMME_DESIGN.md 9.1-9.4, 16.2): codes and links, registered leads, the
 * companies that joined through the partner, and the commission ledger (for owners, admins and finance).
 */
export function ReferralsScreen({ partnerId, data, origin, canWrite, initial }: { partnerId: string; data: HubReferrals; origin: string; canWrite: boolean; initial?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [campaign, setCampaign] = useState('');
  const [lead, setLead] = useState({ businessName: '', regNo: '', phone: '', contactName: '', notes: '' });

  async function send(action: (fd: FormData) => Promise<Result>, values: Record<string, string>, done: string, after?: () => void) {
    setBusy(true);
    try {
      await withFormPending(async () => {
        const fd = new FormData();
        fd.set('partnerId', partnerId);
        for (const [k, v] of Object.entries(values)) fd.set(k, v);
        const r = await action(fd);
        if (!r.ok) {
          pushStatusToast({ kind: 'error', message: r.error });
          return;
        }
        pushStatusToast({ kind: 'success', message: done });
        after?.();
        router.refresh();
      });
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      pushStatusToast({ kind: 'success', message: 'Link copied' });
    } catch {
      pushStatusToast({ kind: 'error', message: 'Copy did not work; select the link and copy it.' });
    }
  }

  const live = data.live;
  const clicks = data.codes.reduce((a, c) => a + c.clicks30, 0);
  const signups = data.customers.filter((c) => c.status !== 'void').length;
  const paying = data.customers.filter((c) => c.status === 'active').length;
  const activeLeads = data.leads.filter((l) => l.status === 'active').length;
  const rate = `${(data.rateBp / 100).toString()}%`;

  const overview = (
    <div className="stack hub-referrals-overview" style={{ gap: 16 }}>
      {!live ? (
        <p className="hub-note">Your referrer role is not live yet. Codes, links and leads open once BookOne approves it (Overview shows what is left).</p>
      ) : null}
      <div className="hub-stats">
        <div className="hub-stat">
          <span>Link visits, 30 days</span>
          <strong>{clicks}</strong>
        </div>
        <div className="hub-stat">
          <span>Companies signed up</span>
          <strong>{signups}</strong>
        </div>
        <div className="hub-stat">
          <span>Paying</span>
          <strong>{paying}</strong>
        </div>
        <div className="hub-stat">
          <span>Leads registered</span>
          <strong>{activeLeads}</strong>
        </div>
        {data.totals ? (
          <>
            <div className="hub-stat">
              <span>Waiting for the hold</span>
              <strong>{lkr(data.totals.held)}</strong>
            </div>
            <div className="hub-stat">
              <span>Payable now</span>
              <strong>{lkr(data.totals.balance)}</strong>
            </div>
          </>
        ) : null}
      </div>
      <div className="ux-card">
        <div className="ux-card-body">
          <ul className="hub-howto">
            <li>
              You earn {rate} of what each company you bring pays BookOne for its licence and add-ons, before VAT, for as long as it stays. AI
              credits earn nothing.
            </li>
            <li>A company is yours when it signs up through your link or code, or when you registered it as a lead first (valid {data.leadDays} days, renewable once).</li>
            <li>Commission is earned when a payment clears and released {data.holdDays} days later. A refund takes back its share.</li>
            <li>Payouts to your bank account come with BookOne&apos;s monthly payout run.</li>
          </ul>
        </div>
      </div>
    </div>
  );

  const codes = (
    <div className="stack" style={{ gap: 12 }}>
      {live && canWrite ? (
        <form
          className="hub-inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            void send(createReferralCodeAction, { code: newCode, campaign }, 'Code added', () => {
              setNewCode('');
              setCampaign('');
            });
          }}
        >
          <TextField id="new-code" label="New code" value={newCode} onChange={(e) => setNewCode(e.target.value.toUpperCase())} placeholder="KASUN-2027" maxLength={24} />
          <TextField id="new-campaign" label="Campaign (optional)" value={campaign} onChange={(e) => setCampaign(e.target.value)} placeholder="Facebook, January" maxLength={80} />
          <Button variant="secondary" type="submit" disabled={busy || newCode.trim().length < 4}>
            Add code
          </Button>
        </form>
      ) : null}
      {data.codes.length === 0 ? (
        <div className="ux-empty">
          <p>{live ? 'Your first code is made when you open this page.' : 'No codes yet.'}</p>
        </div>
      ) : (
        <PagedTable
          head={
            <tr>
              <th>Code</th>
              <th>Link</th>
              <th className="th-num">Visits (30 days)</th>
              <th className="th-num">Signed up</th>
              <th className="th-num">Paying</th>
              <th>Status</th>
              <th aria-label="Actions" />
            </tr>
          }
          rows={data.codes.map((c) => {
            const link = `${origin}/r/${c.code}`;
            return (
              <tr key={c.id}>
                <td className="billing-nowrap">
                  <strong>{c.code}</strong>
                  {c.campaign ? <div className="muted-line">{c.campaign}</div> : c.isDefault ? <div className="muted-line">Your main code</div> : null}
                </td>
                <td className="hub-link-cell">
                  <code>{link}</code>
                </td>
                <td className="td-num">{c.clicks30}</td>
                <td className="td-num">{c.signups}</td>
                <td className="td-num">{c.paying}</td>
                <td>
                  <Badge tone={c.active ? 'success' : 'neutral'}>{c.active ? 'On' : 'Off'}</Badge>
                </td>
                <td className="hub-row-actions">
                  <Button variant="ghost" type="button" onClick={() => void copy(link)} disabled={!c.active}>
                    Copy link
                  </Button>
                  {canWrite ? (
                    <Button
                      variant="ghost"
                      type="button"
                      disabled={busy || (!c.active && !live)}
                      onClick={() => void send(setReferralCodeActiveAction, { codeId: c.id, active: c.active ? '0' : '1' }, c.active ? 'Code turned off' : 'Code turned on')}
                    >
                      {c.active ? 'Turn off' : 'Turn on'}
                    </Button>
                  ) : null}
                </td>
              </tr>
            );
          })}
        />
      )}
    </div>
  );

  const leads = (
    <div className="stack" style={{ gap: 12 }}>
      {live && canWrite ? (
        <form
          className="ux-card"
          onSubmit={(e) => {
            e.preventDefault();
            void send(registerLeadAction, lead, 'Lead registered', () => setLead({ businessName: '', regNo: '', phone: '', contactName: '', notes: '' }));
          }}
        >
          <div className="ux-card-head">
            <h2>Register a business you are talking to</h2>
          </div>
          <div className="ux-card-body">
            <div className="hub-grid">
              <TextField id="lead-name" label="Business name" value={lead.businessName} onChange={(e) => setLead({ ...lead, businessName: e.target.value })} required maxLength={200} />
              <TextField id="lead-reg" label="Registration number" value={lead.regNo} onChange={(e) => setLead({ ...lead, regNo: e.target.value })} placeholder="PV 12345" help="Matched exactly when the business signs up." />
              <TextField id="lead-phone" label="Phone" value={lead.phone} onChange={(e) => setLead({ ...lead, phone: e.target.value })} placeholder="077 123 4567" help="A phone match is checked by BookOne." />
              <TextField id="lead-contact" label="Contact person" value={lead.contactName} onChange={(e) => setLead({ ...lead, contactName: e.target.value })} maxLength={120} />
            </div>
            <TextAreaField id="lead-notes" label="Notes" value={lead.notes} onChange={(e) => setLead({ ...lead, notes: e.target.value })} rows={2} maxLength={1000} />
            <div className="hub-form-actions">
              <span className="muted-line">Valid {data.leadDays} days. The first partner to register a business keeps it.</span>
              <Button variant="primary" type="submit" disabled={busy || lead.businessName.trim().length < 2 || (!lead.regNo.trim() && !lead.phone.trim())}>
                Register lead
              </Button>
            </div>
          </div>
        </form>
      ) : null}
      {data.leads.length === 0 ? (
        <div className="ux-empty">
          <p>No leads registered.</p>
        </div>
      ) : (
        <PagedTable
          head={
            <tr>
              <th>Business</th>
              <th>Registration</th>
              <th>Phone</th>
              <th>Registered</th>
              <th>Valid until</th>
              <th>Status</th>
              <th aria-label="Actions" />
            </tr>
          }
          rows={data.leads.map((l) => {
            const s = LEAD[l.status] ?? { label: l.status, tone: 'neutral' as Tone };
            return (
              <tr key={l.id}>
                <td className="asset-wrap">
                  <strong>{l.businessName}</strong>
                  {l.contactName ? <div className="muted-line">{l.contactName}</div> : null}
                </td>
                <td className="billing-nowrap">{l.regNo ?? '—'}</td>
                <td className="billing-nowrap">{l.phone ?? '—'}</td>
                <td className="billing-nowrap">{date(l.registeredAt)}</td>
                <td className="billing-nowrap">
                  {l.status === 'active' ? date(l.expiresAt) : '—'}
                  {l.renewed ? <div className="muted-line">Renewed</div> : null}
                </td>
                <td>
                  <Badge tone={s.tone}>{s.label}</Badge>
                  {l.companyName ? <div className="muted-line">{l.companyName}</div> : null}
                </td>
                <td className="hub-row-actions">
                  {l.status === 'active' && canWrite ? (
                    <>
                      {!l.renewed ? (
                        <Button
                          variant="ghost"
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            const note = await askText({
                              title: `Renew ${l.businessName}`,
                              message: `A lead is renewed once, for another ${data.leadDays} days, while you are still in touch.`,
                              label: 'How you are still in touch',
                              placeholder: 'Met the owner on 10 January; demo booked',
                              confirmLabel: 'Renew',
                            });
                            if (note !== null) void send(renewLeadAction, { leadId: l.id, note }, 'Lead renewed');
                          }}
                        >
                          Renew
                        </Button>
                      ) : null}
                      <Button
                        variant="ghost"
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          const ok = await askConfirm({ title: `Withdraw ${l.businessName}?`, message: 'Another partner may then register this business.', confirmLabel: 'Withdraw', tone: 'warning' });
                          if (ok) void send(withdrawLeadAction, { leadId: l.id }, 'Lead withdrawn');
                        }}
                      >
                        Withdraw
                      </Button>
                    </>
                  ) : null}
                </td>
              </tr>
            );
          })}
        />
      )}
    </div>
  );

  const companies =
    data.customers.length === 0 ? (
      <div className="ux-empty">
        <p>No company has joined through you yet. Share your link or code.</p>
      </div>
    ) : (
      <PagedTable
        head={
          <tr>
            <th>Company</th>
            <th>Through</th>
            <th>Joined</th>
            <th>Status</th>
            {data.canSeeMoney ? <th className="th-num">Earned</th> : null}
          </tr>
        }
        rows={data.customers.map((c) => {
          const s = ATTRIBUTION[c.status] ?? { label: c.status, tone: 'neutral' as Tone };
          return (
            <tr key={c.id}>
              <td className="asset-wrap">{c.name}</td>
              <td>{SOURCE[c.source] ?? c.source}</td>
              <td className="billing-nowrap">{date(c.startedAt)}</td>
              <td>
                <Badge tone={s.tone}>{s.label}</Badge>
              </td>
              {data.canSeeMoney ? <td className="td-num">{lkr(c.earned)}</td> : null}
            </tr>
          );
        })}
      />
    );

  const earnings = data.totals ? (
    <div className="stack" style={{ gap: 12 }}>
      <div className="hub-stats">
        <div className="hub-stat">
          <span>Earned</span>
          <strong>{lkr(data.totals.accrued)}</strong>
        </div>
        <div className="hub-stat">
          <span>Waiting for the hold</span>
          <strong>{lkr(data.totals.held)}</strong>
        </div>
        <div className="hub-stat">
          <span>Taken back</span>
          <strong>{lkr(data.totals.clawedBack)}</strong>
        </div>
        <div className="hub-stat">
          <span>Paid out</span>
          <strong>{lkr(data.totals.paidOut)}</strong>
        </div>
        <div className="hub-stat">
          <span>Payable now</span>
          <strong>{lkr(data.totals.balance)}</strong>
        </div>
      </div>
      {data.entries.length === 0 ? (
        <div className="ux-empty">
          <p>Nothing earned yet.</p>
        </div>
      ) : (
        <PagedTable
          head={
            <tr>
              <th>Date</th>
              <th>What</th>
              <th>Company</th>
              <th className="th-num">On</th>
              <th className="th-num">Amount</th>
              <th>Released on</th>
            </tr>
          }
          rows={data.entries.map((e) => (
            <tr key={e.id}>
              <td className="billing-nowrap">{date(e.createdAt)}</td>
              <td>
                {ENTRY[e.kind] ?? e.kind}
                {e.reason ? <div className="muted-line">{e.reason}</div> : null}
              </td>
              <td className="asset-wrap">{e.company}</td>
              <td className="td-num">{e.basis ? `${lkr(e.basis)} × ${e.ratePct}%` : ''}</td>
              <td className="td-num">{e.kind === 'clawback' ? `−${lkr(e.amount)}` : lkr(e.amount)}</td>
              <td className="billing-nowrap">{e.kind === 'accrue' ? date(e.releaseOn) : ''}</td>
            </tr>
          ))}
        />
      )}
    </div>
  ) : null;

  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'codes', label: 'Codes and links', count: data.codes.filter((c) => c.active).length || undefined },
    { id: 'leads', label: 'Leads', count: activeLeads || undefined },
    { id: 'companies', label: 'Companies', count: signups || undefined },
    ...(data.totals ? [{ id: 'earnings', label: 'Earnings' }] : []),
  ];
  const panels: Record<string, React.ReactNode> = { overview, codes, leads, companies };
  if (earnings) panels.earnings = earnings;

  return (
    <ScreenTabs
      label="Referrals"
      initial={initial}
      head={
        <div className="screen-head hub-screen-head">
          <strong>Referrals</strong>
          <span className="muted-line">{rate} of licence and add-ons, before VAT</span>
          <Badge tone={live ? 'success' : 'warning'}>{live ? 'Live' : 'Not live yet'}</Badge>
        </div>
      }
      tabs={tabs}
      panels={panels}
    />
  );
}
