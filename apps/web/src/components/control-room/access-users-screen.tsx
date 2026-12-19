'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { listPlatformUsers, resetUserTwoFactor, saveTwoFactorPolicy, type PlatformUserRow } from '@/app/actions/platform';
import type { TwoFactorPolicy } from '@bookone/auth';
import { pushStatusToast } from '@/components/layout/status-toast';
import { askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { SelectField } from '@/components/ui/select-field';
import { SearchField, TextField } from '@/components/ui/text-field';
import { entityKindLabel } from '@/lib/entity-labels';

function TwoFactorPolicyCard({ policy }: { policy: TwoFactorPolicy }) {
  const [required, setRequired] = useState(policy.operatorsRequired ? 'yes' : 'no');
  const [days, setDays] = useState(String(policy.graceDays));
  const [saved, setSaved] = useState(policy);
  const changed = (required === 'yes') !== saved.operatorsRequired || Number(days) !== saved.graceDays;

  async function save() {
    await withFormPending(async () => {
      const r = await saveTwoFactorPolicy(required === 'yes', Number(days));
      if (!r.ok) return pushStatusToast({ kind: 'error', message: r.error });
      setSaved(r.policy);
      pushStatusToast({ kind: 'success', message: 'Two-factor setting saved.' });
    });
  }

  return (
    <section className="ux-card" aria-label="Two-factor sign-in for operators">
      <div className="ux-card-head">
        <h2>Two-factor sign-in for operators</h2>
        <Badge tone={saved.operatorsRequired ? 'success' : 'warning'}>{saved.operatorsRequired ? 'Required' : 'Not required'}</Badge>
      </div>
      <div className="ux-card-body">
        <p className="muted-line">
          Everyone else can turn it on in Security; nobody else is ever asked to. When it is required, an operator without it may choose
          Skip for now for the first days after they are first asked, then must set it up.
        </p>
        <div className="cr-twofactor-form">
          <SelectField
            id="cr-2fa-required"
            label="Operators"
            value={required}
            onChange={setRequired}
            options={[
              { value: 'yes', label: 'Must use two-factor (recommended)' },
              { value: 'no', label: 'May sign in without it' },
            ]}
          />
          <TextField
            id="cr-2fa-days"
            label="Days they may skip"
            inputMode="numeric"
            value={days}
            onChange={(e) => setDays(e.target.value.replace(/[^0-9]/g, '').slice(0, 2))}
            disabled={required !== 'yes'}
            help="0 to 30, counted from the first time they are asked."
          />
          <Button variant="primary" type="button" onClick={save} disabled={!changed}>
            Save
          </Button>
        </div>
      </div>
    </section>
  );
}

export function AccessUsersScreen({ initialRows, policy }: { initialRows: PlatformUserRow[]; policy: TwoFactorPolicy }) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState(initialRows);
  const [pending, startTransition] = useTransition();

  useEffect(() => setRows(initialRows), [initialRows]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      startTransition(async () => {
        try {
          const next = await listPlatformUsers(query || undefined);
          setRows(next);
        } catch {
          router.replace('/login');
        }
      });
    }, 280);
    return () => window.clearTimeout(handle);
  }, [query, router]);

  async function resetTwoFactor(u: PlatformUserRow) {
    const reason = await askText({
      title: `Reset two-factor sign-in for ${u.name || u.email}`,
      message: 'Their authenticator and recovery codes stop working and they sign in with the password only. Use this when they lost both.',
      label: 'Reason (kept in the platform history)',
      placeholder: 'Lost phone, identity checked by call',
      confirmLabel: 'Reset',
      tone: 'danger',
    });
    if (!reason?.trim()) return;
    await withFormPending(async () => {
      const r = await resetUserTwoFactor(u.email, reason);
      if (!r.ok) return pushStatusToast({ kind: 'error', message: r.error });
      pushStatusToast({ kind: 'success', message: 'Two-factor sign-in reset.' });
      setRows((prev) => prev.map((x) => (x.id === u.id ? { ...x, twoFactor: false } : x)));
    });
  }

  return (
    <div className="workspace ux-page">
      <header className="ux-head">
        <div className="ux-head-text">
          <div>
            <h1 className="page-title">Access</h1>
            <p>Everyone who can sign in to this BookOne server, their role, and the company they open first.</p>
          </div>
        </div>
      </header>

      <TwoFactorPolicyCard policy={policy} />

      <div className="cr-filters is-single">
        <SearchField
          id="access-search"
          label="Search people"
          value={query}
          onChange={setQuery}
          placeholder="Search by name, email or company"
        />
        {pending ? <span className="cr-when">Searching…</span> : null}
      </div>

      <section className="ux-card" aria-label="People">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Email</th>
                <th>Role</th>
                <th>Home company</th>
                <th>Type</th>
                <th>Two-factor</th>
                <th>Joined</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ color: 'var(--ink-muted)' }}>
                    No one matches that search.
                  </td>
                </tr>
              ) : (
                rows.map((u) => (
                  <tr key={u.id}>
                    <td style={{ fontWeight: 650 }}>{u.name}</td>
                    <td>{u.email}</td>
                    <td>
                      {u.role === 'super_admin' ? (
                        <Badge tone="info">Platform admin</Badge>
                      ) : (
                        <span>{u.role ? u.role.charAt(0).toUpperCase() + u.role.slice(1).replace(/_/g, ' ') : '—'}</span>
                      )}
                    </td>
                    <td>
                      {u.tenantName}
                      {u.tenantStatus === 'archived' ? <span className="coa-tag">Archived</span> : null}
                    </td>
                    <td>{entityKindLabel(u.entityKind, u.capabilityTier)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {u.twoFactor ? (
                        <span className="cr-twofactor">
                          <Badge tone="success">On</Badge>
                          <Button variant="ghost" type="button" onClick={() => resetTwoFactor(u)}>
                            Reset
                          </Button>
                        </span>
                      ) : u.role === 'super_admin' && policy.operatorsRequired ? (
                        <Badge tone="warning">Not set up</Badge>
                      ) : (
                        <span style={{ color: 'var(--ink-muted)' }}>Off</span>
                      )}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{new Date(u.createdAt).toLocaleDateString('en-CA')}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
