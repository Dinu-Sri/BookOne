'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState, useTransition, type FormEvent } from 'react';
import {
  adminSetTenantEntityTierFromForm,
  applyPlanModulesFromForm,
  createPlatformCompanyFromForm,
  setPlatformCompanyStatusFromForm,
  updatePlatformCompanyFromForm,
  type PlatformCompanyDetail,
} from '@/app/actions/platform';
import { entityKindLabel } from '@/lib/entity-labels';
import { pushStatusToast } from '@/components/layout/status-toast';
import { MODULE_CATALOG, MODULE_KEYS, modulesForPlan, type ModuleKey } from '@/lib/platform-modules';
import { StatusBadge } from '@/components/module/list-page';
import { Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { SelectField } from '@/components/ui/select-field';
import { TextAreaField } from '@/components/ui/text-field';
import { OPERATOR_ACCESS_REASONS, accessReasonLabel, companyStatusLabel } from '@/lib/access-state';
import { reasonsFor, subscriptionReasonLabel } from '@/lib/billing-words';
import type { SubscriptionDetail } from '@/lib/platform-billing';
import { SubscriptionPanel } from '@/components/control-room/subscription-panel';
import type { PlatformInvoiceRow } from '@/lib/platform-invoices';

const CREATE_TABS = [
  { id: 'profile', label: 'Profile' },
  { id: 'modules', label: 'Plan & modules' },
  { id: 'owner', label: 'Owner' },
] as const;

const EDIT_TABS = [
  { id: 'profile', label: 'Profile' },
  { id: 'entity', label: 'Entity tier' },
  { id: 'modules', label: 'Plan & modules' },
  { id: 'users', label: 'Users' },
  { id: 'status', label: 'Status' },
  { id: 'subscription', label: 'Subscription' },
] as const;

type CreateTab = (typeof CREATE_TABS)[number]['id'];
type EditTab = (typeof EDIT_TABS)[number]['id'];

function ModuleChecks({
  modules,
  onChange,
}: {
  modules: Record<ModuleKey, boolean>;
  onChange: (key: ModuleKey, value: boolean) => void;
}) {
  return (
    <div className="party-tab-grid">
      {MODULE_CATALOG.map((m) => {
        if (m.alwaysOn) {
          return (
            <div className="field" key={m.key}>
              <label>{m.name}</label>
              <div className="input" style={{ display: 'flex', alignItems: 'center', color: 'var(--ink-muted)' }}>
                Always on
              </div>
              <small style={{ color: 'var(--ink-soft)' }}>{m.summary}</small>
            </div>
          );
        }
        const key = m.key as ModuleKey;
        return (
          <div className="field" key={m.key}>
            <label htmlFor={`module_${key}`}>{m.name}</label>
            <label
              className="input"
              style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}
            >
              <input
                id={`module_${key}`}
                name={`module_${key}`}
                type="checkbox"
                checked={modules[key]}
                onChange={(e) => onChange(key, e.target.checked)}
              />
              <span>{modules[key] ? 'Enabled' : 'Disabled'}</span>
            </label>
            <small style={{ color: 'var(--ink-soft)' }}>{m.summary}</small>
          </div>
        );
      })}
    </div>
  );
}

