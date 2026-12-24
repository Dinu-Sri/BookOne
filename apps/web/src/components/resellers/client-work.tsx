'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  addClientCompanyAction,
  addClientWebsiteAction,
  askForPersonAction,
  createClientCompanyAction,
  endAddOnAction,
  setPackageAction,
  withdrawPersonAction,
} from '@/app/actions/reseller-work';
import { dayTime, useSupportWrite } from '@/components/support/use-write';
import { askConfirm } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { FormBackLink } from '@/components/ui/form-shell';
import { PagedTable } from '@/components/ui/paged-table';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';
import { formatPriceText, longDate, productLabel } from '@/lib/billing-words';
import { moduleName, moduleSummary, PACKAGE_MODULES } from '@/lib/reseller-words';
import type { ClientCompanyRow, ClientPerson, ClientWorkData } from '@/lib/reseller-work';

type Price = { code: string; amount: string };
const PERSON: Record<ClientPerson['status'], { label: string; tone: 'success' | 'warning' | 'neutral' | 'info' }> = {
  requested: { label: 'Waiting for the company', tone: 'warning' },
  invited: { label: 'Invited', tone: 'info' },
  active: { label: 'Active', tone: 'success' },
  disabled: { label: 'Switched off', tone: 'neutral' },
};

function ModuleChecks({ id, value, onChange, disabled }: { id: string; value: string[]; onChange: (next: string[]) => void; disabled?: boolean }) {
  return (
    <fieldset className="reseller-modules" disabled={disabled}>
      <legend className="sr-only">Modules in the package</legend>
      {PACKAGE_MODULES.map((m) => (
        <label key={m} htmlFor={`${id}-${m}`}>
          <input id={`${id}-${m}`} type="checkbox" checked={value.includes(m)} onChange={(e) => onChange(e.target.checked ? [...value, m] : value.filter((x) => x !== m))} />
          <span>
            <strong>{moduleName(m)}</strong>
            <span>{moduleSummary(m)}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** Partner Hub → Clients → New client: a company for a client that does not use BookOne yet (design 11.10). */
export function NewClientForm({ price }: { price: string | null }) {
  const router = useRouter();
  const { write, busy } = useSupportWrite();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const [modules, setModules] = useState<string[]>(['sales', 'purchase', 'inventory', 'pos', 'ecommerce']);
  return (
    <form
      className="ux-card support-form"
      aria-label="New client"
      onSubmit={(e) => {
        e.preventDefault();
        void write(createClientCompanyAction, { name, email, note, modules: modules.join(',') }, () => router.push('/hub/clients'));
      }}
    >
      <div className="ux-card-head">
        <h2>New client</h2>
        <span>The owner gets an email, and joins with one click</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 16 }}>
        <FormBackLink href="/hub/clients" parent="Clients" />
        <div className="hub-grid">
          <TextField id="new-client-name" label="Company name" value={name} onChange={(e) => setName(e.target.value)} maxLength={160} />
          <TextField id="new-client-email" label="Owner's email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={320} help="The client's own email, not one of yours." />
          <TextField className="hub-span" id="new-client-note" label="Message to the owner (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="For example: your price a month" />
        </div>
        <div className="stack" style={{ gap: 8 }}>
          <strong>Package</strong>
          <p className="muted-line">Accounting, tax and company settings are always in. You can change this at any time.</p>
          <ModuleChecks id="new-client-module" value={modules} onChange={setModules} />
        </div>
        <p className="muted-line">
          The free trial starts when the owner joins. After it you pay BookOne {price ? `${price} a month before VAT` : 'its wholesale price'} for this client, and the client pays you. You never see inside its books.
        </p>
        <div className="support-actions">
          <Button variant="primary" type="submit" disabled={busy || !name.trim() || !email.trim() || modules.length === 0}>
            Create and invite
          </Button>
        </div>
      </div>
    </form>
  );
}

function PackageCard({ company, canDecide }: { company: ClientCompanyRow; canDecide: boolean }) {
  const { write, busy } = useSupportWrite();
  const now = PACKAGE_MODULES.filter((m) => company.modules[m]) as string[];
  const [value, setValue] = useState<string[]>(now);
  const changed = PACKAGE_MODULES.some((m) => value.includes(m) !== now.includes(m));
  async function save() {
    const out = now.filter((m) => !value.includes(m));
    if (out.length) {
      const ok = await askConfirm({
        title: `Take ${out.map(moduleName).join(', ')} out of the package?`,
        message: `People of ${company.name} can no longer work there. Nothing is deleted: what they entered is back when you add it again.`,
        confirmLabel: 'Save package',
      });
      if (!ok) return;
    }
    await write(setPackageAction, { tenantId: company.tenantId, modules: value.join(',') });
  }
  return (
    <section className="ux-card" aria-label={`Package of ${company.name}`}>
      <div className="ux-card-head">
        <h2>{company.name}</h2>
        <span>{company.main ? 'Licence company' : 'Extra company'}</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 14 }}>
        {company.canSet ? (
          <>
            <ModuleChecks id={`package-${company.tenantId}`} value={value} onChange={setValue} disabled={!canDecide} />
            {canDecide ? (
              <div className="support-actions">
                <span className="muted-line">Accounting and tax are always in. The company is told of each change.</span>
                <Button variant="primary" type="button" disabled={busy || !changed} onClick={() => void save()}>
                  Save package
                </Button>
              </div>
            ) : null}
          </>
        ) : (
          <p className="muted-line">This is not a company yet; its screens follow its own type. Packages start once it becomes a company.</p>
        )}
      </div>
    </section>
  );
}

function AddOns({ data, prices, canDecide }: { data: ClientWorkData; prices: Price[]; canDecide: boolean }) {
  const { write, busy } = useSupportWrite();
  const [name, setName] = useState('');
  const [site, setSite] = useState(data.tenantId);
  const price = (code: string) => {
    const p = prices.find((x) => x.code === code);
    return p ? `${formatPriceText(p.amount)} a month before VAT` : 'the wholesale price';
  };
  const chosen = data.companies.find((c) => c.tenantId === site) ?? data.companies[0]!;
  async function add(what: 'company' | 'website') {
    const ok = await askConfirm({
      title: what === 'company' ? `Add ${name.trim()}?` : `Add a website for ${chosen.name}?`,
      message: `BookOne adds ${price(what === 'company' ? 'extra_company' : 'extra_website')} to your next wholesale invoice. ${what === 'company' ? `The owner of ${data.name} owns the new company.` : 'The company makes the website itself, in E-commerce.'}`,
      confirmLabel: 'Add',
    });
    if (!ok) return;
    if (what === 'company') await write(addClientCompanyAction, { tenantId: data.tenantId, name }, () => setName(''));
    else await write(addClientWebsiteAction, { tenantId: chosen.tenantId });
  }
  async function remove(id: string, label: string) {
    const ok = await askConfirm({ title: `Remove ${label}?`, message: 'It leaves your bill from the next month. A company must be closed, and a website not in use, first.', confirmLabel: 'Remove', tone: 'danger' });
    if (ok) await write(endAddOnAction, { itemId: id });
  }
  return (
    <section className="ux-card" aria-label="Add-ons">
      <div className="ux-card-head">
        <h2>Add-ons</h2>
        <span>On your BookOne bill; you set the client&apos;s price</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 16 }}>
        {data.addOns.length ? (
          <PagedTable
            head={
              <tr>
                <th>Add-on</th>
                <th>For</th>
                <th>Since</th>
                <th aria-label="Actions" />
              </tr>
            }
            rows={data.addOns.map((a) => (
              <tr key={a.id}>
                <td>{productLabel(a.product)}</td>
                <td className="asset-wrap">{a.company}</td>
                <td className="billing-nowrap">{longDate(a.since)}</td>
                <td className="hub-row-actions">
                  {canDecide ? (
                    <Button variant="ghost" type="button" disabled={busy} onClick={() => void remove(a.id, `${productLabel(a.product).toLowerCase()} (${a.company})`)}>
                      Remove
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          />
        ) : (
          <p className="muted-line">None. The licence covers one company with one website.</p>
        )}
        {canDecide ? (
          <div className="hub-grid">
            <form
              className="reseller-add"
              aria-label="Add a company"
              onSubmit={(e) => {
                e.preventDefault();
                void add('company');
              }}
            >
              <TextField id="extra-company-name" label="Another company of this client" value={name} onChange={(e) => setName(e.target.value)} maxLength={160} placeholder="Its name" help={`You pay ${price('extra_company')}.`} />
              <Button variant="secondary" type="submit" disabled={busy || name.trim().length < 2}>
                Add company
              </Button>
            </form>
            <form
              className="reseller-add"
              aria-label="Add a website"
              onSubmit={(e) => {
                e.preventDefault();
                void add('website');
              }}
            >
              <SelectField
                id="extra-website-company"
                label="Another website for"
                value={site}
                onChange={setSite}
                options={data.companies.map((c) => ({ value: c.tenantId, label: c.name }))}
                help={`${chosen.websites.open} of ${chosen.websites.slots} in use. You pay ${price('extra_website')}.`}
              />
              <Button variant="secondary" type="submit" disabled={busy}>
                Add website
              </Button>
            </form>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function People({ data, canDecide }: { data: ClientWorkData; canDecide: boolean }) {
  const { write, busy } = useSupportWrite();
  const [tenantId, setTenantId] = useState(data.tenantId);
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState('');
  const many = data.companies.length > 1;
  return (
    <section className="ux-card" aria-label="People">
      <div className="ux-card-head">
        <h2>People</h2>
        <span>The company approves each person you ask for, and changes or removes people itself</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 16 }}>
        <PagedTable
          head={
            <tr>
              <th>Person</th>
              {many ? <th>Company</th> : null}
              <th>Job</th>
              <th>Status</th>
              <th aria-label="Actions" />
            </tr>
          }
          rows={data.people.map((p) => (
            <tr key={p.key}>
              <td className="asset-wrap">
                {p.name || p.email}
                {p.name ? <div className="muted-line">{p.email}</div> : null}
              </td>
              {many ? <td className="asset-wrap">{p.company}</td> : null}
              <td>{p.job}</td>
              <td>
                <Badge tone={PERSON[p.status].tone}>{PERSON[p.status].label}</Badge>
              </td>
              <td className="hub-row-actions">
                {canDecide && p.status === 'requested' && p.inviteId ? (
                  <Button variant="ghost" type="button" disabled={busy} onClick={() => void write(withdrawPersonAction, { inviteId: p.inviteId! })}>
                    Withdraw
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
        />
        {canDecide ? (
          <form
            className="stack"
            style={{ gap: 12 }}
            aria-label="Ask to add a person"
            onSubmit={(e) => {
              e.preventDefault();
              void write(askForPersonAction, { tenantId, email, roleId }, () => setEmail(''));
            }}
          >
            <div className="hub-grid">
              {many ? (
                <SelectField
                  id="person-company"
                  label="Company"
                  value={tenantId}
                  onChange={(v) => {
                    setTenantId(v);
                    setRoleId('');
                  }}
                  options={data.companies.map((c) => ({ value: c.tenantId, label: c.name }))}
                />
              ) : null}
              <TextField id="person-email" label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={320} />
              <SelectField id="person-job" label="Job" value={roleId} onChange={setRoleId} options={[{ value: '', label: 'Choose a job' }, ...(data.jobs[tenantId] ?? []).map((j) => ({ value: j.id, label: j.name }))]} />
            </div>
            <div className="support-actions">
              <span className="muted-line">Owners and admins the company adds itself.</span>
              <Button variant="secondary" type="submit" disabled={busy || !email.trim() || !roleId}>
                Ask the company
              </Button>
            </div>
          </form>
        ) : null}
      </div>
    </section>
  );
}

/** Partner Hub → Clients → Manage: what a reseller does for a client from outside its books (design 11.10). */
export function ClientWork({ data, prices, canDecide }: { data: ClientWorkData; prices: Price[]; canDecide: boolean }) {
  const waiting = data.people.filter((p) => p.status === 'requested').length;
  return (
    <ScreenTabs
      backHref="/hub/clients"
      backLabel="Clients"
      label={data.name}
      head={
        <div className="screen-head hub-screen-head">
          <strong>{data.name}</strong>
          <span className="muted-line">{data.endsOn ? `You bill it until ${longDate(data.endsOn)}` : 'You manage its BookOne package. Its books stay closed to you.'}</span>
        </div>
      }
      tabs={[
        { id: 'package', label: 'Package' },
        { id: 'add-ons', label: 'Add-ons', count: data.addOns.length || undefined },
        { id: 'people', label: 'People', count: waiting || undefined, tone: waiting ? 'warning' : undefined },
        { id: 'changes', label: 'Changes' },
      ]}
      panels={{
        package: (
          <div className="stack" style={{ gap: 16 }}>
            {data.companies.map((c) => (
              <PackageCard key={`${c.tenantId}:${PACKAGE_MODULES.map((m) => Number(c.modules[m])).join('')}`} company={c} canDecide={canDecide} />
            ))}
          </div>
        ),
        'add-ons': <AddOns data={data} prices={prices} canDecide={canDecide} />,
        people: <People data={data} canDecide={canDecide} />,
        changes: (
          <section className="ux-card" aria-label="Changes">
            <div className="ux-card-body">
              {data.events.length ? (
                <PagedTable
                  head={
                    <tr>
                      <th>When</th>
                      <th>Company</th>
                      <th>What</th>
                      <th>Who</th>
                    </tr>
                  }
                  rows={data.events.map((e) => (
                    <tr key={e.id}>
                      <td className="billing-nowrap">{dayTime(e.at)}</td>
                      <td className="asset-wrap">{e.company}</td>
                      <td className="asset-wrap">{e.what}</td>
                      <td className="asset-wrap">{e.by}</td>
                    </tr>
                  ))}
                />
              ) : (
                <p className="muted-line">Nothing yet. What you change here is listed, and the company is told.</p>
              )}
            </div>
          </section>
        ),
      }}
    />
  );
}
