'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  approveRequestAction,
  declineRequestAction,
  findPartnerAction,
  giveAccessAction,
  revokeGrantAction, saveChangeNoticeAction,
} from '@/app/actions/access-grants';
import { pushStatusToast } from '@/components/layout/status-toast';
import { askConfirm, askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { PagedTable } from '@/components/ui/paged-table';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';
import type { AccessLogRow, GrantRow, JobChoice } from '@/lib/access-grants';

type Result = { ok: true; message?: string } | { ok: false; error: string };
type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

const LENGTHS = [
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
  { value: '90', label: '3 months' },
  { value: '180', label: '6 months' },
  { value: '365', label: '12 months' },
];
const STATUS: Record<string, { label: string; tone: Tone }> = {
  requested: { label: 'Waiting for you', tone: 'warning' },
  active: { label: 'Active', tone: 'success' },
  declined: { label: 'Declined', tone: 'neutral' },
  lapsed: { label: 'Not answered', tone: 'neutral' },
  revoked: { label: 'Revoked', tone: 'neutral' },
  expired: { label: 'Ended', tone: 'neutral' },
};
const KIND: Record<string, string> = { page: 'Opened', read: 'Read', write: 'Changed' };

const date = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Colombo' }) : '';
const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Colombo' });

function useWrite() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function write(action: (f: FormData) => Promise<Result>, values: Record<string, string>, after?: () => void) {
    setBusy(true);
    try {
      await withFormPending(async () => {
        const f = new FormData();
        for (const [k, v] of Object.entries(values)) f.set(k, v);
        const r = await action(f);
        if (!r.ok) {
          pushStatusToast({ kind: 'error', message: r.error });
          return;
        }
        pushStatusToast({ kind: 'success', message: r.message ?? 'Saved' });
        after?.();
        router.refresh();
      });
    } finally {
      setBusy(false);
    }
  }
  return { write, busy };
}

/** What the job lets the partner do, in words (design 8.5: writing jobs list their riskiest permissions). */
function jobWords(job: { write: boolean; sensitive: boolean }): string {
  if (job.sensitive) return 'Can change team, settings, banking or payments';
  if (job.write) return 'Can add and change entries';
  return 'Can only look';
}

function GiveAccess({ jobs, companyName, busy, write }: { jobs: JobChoice[]; companyName: string; busy: boolean; write: ReturnType<typeof useWrite>['write'] }) {
  const [query, setQuery] = useState('');
  const [partner, setPartner] = useState<{ id: string; name: string } | null>(null);
  const viewer = jobs.find((j) => !j.write) ?? jobs[0];
  const [roleId, setRoleId] = useState(viewer?.id ?? '');
  const [days, setDays] = useState('30');
  const [note, setNote] = useState('');
  const [confirmName, setConfirmName] = useState('');
  const job = jobs.find((j) => j.id === roleId);

  async function find() {
    await withFormPending(async () => {
      const f = new FormData();
      f.set('query', query);
      const r = await findPartnerAction(f);
      if (!r.ok) {
        setPartner(null);
        pushStatusToast({ kind: 'error', message: r.error });
        return;
      }
      setPartner(r.partner);
    });
  }
  function reset() {
    setPartner(null);
    setQuery('');
    setNote('');
    setConfirmName('');
  }
  return (
    <section className="ux-card" aria-label="Give a partner access">
      <div className="ux-card-head">
        <h2>Give a partner access</h2>
        <span>Your accountant or support partner, for a time you choose</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 12 }}>
        <div className="access-find">
          <TextField
            id="access-partner"
            label="Partner's email or referral code"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPartner(null);
            }}
            help="The email the partner registered with BookOne, or its referral code."
          />
          <Button variant="secondary" type="button" disabled={busy || query.trim().length < 3} onClick={() => void find()}>
            Find
          </Button>
        </div>
        {partner ? (
          <form
            className="stack"
            style={{ gap: 12 }}
            onSubmit={(e) => {
              e.preventDefault();
              void write(giveAccessAction, { partnerId: partner.id, roleId, days, note, confirmName }, reset);
            }}
          >
            <p className="access-partner-found">
              <strong>{partner.name}</strong> <span className="muted-line">· a BookOne partner. All its agents get the access.</span>
            </p>
            <div className="access-grid">
              <SelectField
                id="access-job"
                label="Job"
                value={roleId}
                onChange={setRoleId}
                options={jobs.map((j) => ({ value: j.id, label: j.name, description: jobWords(j) }))}
                help={job ? jobWords(job) : undefined}
              />
              <SelectField id="access-days" label="For" value={days} onChange={setDays} options={LENGTHS} />
            </div>
            <TextField id="access-note" label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: monthly bookkeeping" />
            {job?.sensitive ? (
              <TextField
                id="access-confirm"
                label={`Type ${companyName} to confirm`}
                value={confirmName}
                onChange={(e) => setConfirmName(e.target.value)}
                help="This job can change your team, settings, banking or payments. Only an owner can give it."
              />
            ) : null}
            <div className="access-actions">
              <Button variant="ghost" type="button" onClick={reset} disabled={busy}>
                Cancel
              </Button>
              <Button variant="primary" type="submit" disabled={busy || !roleId}>
                Give access
              </Button>
            </div>
          </form>
        ) : null}
      </div>
    </section>
  );
}