export function CompanyCreateForm() {
  const [tab, setTab] = useState<CreateTab>('profile');
  const [subscription, setSubscription] = useState<'trial' | 'complimentary'>('trial');
  const [subscriptionReason, setSubscriptionReason] = useState('');
  const [plan, setPlan] = useState('starter');
  const [modules, setModules] = useState(() => modulesForPlan('starter'));
  const [pending, startTransition] = useTransition();

  function onPlanChange(next: string) {
    setPlan(next);
    setModules(modulesForPlan(next));
  }

  return (
    <div className="party-form-shell">
      <div className="party-form-top">
        <Link href="/control-room/companies" className="party-back-btn">
          <span className="party-back-arrow" aria-hidden>
            ←
          </span>
          <span>
            <strong>Back to list</strong>
            <small>Companies</small>
          </span>
        </Link>
        <div className="party-tabs" role="tablist">
          {CREATE_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              className={`party-tab ${tab === t.id ? 'active' : ''}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <form
        className="party-form-body"
        action={(fd) => {
          startTransition(() => {
            void withFormPending(async () => {
              try {
                fd.set('module_touch', '1');
                for (const key of MODULE_KEYS) {
                  if (modules[key]) fd.set(`module_${key}`, 'on');
                  else fd.delete(`module_${key}`);
                }
                await createPlatformCompanyFromForm(fd);
              } catch (e) {
                // redirect() throws; let Next.js handle navigation
                if (
                  e &&
                  typeof e === 'object' &&
                  'digest' in e &&
                  String((e as { digest?: string }).digest).startsWith('NEXT_REDIRECT')
                ) {
                  throw e;
                }
                pushStatusToast({
                  kind: 'error',
                  message: e instanceof Error ? e.message : 'Could not create company',
                });
              }
            });
          });
        }}
      >
        <div className="party-tab-panel" hidden={tab !== 'profile'}>
          <div className="party-tab-grid">
            <div className="field field-full">
              <label htmlFor="name">Company name</label>
              <input className="input" id="name" name="name" required autoComplete="organization" />
            </div>
            <div className="field">
              <label htmlFor="slug">Slug (optional)</label>
              <input className="input" id="slug" name="slug" placeholder="auto from name" />
            </div>
            <div className="field">
              <label htmlFor="environment">Environment</label>
              <select className="input" id="environment" name="environment" defaultValue="production">
                <option value="production">Production</option>
                <option value="staging">Staging</option>
              </select>
            </div>
          </div>
        </div>

        <div className="party-tab-panel" hidden={tab !== 'modules'}>
          <div className="party-tab-grid" style={{ marginBottom: 12 }}>
            <div className="field">
              <label htmlFor="plan">Plan</label>
              <select
                className="input"
                id="plan"
                name="plan"
                value={plan}
                onChange={(e) => onPlanChange(e.target.value)}
              >
                <option value="starter">Starter</option>
                <option value="growth">Growth</option>
                <option value="pro">Pro</option>
              </select>
            </div>
          </div>
          <input type="hidden" name="module_touch" value="1" />
          <ModuleChecks
            modules={modules}
            onChange={(key, value) => setModules((m) => ({ ...m, [key]: value }))}
          />
        </div>

        <div className="party-tab-panel" hidden={tab !== 'owner'}>
          <div className="party-tab-grid">
            <div className="field">
              <label htmlFor="ownerName">Owner name</label>
              <input className="input" id="ownerName" name="ownerName" autoComplete="name" />
            </div>
            <div className="field">
              <label htmlFor="ownerEmail">Owner email</label>
              <input
                className="input"
                id="ownerEmail"
                name="ownerEmail"
                type="email"
                required
                autoComplete="email"
              />
            </div>
            <div className="field field-full">
              <label>Sign-in</label>
              <div className="input" style={{ color: 'var(--ink-muted)', minHeight: 40 }}>
                Owner signs in at /login with this email (Better Auth).
              </div>
            </div>
            <SelectField
              id="company-subscription"
              name="subscription"
              label="Subscription"
              value={subscription}
              onChange={(v) => setSubscription(v === 'complimentary' ? 'complimentary' : 'trial')}
              options={[
                { value: 'trial', label: 'Free trial' },
                { value: 'complimentary', label: 'Complimentary (no charge)' },
              ]}
              help={
                subscription === 'trial'
                  ? 'The licence for the trial days set in Control Room → Billing; then read-only until it subscribes.'
                  : 'Every module, no invoices and no end date, until BookOne changes it. For partner learning companies and BookOne\'s own.'
              }
            />
            {subscription === 'complimentary' ? (
              <SelectField
                id="company-subscription-reason"
                name="subscriptionReason"
                label="Why complimentary"
                value={subscriptionReason}
                onChange={setSubscriptionReason}
                required
                placeholder="Choose a reason…"
                options={reasonsFor('complimentary').map((r) => ({ value: r, label: subscriptionReasonLabel(r) }))}
              />
            ) : null}
          </div>
        </div>

        <div className="party-form-footer">
          <Button variant="secondary" type="button" onClick={() => setTab('profile')}>
            Profile
          </Button>
          <div className="cluster" style={{ marginLeft: 'auto', gap: 8 }}>
            {tab !== 'owner' ? (
              <Button
                variant="primary"
                type="button"
                onClick={() => setTab(tab === 'profile' ? 'modules' : 'owner')}
              >
                Next
              </Button>
            ) : (
              <Button variant="primary" type="submit" disabled={pending}>
                {pending ? 'Creating…' : 'Create company'}
              </Button>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}

export function CompanyEditForm({
  company,
  subscription = null,
  invoices = [],
}: {
  company: PlatformCompanyDetail;
  /** BookOne subscription that covers the company (P0b); null when it has none. */
  subscription?: SubscriptionDetail | null;
  /** BookOne invoices addressed to this company (P0c). */
  invoices?: PlatformInvoiceRow[];
}) {
  const [tab, setTab] = useState<EditTab>('profile');
  // `#subscription` (or another tab id) in the address opens that tab, as on other record screens.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (EDIT_TABS.some((t) => t.id === id)) setTab(id as EditTab);
  }, []);
  const [plan, setPlan] = useState(company.plan);
  const [modules, setModules] = useState(company.modules);
  const [entityKind, setEntityKind] = useState(company.entityKind || 'company');
  const [capabilityTier, setCapabilityTier] = useState(
    company.capabilityTier === 'full' ? 'full' : 'lite',
  );
  const [pending, startTransition] = useTransition();
  /** The status the operator is about to set (the access gate, PARTNER_PROGRAMME_DESIGN.md 6.10). */
  const [confirm, setConfirm] = useState<null | 'active' | 'read_only' | 'suspended'>(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');

  // Re-bind when opening a different company. Do not sync on every RSC refresh —
  // React 19 form actions reset to the first-render defaults and would uncheck
  // modules that were just saved.
  useEffect(() => {
    setPlan(company.plan);
    setModules(company.modules);
    setEntityKind(company.entityKind || 'company');
    setCapabilityTier(company.capabilityTier === 'full' ? 'full' : 'lite');
  }, [company.id]);

  const statusLabel = useMemo(() => companyStatusLabel(company.status), [company.status]);

  function openStatus(next: 'active' | 'read_only' | 'suspended') {
    setReason(next === 'active' ? '' : company.accessReason && company.status !== 'active' ? company.accessReason : '');
    setNote('');
    setConfirm(next);
  }

  function onPlanChange(next: string) {
    setPlan(next);
    setModules(modulesForPlan(next));
  }

  function runStatus() {
    if (!confirm) return;
    if (confirm !== 'active' && !reason) {
      pushStatusToast({ kind: 'error', message: 'Choose why.' });
      return;
    }
    const fd = new FormData();
    fd.set('id', company.id);
    fd.set('status', confirm);
    fd.set('reason', reason);
    fd.set('note', note);
    startTransition(async () => {
      try {
        await setPlatformCompanyStatusFromForm(fd);
        pushStatusToast({
          kind: 'success',
          message:
            confirm === 'suspended' ? 'Company suspended' : confirm === 'read_only' ? 'Company is read-only' : 'Company is active',
        });
        setConfirm(null);
      } catch (e) {
        pushStatusToast({
          kind: 'error',
          message: e instanceof Error ? e.message : 'Status update failed',
        });
      }
    });
  }

  return (
    <div className="party-form-shell">
      <div className="party-form-top">
        <Link href="/control-room/companies" className="party-back-btn">
          <span className="party-back-arrow" aria-hidden>
            ←
          </span>
          <span>
            <strong>Back to list</strong>
            <small>{company.slug}</small>
          </span>
        </Link>
        <div className="party-tabs" role="tablist">
          {EDIT_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              className={`party-tab ${tab === t.id ? 'active' : ''}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="cluster" style={{ marginLeft: 8, gap: 8 }}>
          <StatusBadge status={company.status === 'active' ? 'active' : 'inactive'} />
          <span style={{ fontSize: 12, color: 'var(--ink-muted)', textTransform: 'capitalize' }}>
            {company.environment}
          </span>
        </div>
      </div>

      {/* Outside the form: its dialogs have their own fields, and Enter in them must not save the company. */}
      {tab === 'subscription' ? (
        <div className="party-form-body">
          <div className="party-tab-panel">
            <SubscriptionPanel tenantId={company.id} tenantName={company.name} subscription={subscription} invoices={invoices} />
          </div>
        </div>
      ) : null}

      <form
        className="party-form-body"
        style={tab === 'subscription' ? { display: 'none' } : undefined}
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          startTransition(() => {
            void withFormPending(async () => {
              try {
                fd.set('id', company.id);
                fd.set('module_touch', '1');
                for (const key of MODULE_KEYS) {
                  if (modules[key]) fd.set(`module_${key}`, 'on');
                  else fd.delete(`module_${key}`);
                }
                await updatePlatformCompanyFromForm(fd);
                pushStatusToast({ kind: 'success', message: 'Company saved' });
              } catch (err) {
                pushStatusToast({
                  kind: 'error',
                  message: err instanceof Error ? err.message : 'Save failed',
                });
              }
            });
          });
        }}
        onReset={(e) => e.preventDefault()}
      >
        <input type="hidden" name="id" value={company.id} />
        <input type="hidden" name="module_touch" value="1" />

        <div className="party-tab-panel" hidden={tab !== 'entity'}>
          <div className="party-tab-grid">
            <div className="field field-full">
              <label>Current</label>
              <div className="input" style={{ color: 'var(--ink-muted)' }}>
                {entityKindLabel(company.entityKind, company.capabilityTier)} · status{' '}
                {company.status}
              </div>
              <small style={{ color: 'var(--ink-soft)' }}>
                Downgrade sole full → lite keeps Inventory/POS visible as <strong>read-only</strong>.
                Upgrade re-enables create/edit. Journals are never deleted.
              </small>
            </div>
            <div className="field">
              <label htmlFor="entityKindAdmin">Entity type</label>
              <select
                className="input"
                id="entityKindAdmin"
                value={entityKind}
                onChange={(e) => setEntityKind(e.target.value)}
              >
                <option value="personal">Personal</option>
                <option value="sole_prop">Sole prop</option>
                <option value="company">Company (Pvt Ltd)</option>
                <option value="pending">Pending onboarding</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="capabilityTierAdmin">Sole capability</label>
              <select
                className="input"
                id="capabilityTierAdmin"
                value={capabilityTier}
                disabled={entityKind !== 'sole_prop'}
                onChange={(e) => setCapabilityTier(e.target.value)}
              >
                <option value="lite">Lite (cashbook + view-only advanced if was full)</option>
                <option value="full">Full (write ERP modules)</option>
              </select>
            </div>
            <div className="field field-full" style={{ display: 'flex', alignItems: 'flex-end' }}>
              <Button
                variant="primary"
                type="button"
                disabled={pending}
                onClick={() => {
                  const fd = new FormData();
                  fd.set('id', company.id);
                  fd.set('entityKind', entityKind);
                  fd.set('capabilityTier', capabilityTier);
                  startTransition(() => {
                    void withFormPending(async () => {
                      try {
                        await adminSetTenantEntityTierFromForm(fd);
                        pushStatusToast({
                          kind: 'success',
                          message: `Entity tier updated → ${entityKindLabel(entityKind, capabilityTier)}`,
                        });
                      } catch (e) {
                        pushStatusToast({
                          kind: 'error',
                          message: e instanceof Error ? e.message : 'Entity update failed',
                        });
                      }
                    });
                  });
                }}
              >
                {pending ? 'Applying…' : 'Apply entity tier'}
              </Button>
            </div>
          </div>
        </div>

        <div className="party-tab-panel" hidden={tab !== 'profile'}>
          <div className="party-tab-grid">
            <div className="field field-full">
              <label htmlFor="name">Company name</label>
              <input className="input" id="name" name="name" required defaultValue={company.name} />
            </div>
            <div className="field">
              <label>Slug</label>
              <div className="input" style={{ color: 'var(--ink-muted)' }}>
                {company.slug}
              </div>
            </div>
            <div className="field">
              <label htmlFor="environment">Environment</label>
              <select
                className="input"
                id="environment"
                name="environment"
                defaultValue={company.environment}
              >
                <option value="production">Production</option>
                <option value="staging">Staging</option>
              </select>
            </div>
            <div className="field">
              <label>Currency / TZ</label>
              <div className="input" style={{ color: 'var(--ink-muted)' }}>
                {company.profile?.baseCurrency ?? 'LKR'} · {company.profile?.timezone ?? 'Asia/Colombo'}
              </div>
            </div>
          </div>
        </div>

        <div className="party-tab-panel" hidden={tab !== 'modules'}>
          <div className="party-tab-grid" style={{ marginBottom: 12 }}>
            <div className="field">
              <label htmlFor="plan">Plan</label>
              <select
                className="input"
                id="plan"
                name="plan"
                value={plan}
                onChange={(e) => onPlanChange(e.target.value)}
              >
                <option value="starter">Starter</option>
                <option value="growth">Growth</option>
                <option value="pro">Pro</option>
              </select>
            </div>
            <div className="field" style={{ display: 'flex', alignItems: 'flex-end' }}>
              <Button
                variant="secondary"
                type="button"
                onClick={() => {
                  const fd = new FormData();
                  fd.set('id', company.id);
                  startTransition(() => {
                    void withFormPending(async () => {
                      try {
                        await applyPlanModulesFromForm(fd);
                        setModules(modulesForPlan(plan));
                        pushStatusToast({ kind: 'success', message: 'Modules reset to plan defaults' });
                      } catch (e) {
                        pushStatusToast({
                          kind: 'error',
                          message: e instanceof Error ? e.message : 'Reset failed',
                        });
                      }
                    });
                  });
                }}
              >
                Reset to plan defaults
              </Button>
            </div>
          </div>
          <ModuleChecks
            modules={modules}
            onChange={(key, value) => setModules((m) => ({ ...m, [key]: value }))}
          />
        </div>

        <div className="party-tab-panel" hidden={tab !== 'users'}>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {company.members.length === 0 ? (
                  <tr>
                    <td colSpan={4} style={{ color: 'var(--ink-muted)' }}>
                      No members yet
                    </td>
                  </tr>
                ) : (
                  company.members.map((m) => (
                    <tr key={m.membershipId}>
                      <td style={{ fontWeight: 650 }}>{m.name}</td>
                      <td>{m.email}</td>
                      <td style={{ textTransform: 'capitalize' }}>{m.role}</td>
                      <td>
                        <StatusBadge status={m.status === 'active' ? 'active' : 'inactive'} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="party-tab-panel" hidden={tab !== 'status'}>
          <div className="party-tab-grid">
            <div className="field">
              <label>Current status</label>
              <div className="cluster" style={{ gap: 10 }}>
                <StatusBadge status={company.status === 'active' ? 'active' : 'inactive'} />
                <span>{statusLabel}</span>
              </div>
              {company.status === 'read_only' || company.status === 'suspended' ? (
                <small style={{ color: 'var(--ink-soft)', display: 'block', marginTop: 6 }}>
                  {accessReasonLabel(company.accessReason)}
                  {company.accessNote ? ` · ${company.accessNote}` : ''}
                </small>
              ) : null}
            </div>
            <div className="field field-full">
              <label>Change status</label>
              {company.status === 'archived' ? (
                <small style={{ color: 'var(--ink-soft)' }}>An archived company keeps its status.</small>
              ) : (
                <div className="cluster" style={{ gap: 10, flexWrap: 'wrap' }}>
                  {company.status !== 'active' ? (
                    <Button variant="primary" type="button" onClick={() => openStatus('active')}>
                      Make active
                    </Button>
                  ) : null}
                  {company.status !== 'read_only' ? (
                    <Button variant="secondary" type="button" onClick={() => openStatus('read_only')}>
                      Make read-only
                    </Button>
                  ) : null}
                  {company.status !== 'suspended' ? (
                    <Button variant="secondary" type="button" onClick={() => openStatus('suspended')}>
                      Suspend
                    </Button>
                  ) : null}
                </div>
              )}
              <small style={{ color: 'var(--ink-soft)', display: 'block', marginTop: 8 }}>
                Read-only: people can sign in, see, print and export, but change nothing; the shop shows "Back soon" and
                the Commerce API and AgentBridge are refused. Suspended: nobody can open the books. Nothing is deleted.
              </small>
            </div>
            <div className="field field-full">
              <label>History</label>
              {company.accessHistory.length === 0 ? (
                <small style={{ color: 'var(--ink-soft)' }}>No changes of status yet.</small>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>When</th>
                        <th>Change</th>
                        <th>Why</th>
                      </tr>
                    </thead>
                    <tbody>
                      {company.accessHistory.map((e) => (
                        <tr key={`${e.at}-${e.to}`}>
                          <td className="num">{e.at.slice(0, 16).replace('T', ' ')}</td>
                          <td>
                            {e.from ? `${companyStatusLabel(e.from)} → ` : ''}
                            {companyStatusLabel(e.to)}
                          </td>
                          <td>
                            {accessReasonLabel(e.reason)}
                            {e.note ? ` · ${e.note}` : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>

        {tab !== 'users' && tab !== 'status' && tab !== 'subscription' ? (
          <div className="party-form-footer">
            <span style={{ color: 'var(--ink-muted)', fontSize: 13 }}>{company.name}</span>
            <Button variant="primary" type="submit" disabled={pending} style={{ marginLeft: 'auto' }}>
              {pending ? 'Saving…' : 'Save changes'}
            </Button>
          </div>
        ) : null}
      </form>

      <ConfirmDialog
        open={confirm !== null}
        title={confirm === 'suspended' ? 'Suspend company?' : confirm === 'read_only' ? 'Make company read-only?' : 'Make company active?'}
        message={
          confirm === 'suspended'
            ? `Nobody can open ${company.name}'s books until it is active again. Its shop closes and its API keys and AgentBridge connections are refused. Nothing is deleted.`
            : confirm === 'read_only'
              ? `People in ${company.name} can still sign in, see, print and export, but cannot change anything. Its shop shows "Back soon".`
              : `${company.name} can post, sell and use every channel again.`
        }
        confirmLabel={confirm === 'suspended' ? 'Suspend' : confirm === 'read_only' ? 'Make read-only' : 'Make active'}
        tone={confirm === 'suspended' ? 'danger' : confirm === 'read_only' ? 'warning' : 'primary'}
        busy={pending}
        onCancel={() => setConfirm(null)}
        onConfirm={runStatus}
      >
        {confirm && confirm !== 'active' ? (
          <div className="stack" style={{ gap: 12, marginTop: 12 }}>
            <SelectField
              id="company-access-reason"
              label="Why"
              value={reason}
              onChange={setReason}
              required
              options={OPERATOR_ACCESS_REASONS.map((r) => ({ value: r, label: accessReasonLabel(r) }))}
              placeholder="Choose a reason…"
            />
            <TextAreaField
              id="company-access-note"
              label="Note (shown to the company)"
              value={note}
              maxLength={500}
              rows={3}
              onChange={(e) => setNote(e.target.value)}
              help="Optional. Plain words the owner will read, such as which invoice is unpaid."
            />
          </div>
        ) : (
          <div className="stack" style={{ gap: 12, marginTop: 12 }}>
            <TextAreaField
              id="company-access-note"
              label="Note (optional)"
              value={note}
              maxLength={500}
              rows={2}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
