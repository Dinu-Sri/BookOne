'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import {
  decidePartnerAction,
  decideRoleAction,
  publishTermsAction,
  reviewDocumentAction,
  reviewPayoutAccountAction,
  savePartnerSettingsAction,
  saveShareStartAction,
} from '@/app/actions/platform-partners';
import { pushStatusToast } from '@/components/layout/status-toast';
import { askConfirm, askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { PagedTable } from '@/components/ui/paged-table';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { SelectField } from '@/components/ui/select-field';
import { SearchField, TextAreaField, TextField } from '@/components/ui/text-field';
import { DOCUMENT_KIND_LABEL, HUB_ROLE_LABEL, PARTNER_STATUS, REVIEW_STATUS, ROLE_LABEL, ROLE_STATUS } from '@bookone/partners';
import type { OutboxRow } from '@/lib/notify';
import type { PartnerDetail, PartnerListRow, PartnerSettings, TermsRow } from '@/lib/partners';
import type { CommissionEntryRow, CommissionTotals } from '@/lib/referrals';
import { PartnerCommissionPanel } from '@/components/control-room/referrals-console';

type Result = { ok: true } | { ok: false; error: string };

const date = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Colombo' }) : '';
const dateTime = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Colombo' }) : '';

function useWrite() {
  const router = useRouter();
  return async function write(fn: () => Promise<Result>, done: string) {
    await withFormPending(async () => {
      const r = await fn();
      if (!r.ok) {
        pushStatusToast({ kind: 'error', message: r.error });
        return;
      }
      pushStatusToast({ kind: 'success', message: done });
      router.refresh();
    });
  };
}

const fd = (values: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
};

// ---------- Lists ----------

export function PartnersList({ rows, waitingOnly }: { rows: PartnerListRow[]; waitingOnly?: boolean }) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (waitingOnly && !['applied', 'needs_info'].includes(r.status) && !r.roles.some((x) => x.status === 'applied') && !r.waitingDocuments && !r.waitingAccounts) return false;
      if (status && r.status !== status) return false;
      return !q || r.name.toLowerCase().includes(q) || (r.ownerEmail ?? '').toLowerCase().includes(q);
    });
  }, [rows, query, status, waitingOnly]);
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="cr-filters">
        <SearchField id={waitingOnly ? 'p-q-waiting' : 'p-q'} label="Search partners" value={query} onChange={setQuery} placeholder="Name or owner email" />
        {!waitingOnly ? (
          <SelectField
            id="p-status"
            label="Status"
            value={status}
            onChange={setStatus}
            options={[{ value: '', label: 'All statuses' }, ...Object.entries(PARTNER_STATUS).map(([value, s]) => ({ value, label: s.label }))]}
          />
        ) : null}
      </div>
      <PagedTable
        head={
          <tr>
            <th>Partner</th>
            <th>Owner</th>
            <th>Status</th>
            <th>Roles</th>
            <th>To review</th>
            <th>Applied</th>
          </tr>
        }
        rows={
          shown.length === 0
            ? [
                <tr key="none">
                  <td colSpan={6} className="muted-line">
                    {waitingOnly ? 'Nothing is waiting for review.' : 'No partners yet.'}
                  </td>
                </tr>,
              ]
            : shown.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Link href={`/control-room/partners/${r.id}`}>{r.name}</Link>
                    <div className="muted-line">{r.kind === 'business' ? 'Business' : r.kind === 'bookone' ? 'BookOne' : 'Individual'}</div>
                  </td>
                  <td>
                    {r.ownerEmail ?? '—'}
                    {!r.ownerTwoFactor ? <div className="muted-line">no two-factor</div> : null}
                  </td>
                  <td>
                    <Badge tone={PARTNER_STATUS[r.status]?.tone ?? 'neutral'}>{PARTNER_STATUS[r.status]?.label ?? r.status}</Badge>
                  </td>
                  <td>
                    {r.roles.map((x) => (
                      <div key={x.role}>
                        {ROLE_LABEL[x.role] ?? x.role}: <span className="muted-line">{ROLE_STATUS[x.status]?.label ?? x.status}</span>
                      </div>
                    ))}
                  </td>
                  <td>
                    {r.waitingDocuments ? <div>{r.waitingDocuments} document{r.waitingDocuments > 1 ? 's' : ''}</div> : null}
                    {r.waitingAccounts ? <div>{r.waitingAccounts} bank account</div> : null}
                    {!r.waitingDocuments && !r.waitingAccounts ? <span className="muted-line">—</span> : null}
                  </td>
                  <td>{date(r.appliedAt)}</td>
                </tr>
              ))
        }
      />
    </div>
  );
}

