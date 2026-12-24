'use client';

import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { openBooksAction, requestAccessAction } from '@/app/actions/access-grants';
import { pushStatusToast } from '@/components/layout/status-toast';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { PagedTable } from '@/components/ui/paged-table';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';
import type { ClientCompany, JobChoice } from '@/lib/access-grants';

const LENGTHS = [
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
  { value: '90', label: '3 months' },
  { value: '180', label: '6 months' },
  { value: '365', label: '12 months' },
];
const date = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Colombo' });

function jobWords(job: { write: boolean; sensitive: boolean }): string {
  if (job.sensitive) return 'Can change team, settings, banking or payments';
  if (job.write) return 'Can add and change entries';
  return 'Can only look';
}

function RequestForm({ partnerId, client, jobs, onDone }: { partnerId: string; client: ClientCompany; jobs: JobChoice[]; onDone: () => void }) {
  const router = useRouter();
  const [roleId, setRoleId] = useState((jobs.find((j) => !j.write) ?? jobs[0])?.id ?? '');
  const [days, setDays] = useState('30');
  const [note, setNote] = useState('');
  const job = jobs.find((j) => j.id === roleId);
  return (
    <form
      className="hub-client-request stack"
      style={{ gap: 12 }}
      onSubmit={(e) => {
        e.preventDefault();
        void withFormPending(async () => {
          const f = new FormData();
          for (const [k, v] of Object.entries({ partnerId, tenantId: client.tenantId, roleId, days, note })) f.set(k, v);
          const r = await requestAccessAction(f);
          if (!r.ok) {
            pushStatusToast({ kind: 'error', message: r.error });
            return;
          }
          pushStatusToast({ kind: 'success', message: r.message ?? 'Asked' });
          onDone();
          router.refresh();
        });
      }}
    >
      <strong>Ask {client.name} for access</strong>
      <div className="access-grid">
        <SelectField
          id={`req-job-${client.tenantId}`}
          label="Job"
          value={roleId}
          onChange={setRoleId}
          options={jobs.map((j) => ({ value: j.id, label: j.name, description: jobWords(j) }))}
          help={job ? jobWords(job) : undefined}
        />
        <SelectField id={`req-days-${client.tenantId}`} label="For" value={days} onChange={setDays} options={LENGTHS} />
      </div>
      <TextField id={`req-note-${client.tenantId}`} label="What you need it for" value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: year-end accounts" />
      <div className="access-actions">
        <Button variant="ghost" type="button" onClick={onDone}>
          Cancel
        </Button>
        <Button variant="primary" type="submit" disabled={!roleId || !note.trim()}>
          Ask for access
        </Button>
      </div>
    </form>
  );
}

/**
 * Partner Hub → Clients (docs/PARTNER_PROGRAMME_DESIGN.md 8.3, 8.5): the companies the partnership works with, what
 * access each gave and until when, Request access, and Open books (the person's external membership in the company).
 */
export function ClientsScreen({
  partnerId,
  clients,
  jobs,
  canWork,
  why,
  support,
  reseller,
}: {
  partnerId: string;
  clients: ClientCompany[];
  jobs: Record<string, JobChoice[]>;
  canWork: boolean;
  why: string | null;
  /** The health of the companies it helps, and those it supports (a support partner). */
  support?: ReactNode;
  /** The companies it bills (a reseller). */
  reseller?: ReactNode;
}) {
  const [asking, setAsking] = useState<string | null>(null);
  async function open(grantId: string) {
    await withFormPending(async () => {
      const f = new FormData();
      f.set('partnerId', partnerId);
      f.set('grantId', grantId);
      const r = await openBooksAction(f);
      if (!r.ok) {
        pushStatusToast({ kind: 'error', message: r.error });
        return;
      }
      window.location.assign(r.redirect ?? '/');
    });
  }
  const askingClient = clients.find((c) => c.tenantId === asking) ?? null;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="screen-head hub-screen-head">
        <strong>Clients</strong>
        <span className="muted-line">Companies you referred, and companies that gave you access to their books</span>
      </div>
      {why ? <p className="hub-note">{why}</p> : null}
      {askingClient ? (
        <section className="ux-card" aria-label="Request access">
          <div className="ux-card-body">
            <RequestForm partnerId={partnerId} client={askingClient} jobs={jobs[askingClient.tenantId] ?? []} onDone={() => setAsking(null)} />
          </div>
        </section>
      ) : null}
      {reseller}
      {support}
      <section className="ux-card" aria-label="Clients">
        <div className="ux-card-head">
          <h2>Your clients</h2>
          <span>Everything you do in a client&apos;s books is recorded in its access log</span>
        </div>
        <div className="ux-card-body">
          {clients.length === 0 ? (
            <p className="muted-line">No clients yet. A company you refer, or one that gives you access from Company → Access, shows here.</p>
          ) : (
            <PagedTable
              head={
                <tr>
                  <th>Company</th>
                  <th>Access</th>
                  <th>Until</th>
                  <th aria-label="Actions" />
                </tr>
              }
              rows={clients.map((c) => (
                <tr key={c.tenantId}>
                  <td className="asset-wrap">
                    {c.name}
                    <div className="muted-line">{c.source === 'reseller' ? 'You bill it' : c.source === 'support' ? 'You support it' : c.source === 'referral' ? 'Referred by you' : 'Gave you access'}</div>
                  </td>
                  <td className="asset-wrap">
                    {c.live ? (
                      <>
                        <Badge tone="success">{c.live.job}</Badge>
                        <div className="muted-line">{c.live.members}</div>
                      </>
                    ) : c.pending ? (
                      <Badge tone="warning">Asked: {c.pending.job}</Badge>
                    ) : (
                      <span className="muted-line">None</span>
                    )}
                  </td>
                  <td className="billing-nowrap">{c.live ? date(c.live.endsAt) : c.pending ? `${c.pending.days} days asked` : '—'}</td>
                  <td className="hub-row-actions">
                    {c.live ? (
                      <Button variant="primary" type="button" disabled={!canWork} onClick={() => void open(c.live!.id)}>
                        Open books
                      </Button>
                    ) : null}
                    {!c.live && !c.pending ? (
                      <Button variant="secondary" type="button" disabled={!canWork} onClick={() => setAsking(c.tenantId)}>
                        Request access
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            />
          )}
        </div>
      </section>
    </div>
  );
}