function GrantTable({ rows, canWrite, busy, write, companyName }: { rows: GrantRow[]; canWrite: boolean; busy: boolean; write: ReturnType<typeof useWrite>['write']; companyName: string }) {
  async function approve(g: GrantRow) {
    if (g.sensitive) {
      const typed = await askText({
        title: `Approve ${g.partnerName} as ${g.job}?`,
        message: `This job can change your team, settings, banking or payments, for ${g.days} days. Only an owner can approve it. Type ${companyName} to confirm.`,
        label: 'Company name',
        confirmLabel: 'Approve',
        tone: 'warning',
      });
      if (typed !== null) await write(approveRequestAction, { grantId: g.id, confirmName: typed });
      return;
    }
    const ok = await askConfirm({
      title: `Approve ${g.partnerName} as ${g.job}?`,
      message: `${jobWords(g)}. For ${g.days} days from now. You can revoke it at any time.`,
      confirmLabel: 'Approve',
    });
    if (ok) await write(approveRequestAction, { grantId: g.id });
  }
  async function decline(g: GrantRow) {
    const reason = await askText({ title: `Decline ${g.partnerName}'s request?`, message: 'The partner is told why.', label: 'Why', confirmLabel: 'Decline' });
    if (reason !== null) await write(declineRequestAction, { grantId: g.id, reason });
  }
  async function revoke(g: GrantRow) {
    const reason = await askText({
      title: `Revoke ${g.partnerName}'s access?`,
      message: 'Its people are out of your books at once. Anything they were typing and had not saved is lost.',
      label: 'Why',
      confirmLabel: 'Revoke',
      tone: 'danger',
    });
    if (reason !== null) await write(revokeGrantAction, { grantId: g.id, reason });
  }
  return (
    <PagedTable
      head={
        <tr>
          <th>Partner</th>
          <th>Job</th>
          <th>Why</th>
          <th>From</th>
          <th>Until</th>
          <th>Status</th>
          <th aria-label="Actions" />
        </tr>
      }
      rows={rows.map((g) => (
        <tr key={g.id}>
          <td className="asset-wrap">
            {g.partnerName}
            <div className="muted-line">{g.members}</div>
          </td>
          <td className="asset-wrap">
            {g.job}
            <div className={g.write ? 'access-writes' : 'muted-line'}>{jobWords(g)}</div>
          </td>
          <td className="asset-wrap">
            {g.note ?? '—'}
            {g.declineReason ? <div className="muted-line">Declined: {g.declineReason}</div> : null}
            {g.endReason && g.status !== 'expired' ? <div className="muted-line">Ended: {g.endReason}</div> : null}
          </td>
          <td className="billing-nowrap">{g.status === 'requested' ? `Asked ${date(g.createdAt)}` : date(g.startsAt)}</td>
          <td className="billing-nowrap">{g.status === 'requested' ? `${g.days} days` : date(g.endedAt ?? g.endsAt)}</td>
          <td>
            <Badge tone={STATUS[g.status]?.tone ?? 'neutral'}>{STATUS[g.status]?.label ?? g.status}</Badge>
          </td>
          <td className="hub-row-actions">
            {canWrite && g.status === 'requested' ? (
              <>
                <Button variant="secondary" type="button" disabled={busy} onClick={() => void approve(g)}>
                  Approve
                </Button>
                <Button variant="ghost" type="button" disabled={busy} onClick={() => void decline(g)}>
                  Decline
                </Button>
              </>
            ) : null}
            {canWrite && g.status === 'active' ? (
              <Button variant="ghost" type="button" disabled={busy} onClick={() => void revoke(g)}>
                Revoke
              </Button>
            ) : null}
          </td>
        </tr>
      ))}
    />
  );
}