export function OutboxList({ rows }: { rows: OutboxRow[] }) {
  const tone = (s: string) => (s === 'sent' ? 'success' : s === 'failed' ? 'danger' : s === 'skipped' ? 'neutral' : 'info');
  return (
    <div className="stack" style={{ gap: 12 }}>
      <p className="muted-line">Emails BookOne sends (newest first). Without a mail provider (RESEND_API_KEY) they are marked skipped.</p>
      <PagedTable
        head={
          <tr>
            <th>To</th>
            <th>Subject</th>
            <th>Status</th>
            <th>Tries</th>
            <th>Queued</th>
          </tr>
        }
        rows={
          rows.length === 0
            ? [
                <tr key="none">
                  <td colSpan={5} className="muted-line">
                    No messages yet.
                  </td>
                </tr>,
              ]
            : rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.to}</td>
                  <td>
                    {r.subject}
                    {r.lastError ? <div className="muted-line">{r.lastError}</div> : null}
                  </td>
                  <td>
                    <Badge tone={tone(r.status)}>{r.status}</Badge>
                  </td>
                  <td className="td-num">{r.attempts}</td>
                  <td>{dateTime(r.createdAt)}</td>
                </tr>
              ))
        }
      />
    </div>
  );
}

// ---------- Terms and settings ----------