/**
 * Company → Access, "Who can see my books" (docs/PARTNER_PROGRAMME_DESIGN.md 8.4): requests to decide, the access
 * given and when it ends, past access, and the access log of every page opened and every change made under a grant.
 */
export function AccessConsole({
  grants,
  log,
  jobs,
  notice,
  canWrite,
  companyName,
}: {
  grants: GrantRow[];
  log: AccessLogRow[];
  jobs: JobChoice[];
  notice: 'daily' | 'instant';
  canWrite: boolean;
  companyName: string;
}) {
  const { write, busy } = useWrite();
  const current = grants.filter((g) => g.status === 'requested' || g.status === 'active');
  const past = grants.filter((g) => g.status !== 'requested' && g.status !== 'active');
  const waiting = grants.filter((g) => g.status === 'requested').length;
  const panels = {
    access: (
      <div className="stack" style={{ gap: 16 }}>
        {canWrite ? <GiveAccess jobs={jobs} companyName={companyName} busy={busy} write={write} /> : null}
        <section className="ux-card" aria-label="Who can see your books">
          <div className="ux-card-head">
            <h2>Who can see your books</h2>
            <span>{waiting ? `${waiting} waiting for you` : 'Partners you gave access, and requests'}</span>
          </div>
          <div className="ux-card-body">
            {current.length === 0 ? (
              <p className="muted-line">No partner can see your books. Give access above, or a partner can ask from its Partner Hub.</p>
            ) : (
              <GrantTable rows={current} canWrite={canWrite} busy={busy} write={write} companyName={companyName} />
            )}
          </div>
        </section>
      </div>
    ),
    past: (
      <section className="ux-card" aria-label="Past access">
        <div className="ux-card-head">
          <h2>Past access</h2>
          <span>Ended, revoked, declined and unanswered</span>
        </div>
        <div className="ux-card-body">
          {past.length === 0 ? <p className="muted-line">Nothing yet.</p> : <GrantTable rows={past} canWrite={false} busy={busy} write={write} companyName={companyName} />}
        </div>
      </section>
    ),
    log: (
      <section className="ux-card" aria-label="Access log">
        <div className="ux-card-head">
          <h2>Access log</h2>
          <span>Every page a partner opened and every change it made, newest first</span>
        </div>
        <div className="ux-card-body stack" style={{ gap: 12 }}>
          <div className="access-grid">
            <SelectField
              id="access-notice"
              label="Email owners and admins about changes"
              value={notice}
              onChange={(v) => void write(saveChangeNoticeAction, { changes: v })}
              disabled={!canWrite || busy}
              options={[
                { value: 'daily', label: 'A summary the next day' },
                { value: 'instant', label: 'As they happen' },
              ]}
            />
          </div>
          {log.length === 0 ? (
            <p className="muted-line">No partner has opened your books yet.</p>
          ) : (
            <PagedTable
              head={
                <tr>
                  <th>When</th>
                  <th>Partner</th>
                  <th>Person</th>
                  <th>What</th>
                </tr>
              }
              rows={log.map((l) => (
                <tr key={l.id}>
                  <td className="billing-nowrap">{dateTime(l.at)}</td>
                  <td className="asset-wrap">{l.partnerName}</td>
                  <td className="asset-wrap">{l.person}</td>
                  <td className="asset-wrap">
                    <Badge tone={l.kind === 'write' ? 'warning' : 'neutral'}>{KIND[l.kind] ?? l.kind}</Badge> {l.what}
                  </td>
                </tr>
              ))}
            />
          )}
        </div>
      </section>
    ),
  };
  return (
    <ScreenTabs
      label="Access"
      head={
        <div className="screen-head">
          <strong>Who can see my books</strong>
          <span className="muted-line">Partners never see your subscription, your team or this page.</span>
        </div>
      }
      tabs={[
        { id: 'access', label: 'Access', count: waiting || undefined, tone: waiting ? 'warning' : undefined },
        { id: 'past', label: 'Past', count: past.length || undefined },
        { id: 'log', label: 'Access log' },
      ]}
      panels={panels}
    />
  );
}