export function TermsPanel({ terms }: { terms: TermsRow[] }) {
  const write = useWrite();
  const [role, setRole] = useState('referrer');
  const last = terms.find((t) => t.role === role);
  const [title, setTitle] = useState(last?.title ?? '');
  const [body, setBody] = useState('');
  const [from, setFrom] = useState('');
  const [commission, setCommission] = useState(String((last?.rates.commission_bp ?? 1500) / 100));
  const [hold, setHold] = useState(String(last?.settings.hold_days ?? 45));
  const [minimum, setMinimum] = useState(String(last?.settings.minimum_payout ?? 5000));
  const lastSupport = terms.find((t) => t.role === 'support');
  const percent = (bp: number | undefined, or: number) => String((bp ?? or) / 100);
  const [support, setSupport] = useState({
    sharePercent: percent(lastSupport?.rates.support_share_bp, 2000),
    reducedPercent: percent(lastSupport?.rates.reduced_share_bp, 1000),
    capPercent: percent(lastSupport?.rates.partner_share_cap_bp, 3500),
    answersPercent: percent(lastSupport?.settings.first_response_min_bp, 8500),
    ratingPercent: percent(lastSupport?.settings.csat_min_bp, 8000),
    minTickets: String(lastSupport?.settings.quality_min_tickets ?? 5),
  });
  const lastReseller = terms.find((t) => t.role === 'reseller');
  const [minimumClients, setMinimumClients] = useState(String(lastReseller?.settings.minimum_clients ?? 5));
  const [minimumMonths, setMinimumMonths] = useState(String(lastReseller?.settings.minimum_within_months ?? 6));
  const supportField = (k: keyof typeof support, label: string, help?: string) => (
    <TextField id={`t-${k}`} label={label} inputMode="decimal" value={support[k]} onChange={(e) => setSupport({ ...support, [k]: e.target.value })} help={help} />
  );
  function chooseRole(r: string) {
    setRole(r);
    const l = terms.find((t) => t.role === r);
    setTitle(l?.title ?? '');
    setHold(String(l?.settings.hold_days ?? 45));
  }
  async function publish() {
    const ok = await askConfirm({
      title: `Publish version ${(last?.version ?? 0) + 1}?`,
      message:
        role === 'support'
          ? 'Terms are never changed after publishing. A company a partner supports already keeps the version it started under; one it starts to support later follows the newest version the partner accepted.'
          : 'Terms are never changed after publishing. Existing partners keep the version they accepted; new partners accept this one.',
      confirmLabel: 'Publish',
    });
    if (!ok) return;
    void write(
      () => publishTermsAction(fd({ role, title, body, effectiveFrom: from, commissionPercent: commission, holdDays: hold, minimumPayout: minimum, minimumClients, minimumMonths, ...support })),
      'Terms published.',
    );
  }
  return (
    <div className="stack" style={{ gap: 16 }}>
      <PagedTable
        head={
          <tr>
            <th>Terms</th>
            <th>Version</th>
            <th>From</th>
            <th>Share</th>
            <th>Hold</th>
            <th>Minimum payout</th>
          </tr>
        }
        rows={terms.map((t) => (
          <tr key={t.id}>
            <td>
              {t.title} {t.current ? <Badge tone="success">In force</Badge> : null}
            </td>
            <td className="td-num">{t.version}</td>
            <td>{date(t.effectiveFrom)}</td>
            <td className="td-num">{t.rates.commission_bp != null ? `${t.rates.commission_bp / 100}%` : t.rates.support_share_bp != null ? `${t.rates.support_share_bp / 100}%` : '—'}</td>
            <td className="td-num">{t.settings.hold_days != null ? `${t.settings.hold_days} days` : '—'}</td>
            <td className="td-num">{t.settings.minimum_payout != null ? `LKR ${Number(t.settings.minimum_payout).toLocaleString('en-LK')}` : '—'}</td>
          </tr>
        ))}
      />
      <section className="ux-card" aria-label="Publish a new version">
        <div className="ux-card-head">
          <h2>Publish a new version</h2>
        </div>
        <div className="ux-card-body stack" style={{ gap: 12 }}>
          <div className="hub-grid">
            <SelectField
              id="t-role"
              label="Terms"
              value={role}
              onChange={chooseRole}
              options={[
                { value: 'referrer', label: 'Referral terms' },
                { value: 'partner', label: 'Partner agreement' },
                { value: 'support', label: 'Support partner terms' },
                { value: 'reseller', label: 'Reseller terms' },
              ]}
            />
            <TextField id="t-title" label="Title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
            <DateField id="t-from" label="In force from" value={from} onChange={setFrom} />
            {role === 'referrer' ? (
              <>
                <TextField id="t-commission" label="Commission (%)" inputMode="decimal" value={commission} onChange={(e) => setCommission(e.target.value)} />
                <TextField id="t-hold" label="Hold before payable (days)" inputMode="numeric" value={hold} onChange={(e) => setHold(e.target.value)} />
                <TextField id="t-minimum" label="Minimum payout (LKR)" inputMode="numeric" value={minimum} onChange={(e) => setMinimum(e.target.value)} />
              </>
            ) : null}
            {role === 'reseller' ? (
              <>
                <TextField id="t-min-clients" label="Clients to reach" inputMode="numeric" value={minimumClients} onChange={(e) => setMinimumClients(e.target.value)} help="Written in the terms; BookOne checks it by hand." />
                <TextField id="t-min-months" label="Within (months)" inputMode="numeric" value={minimumMonths} onChange={(e) => setMinimumMonths(e.target.value)} />
              </>
            ) : null}
            {role === 'support' ? (
              <>
                {supportField('sharePercent', 'Support share (%)')}
                {supportField('reducedPercent', 'Lower share (%)', 'After two quarters in a row below the levels.')}
                {supportField('capPercent', 'Most a partner earns (%)', 'Support share and referral commission together.')}
                {supportField('answersPercent', 'First answers on time, at least (%)')}
                {supportField('ratingPercent', 'Rated 4 or 5, at least (%)')}
                {supportField('minTickets', 'Tickets before a level is judged')}
                <TextField id="t-support-hold" label="Hold before payable (days)" inputMode="numeric" value={hold} onChange={(e) => setHold(e.target.value)} />
              </>
            ) : null}
          </div>
          {last ? (
            <div>
              <Button type="button" variant="ghost" onClick={() => setBody(last.body)} disabled={body === last.body}>
                Start from version {last.version}
              </Button>
            </div>
          ) : null}
          <TextAreaField id="t-body" label="Full text" value={body} onChange={(e) => setBody(e.target.value)} rows={8} help="Shown to partners in full and stored with its hash when they accept." />
          <div>
            <Button type="button" variant="primary" onClick={publish} disabled={!body.trim() || !from || !title.trim()}>
              Publish
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}

/** The day the support share starts (design 10.3): agreed with the published terms, then never moved once it has begun. */
export function ShareStartForm({ start }: { start: { from: string | null; started: boolean } }) {
  const write = useWrite();
  const [from, setFrom] = useState(start.from ?? '');
  async function save(value: string) {
    const ok = await askConfirm({
      title: value ? `Start the support share on ${date(value)}?` : 'Clear the start day?',
      message: value
        ? 'Support partners earn for every month of service that begins from that day, and are told now. Publish the support terms first. Once the day has come it cannot be changed.'
        : 'Support partners are told that the share does not start yet.',
      confirmLabel: value ? 'Set the day' : 'Clear',
      tone: 'warning',
    });
    if (ok) void write(() => saveShareStartAction(fd({ from: value })), 'Saved.');
  }
  return (
    <section className="ux-card" aria-label="Support share">
      <div className="ux-card-head">
        <h2>Support share</h2>
        <span>{start.from ? `${start.started ? 'Started' : 'Starts'} on ${date(start.from)}` : 'Not started: support partners earn nothing yet'}</span>
      </div>
      {start.started ? null : (
        <div className="ux-card-body stack" style={{ gap: 12 }}>
          <div className="hub-grid">
            <DateField id="ps-share-from" label="Starts on" value={from} onChange={setFrom} />
          </div>
          <div className="support-actions">
            <Button type="button" variant="primary" disabled={!from || from === start.from} onClick={() => void save(from)}>
              Set the day
            </Button>
            {start.from ? (
              <Button type="button" variant="ghost" onClick={() => void save('')}>
                Clear
              </Button>
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}

export function PartnerSettingsForm({ settings }: { settings: PartnerSettings }) {
  const write = useWrite();
  const [open, setOpen] = useState(settings.applicationsOpen ? 'yes' : 'no');
  const [wait, setWait] = useState(String(settings.payoutAccountWaitDays));
  return (
    <section className="ux-card" aria-label="Partner settings">
      <div className="ux-card-head">
        <h2>Partner settings</h2>
      </div>
      <div className="ux-card-body stack" style={{ gap: 12 }}>
        <div className="hub-grid">
          <SelectField
            id="ps-open"
            label="Applications"
            value={open}
            onChange={setOpen}
            options={[
              { value: 'yes', label: 'Open' },
              { value: 'no', label: 'Closed' },
            ]}
          />
          <TextField id="ps-wait" label="Wait after a bank change (days)" inputMode="numeric" value={wait} onChange={(e) => setWait(e.target.value.replace(/\D/g, '').slice(0, 2))} help="Payouts wait this long after a payout account is changed." />
        </div>
        <div className="support-actions">
          <Button type="button" variant="primary" onClick={() => write(() => savePartnerSettingsAction(fd({ applicationsOpen: open, payoutAccountWaitDays: wait })), 'Settings saved.')}>
            Save
          </Button>
        </div>
      </div>
    </section>
  );
}

// ---------- One partner ----------

const PARTNER_ACTIONS: Record<string, { decision: string; label: string; variant: 'primary' | 'secondary'; ask?: string }[]> = {
  applied: [
    { decision: 'approve', label: 'Approve partner', variant: 'primary' },
    { decision: 'needs_info', label: 'Ask for information', variant: 'secondary', ask: 'What is needed?' },
    { decision: 'refuse', label: 'Refuse', variant: 'secondary', ask: 'Why is it refused?' },
  ],
  needs_info: [
    { decision: 'approve', label: 'Approve partner', variant: 'primary' },
    { decision: 'refuse', label: 'Refuse', variant: 'secondary', ask: 'Why is it refused?' },
  ],
  active: [
    { decision: 'suspend', label: 'Suspend', variant: 'secondary', ask: 'Why is it suspended?' },
    { decision: 'terminate', label: 'End partnership', variant: 'secondary', ask: 'Why does it end?' },
  ],
  suspended: [
    { decision: 'reactivate', label: 'Make active again', variant: 'primary' },
    { decision: 'terminate', label: 'End partnership', variant: 'secondary', ask: 'Why does it end?' },
  ],
};

const ROLE_ACTIONS: Record<string, { decision: string; label: string; variant: 'primary' | 'secondary'; ask?: string }[]> = {
  applied: [
    { decision: 'approve', label: 'Make live', variant: 'primary' },
    { decision: 'refuse', label: 'Refuse', variant: 'secondary', ask: 'Why is the role refused?' },
  ],
  active: [
    { decision: 'suspend', label: 'Suspend', variant: 'secondary', ask: 'Why is the role suspended?' },
    { decision: 'terminate', label: 'End', variant: 'secondary', ask: 'Why does the role end?' },
  ],
  suspended: [
    { decision: 'reactivate', label: 'Make live again', variant: 'primary' },
    { decision: 'terminate', label: 'End', variant: 'secondary', ask: 'Why does the role end?' },
  ],
};

export function PartnerDecisionButtons({ partner }: { partner: PartnerDetail }) {
  const write = useWrite();
  async function decide(a: { decision: string; label: string; ask?: string }) {
    let reason = '';
    if (a.ask) {
      const r = await askText({ title: a.label, message: partner.legalName, label: a.ask, confirmLabel: a.label, tone: a.decision === 'refuse' || a.decision === 'terminate' ? 'danger' : 'primary' });
      if (r === null) return;
      reason = r;
    } else if (!(await askConfirm({ title: `${a.label}?`, message: partner.legalName, confirmLabel: a.label }))) return;
    void write(() => decidePartnerAction(fd({ partnerId: partner.id, decision: a.decision, reason })), 'Saved. The partner is told by email.');
  }
  const actions = PARTNER_ACTIONS[partner.status] ?? [];
  if (actions.length === 0) return null;
  return (
    <span className="cr-partner-actions">
      {actions.map((a) => (
        <Button key={a.decision} type="button" variant={a.variant} onClick={() => decide(a)}>
          {a.label}
        </Button>
      ))}
    </span>
  );
}

export function PartnerRolesPanel({ partner }: { partner: PartnerDetail }) {
  const write = useWrite();
  async function decide(roleId: string, a: { decision: string; label: string; ask?: string }) {
    let reason = '';
    if (a.ask) {
      const r = await askText({ title: a.label, message: partner.legalName, label: a.ask, confirmLabel: a.label });
      if (r === null) return;
      reason = r;
    }
    void write(() => decideRoleAction(fd({ partnerId: partner.id, roleId, decision: a.decision, reason })), 'Saved. The partner is told by email.');
  }
  return (
    <PagedTable
      head={
        <tr>
          <th>Role</th>
          <th>Status</th>
          <th>Terms</th>
          <th>Decided</th>
          <th aria-label="Actions" />
        </tr>
      }
      rows={partner.roles.map((r) => (
        <tr key={r.id}>
          <td>{ROLE_LABEL[r.role] ?? r.role}</td>
          <td>
            <Badge tone={ROLE_STATUS[r.status]?.tone ?? 'neutral'}>{ROLE_STATUS[r.status]?.label ?? r.status}</Badge>
            {r.reason ? <div className="muted-line">{r.reason}</div> : null}
          </td>
          <td>{r.termsVersion ? `version ${r.termsVersion}` : '—'}</td>
          <td>{date(r.decidedAt)}</td>
          <td className="td-actions">
            {partner.status === 'active'
              ? (ROLE_ACTIONS[r.status] ?? []).map((a) => (
                  <Button key={a.decision} type="button" variant={a.variant} onClick={() => decide(r.id, a)}>
                    {a.label}
                  </Button>
                ))
              : null}
          </td>
        </tr>
      ))}
    />
  );
}

export function PartnerDocumentsPanel({ partner }: { partner: PartnerDetail }) {
  const write = useWrite();
  async function review(id: string, verdict: 'verified' | 'rejected') {
    let note = '';
    if (verdict === 'rejected') {
      const r = await askText({ title: 'Reject this document?', label: 'Why (the partner sees this)', confirmLabel: 'Reject', tone: 'danger' });
      if (r === null) return;
      note = r;
    }
    void write(() => reviewDocumentAction(fd({ partnerId: partner.id, documentId: id, verdict, note })), verdict === 'verified' ? 'Document verified.' : 'Document rejected.');
  }
  return (
    <PagedTable
      head={
        <tr>
          <th>Document</th>
          <th>File</th>
          <th>Added</th>
          <th>Expires</th>
          <th>Status</th>
          <th aria-label="Actions" />
        </tr>
      }
      rows={
        partner.documents.length === 0
          ? [
              <tr key="none">
                <td colSpan={6} className="muted-line">
                  No documents yet.
                </td>
              </tr>,
            ]
          : partner.documents.map((d) => (
              <tr key={d.id}>
                <td>{DOCUMENT_KIND_LABEL[d.kind] ?? d.kind}</td>
                <td>
                  <a href={`/api/partners/documents/${d.id}`} target="_blank" rel="noreferrer">
                    {d.fileName}
                  </a>
                </td>
                <td>{date(d.createdAt)}</td>
                <td>{date(d.expiresOn)}</td>
                <td>
                  <Badge tone={REVIEW_STATUS[d.status]?.tone ?? 'neutral'}>{REVIEW_STATUS[d.status]?.label ?? d.status}</Badge>
                  {d.reviewNote ? <div className="muted-line">{d.reviewNote}</div> : null}
                </td>
                <td className="td-actions">
                  {d.status === 'pending' ? (
                    <>
                      <Button type="button" variant="primary" onClick={() => review(d.id, 'verified')}>
                        Verify
                      </Button>
                      <Button type="button" variant="secondary" onClick={() => review(d.id, 'rejected')}>
                        Reject
                      </Button>
                    </>
                  ) : null}
                </td>
              </tr>
            ))
      }
    />
  );
}

export function PartnerAccountsPanel({ partner }: { partner: PartnerDetail }) {
  const write = useWrite();
  async function review(id: string, verdict: 'verified' | 'rejected') {
    let note = '';
    if (verdict === 'rejected') {
      const r = await askText({ title: 'Reject this payout account?', label: 'Why (the partner sees this)', confirmLabel: 'Reject', tone: 'danger' });
      if (r === null) return;
      note = r;
    } else if (
      !(await askConfirm({
        title: 'Verify this payout account?',
        message: 'Check that the bank letter shows this account number in the partner’s own name.',
        confirmLabel: 'Verify',
      }))
    )
      return;
    void write(() => reviewPayoutAccountAction(fd({ partnerId: partner.id, accountId: id, verdict, note })), verdict === 'verified' ? 'Payout account verified.' : 'Payout account rejected.');
  }
  return (
    <PagedTable
      head={
        <tr>
          <th>Bank</th>
          <th>Account number</th>
          <th>Name</th>
          <th>Proof</th>
          <th>Status</th>
          <th aria-label="Actions" />
        </tr>
      }
      rows={
        partner.payoutAccounts.length === 0
          ? [
              <tr key="none">
                <td colSpan={6} className="muted-line">
                  No payout account yet.
                </td>
              </tr>,
            ]
          : partner.payoutAccounts.map((a) => (
              <tr key={a.id}>
                <td>
                  {a.bankName}
                  <div className="muted-line">{a.branch}</div>
                </td>
                <td>{a.accountTail}</td>
                <td>{a.accountName}</td>
                <td>
                  <a href={`/api/partners/documents/${a.proofDocumentId}`} target="_blank" rel="noreferrer">
                    Bank letter
                  </a>
                </td>
                <td>
                  <Badge tone={REVIEW_STATUS[a.status]?.tone ?? 'neutral'}>{REVIEW_STATUS[a.status]?.label ?? a.status}</Badge>
                  {a.usableFrom ? <div className="muted-line">payouts from {date(a.usableFrom)}</div> : null}
                  {a.reviewNote ? <div className="muted-line">{a.reviewNote}</div> : null}
                </td>
                <td className="td-actions">
                  {a.status === 'pending' ? (
                    <>
                      <Button type="button" variant="primary" onClick={() => review(a.id, 'verified')}>
                        Verify
                      </Button>
                      <Button type="button" variant="secondary" onClick={() => review(a.id, 'rejected')}>
                        Reject
                      </Button>
                    </>
                  ) : null}
                </td>
              </tr>
            ))
      }
    />
  );
}

export function PartnerPeoplePanel({ partner }: { partner: PartnerDetail }) {
  return (
    <div className="stack" style={{ gap: 16 }}>
      <PagedTable
        head={
          <tr>
            <th>Person</th>
            <th>Role</th>
            <th>Two-factor</th>
            <th>Added</th>
          </tr>
        }
        rows={partner.members.map((m) => (
          <tr key={m.id}>
            <td>
              {m.name || m.email}
              {m.name ? <div className="muted-line">{m.email}</div> : null}
            </td>
            <td>{HUB_ROLE_LABEL[m.hubRole] ?? m.hubRole}</td>
            <td>
              <Badge tone={m.twoFactor ? 'success' : 'warning'}>{m.twoFactor ? 'On' : 'Not set up'}</Badge>
            </td>
            <td>{date(m.createdAt)}</td>
          </tr>
        ))}
      />
      <PagedTable
        head={
          <tr>
            <th>Agreement</th>
            <th>Version</th>
            <th>Accepted</th>
            <th>By</th>
          </tr>
        }
        rows={partner.acceptances.map((a) => (
          <tr key={a.termsId}>
            <td>{a.title}</td>
            <td className="td-num">{a.version}</td>
            <td>{dateTime(a.acceptedAt)}</td>
            <td>{a.acceptedBy}</td>
          </tr>
        ))}
      />
    </div>
  );
}

export function PartnerHistoryPanel({ partner }: { partner: PartnerDetail }) {
  return (
    <PagedTable
      head={
        <tr>
          <th>When</th>
          <th>Change</th>
          <th>Reason</th>
        </tr>
      }
      rows={partner.events.map((e, i) => (
        <tr key={i}>
          <td>{dateTime(e.at)}</td>
          <td>
            {e.from ? `${PARTNER_STATUS[e.from]?.label ?? e.from} → ` : ''}
            {PARTNER_STATUS[e.to]?.label ?? e.to}
          </td>
          <td>{e.reason ?? ''}</td>
        </tr>
      ))}
    />
  );
}

export function PartnerDetailsList({ partner: p }: { partner: PartnerDetail }) {
  const items: [string, string][] = [
    ['Kind', p.kind === 'business' ? 'Business' : p.kind === 'bookone' ? 'BookOne' : 'Individual'],
    [p.kind === 'business' ? 'Registration number' : 'NIC or passport', p.idNumber || '—'],
    ['TIN', p.tin ?? '—'],
    ['VAT number', p.vatNumber ?? '—'],
    ['Email', p.email],
    ['Phone', p.phone],
    ['Address', p.district ? `${p.address}, ${p.district}` : p.address],
    ['Tier', p.tier],
    ['Applied', dateTime(p.createdAt)],
  ];
  return (
    <dl className="cr-partner-details">
      {items.map(([k, v]) => (
        <div key={k} className="cr-partner-detail">
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PartnerHead({ partner: p }: { partner: PartnerDetail }) {
  const status = PARTNER_STATUS[p.status] ?? { label: p.status, tone: 'neutral' as const };
  const ownerTwoFactor = p.members.some((m) => m.hubRole === 'owner' && m.twoFactor);
  return (
    <div className="screen-head cr-partner-head">
      <strong>{p.tradingName ? `${p.tradingName} (${p.legalName})` : p.legalName}</strong>
      <Badge tone={status.tone}>{status.label}</Badge>
      {!ownerTwoFactor ? <Badge tone="warning">Owner has no two-factor</Badge> : null}
      {p.statusReason ? <span className="muted-line">{p.statusReason}</span> : null}
    </div>
  );
}

/** Control Room → Partners → one partner: the whole screen, so every element is made on the client. */
export function PartnerScreen({
  partner: p,
  initial,
  commission,
}: {
  partner: PartnerDetail;
  initial?: string;
  commission?: { totals: CommissionTotals; entries: CommissionEntryRow[] } | null;
}) {
  const waitingDocs = p.documents.filter((d) => d.status === 'pending').length;
  const waitingAccounts = p.payoutAccounts.filter((a) => a.status === 'pending').length;
  const waitingRoles = p.roles.filter((r) => r.status === 'applied').length;
  return (
    <ScreenTabs
      label="Partner"
      initial={initial}
      backHref="/control-room/partners?tab=partners"
      backLabel="Partners"
      actions={<PartnerDecisionButtons partner={p} />}
      head={<PartnerHead partner={p} />}
      tabs={[
        { id: 'details', label: 'Details' },
        { id: 'roles', label: 'Roles', count: waitingRoles || undefined, tone: waitingRoles ? 'warning' : undefined },
        { id: 'documents', label: 'Documents', count: waitingDocs || undefined, tone: waitingDocs ? 'warning' : undefined },
        { id: 'bank', label: 'Bank account', count: waitingAccounts || undefined, tone: waitingAccounts ? 'warning' : undefined },
        { id: 'people', label: 'People and agreements' },
        ...(commission ? [{ id: 'commission', label: 'Commission' }] : []),
        { id: 'history', label: 'History' },
      ]}
      panels={{
        details: <PartnerDetailsList partner={p} />,
        roles: <PartnerRolesPanel partner={p} />,
        documents: <PartnerDocumentsPanel partner={p} />,
        bank: <PartnerAccountsPanel partner={p} />,
        people: <PartnerPeoplePanel partner={p} />,
        history: <PartnerHistoryPanel partner={p} />,
        ...(commission ? { commission: <PartnerCommissionPanel totals={commission.totals} entries={commission.entries} /> } : {}),
      }}
    />
  );
}
