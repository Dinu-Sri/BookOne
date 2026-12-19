'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition, type ReactNode } from 'react';
import {
  changeWebsiteStatus,
  deleteWebsiteOwnPage,
  fillWebsiteStarterPages,
  moveWebsiteOwnPage,
  saveWebsiteContact,
  saveWebsiteDelivery,
  saveWebsiteDesign,
  uploadWebsiteImage,
  websitePreviewLink,
} from '@/app/actions/websites';
import { pushStatusToast } from '@/components/layout/status-toast';
import { SITE_STATUS } from '@/components/commerce/websites-list';
import { TemplatePreview } from '@/components/commerce/website-preview';
import { askConfirm } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { PagedTable } from '@/components/ui/paged-table';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { SelectField } from '@/components/ui/select-field';
import { TextAreaField, TextField } from '@/components/ui/text-field';

/**
 * The site editor (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md section 9): Design, Pages, Delivery and payment, Products, Domains and
 * Publish, one tab each. Forms are drawn from the template's settings schema, so a new template needs no work here.
 */

type Value = string | number | boolean;
export type EditorField =
  | { key: string; label: string; kind: 'color'; default: string; help?: string }
  | { key: string; label: string; kind: 'text' | 'textarea'; default: string; max: number; placeholder?: string; help?: string }
  | { key: string; label: string; kind: 'select'; default: string; options: { value: string; label: string }[]; help?: string }
  | { key: string; label: string; kind: 'toggle'; default: boolean; help?: string }
  | { key: string; label: string; kind: 'number'; default: number; min: number; max: number; help?: string }
  | { key: string; label: string; kind: 'phone'; default: string; help?: string }
  | { key: string; label: string; kind: 'image'; default: string; help?: string };
export type EditorTemplate = { id: string; name: string; summary: string; groups: { title: string; fields: EditorField[] }[] };

type Rule =
  | { id: string; kind: 'flat'; label: string; fee: string }
  | { id: string; kind: 'free_above'; label: string; fee: string; freeFrom: string }
  | { id: string; kind: 'by_district'; label: string; fees: Record<string, string>; otherFee: string | null }
  | { id: string; kind: 'pickup'; label: string; locationId: string };

export type EditorSite = {
  id: string;
  displayName: string;
  siteName: string;
  status: 'draft' | 'live' | 'paused' | 'closed';
  templateId: string;
  settings: Record<string, Value>;
  pages: Record<string, string>;
  delivery: { rules: Rule[]; cod: boolean; bankTransfer: boolean; postOn: 'confirm' | 'placement'; holdHours: number };
  publishedAt: string | null;
  brand: { name: string; bankDetails: string | null };
  connection: { id: string; locationId: string | null; locationName: string | null };
  brandLocations: { id: string; name: string }[];
  hosts: { id: string; host: string; kind: 'subdomain' | 'custom'; primary: boolean; status: string }[];
  products: number;
  ownPages: { id: string; title: string; slug: string; status: 'draft' | 'published'; placement: 'menu' | 'footer' | 'both' | 'none' }[];
};

export type EditorChecklist = { items: { key: string; label: string; done: boolean; fix: string; tab: string }[]; ready: boolean };

const PAGES: { key: string; label: string; required: boolean; help: string }[] = [
  { key: 'about', label: 'About us', required: false, help: 'Who you are and what you sell.' },
  { key: 'delivery', label: 'Delivery', required: true, help: 'Where you deliver, how long it takes and how fees work.' },
  { key: 'returns', label: 'Returns and refunds', required: true, help: 'How a customer returns an item and gets money back.' },
  { key: 'privacy', label: 'Privacy', required: true, help: 'What you do with customer details.' },
  { key: 'terms', label: 'Terms of sale', required: true, help: 'Prices, when an order is accepted, and what happens if stock runs out.' },
];

const KIND_LABELS: Record<Rule['kind'], string> = {
  flat: 'One fee everywhere',
  free_above: 'Free above an amount',
  by_district: 'Fee by district',
  pickup: 'Pick up at a shop',
};

const onOff = [
  { value: '1', label: 'On' },
  { value: '0', label: 'Off' },
];

function useSave() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [problems, setProblems] = useState<string[]>([]);
  function run(save: () => Promise<{ ok: boolean; error?: string; fields?: Record<string, string>; problems?: string[] }>, done: string) {
    setError(null);
    setFields({});
    setProblems([]);
    start(() => {
      void withFormPending(async () => {
        const r = await save();
        if (!r.ok) {
          setError(r.error ?? 'Could not save.');
          setFields(r.fields ?? {});
          setProblems(r.problems ?? []);
          return;
        }
        pushStatusToast({ kind: 'success', message: done });
        router.refresh();
      });
    });
  }
  return { pending, error, fields, problems, run };
}

function Problems({ error, problems }: { error: string | null; problems: string[] }) {
  if (!error) return null;
  return (
    <div className="form-error site-problems" role="alert">
      <p>{error}</p>
      {problems.length > 1 ? (
        <ul>
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** The sticky save bar. A refusal is repeated here, next to the button, so it is seen without scrolling back up. */
function SaveBar({ children, note, error }: { children: ReactNode; note?: string; error?: string | null }) {
  return (
    <div className="site-savebar">
      {error ? (
        <span className="site-savebar-note is-error" role="status">
          Not saved: {error}
        </span>
      ) : note ? (
        <span className="site-savebar-note">{note}</span>
      ) : null}
      {children}
    </div>
  );
}

function ColorField({ id, label, value, onChange, help, error, disabled }: { id: string; label: string; value: string; onChange: (v: string) => void; help?: string; error?: string; disabled?: boolean }) {
  return (
    <div className="site-color">
      <TextField id={id} label={label} value={value} onChange={(e) => onChange(e.target.value)} help={help} error={error} disabled={disabled} maxLength={7} spellCheck={false} autoComplete="off" />
      <input
        type="color"
        className="input site-color-swatch"
        aria-label={`${label}: pick`}
        value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
      />
    </div>
  );
}

/** A photo for the home page: uploaded to the website (design section 18), shown small, with Change and Remove. */
function ImageSetting({ id, label, value, set, help, error, disabled, siteId, mediaBase, square = false }: { id: string; label: string; value: string; set: (v: Value) => void; help?: string; error?: string; disabled: boolean; siteId: string; mediaBase: string; square?: boolean }) {
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setProblem(null);
    await withFormPending(async () => {
      const fd = new FormData();
      fd.set('siteId', siteId);
      fd.set('image', file);
      if (square) fd.set('shape', 'square');
      const r = await uploadWebsiteImage(fd);
      if (r.ok) set(r.id);
      else setProblem(r.error);
    });
    setUploading(false);
  };
  return (
    <div className="field site-image-field site-span-2">
      <span className="site-image-label" id={`${id}-label`}>
        {label}
      </span>
      <div className="site-image-row">
        {value ? <img className={`site-image-thumb${square ? ' is-square' : id.endsWith('logoImage') ? ' is-logo' : ''}`} src={`${mediaBase}/s_${value}/${value}.webp`} alt="" /> : <span className="site-image-thumb is-empty">{square || id.endsWith('logoImage') ? 'None' : 'No photo'}</span>}
        {disabled ? null : (
          <div className="site-image-actions">
            <label className={`button secondary${uploading ? ' is-busy' : ''}`} aria-busy={uploading || undefined}>
              {uploading ? 'Uploading…' : value ? 'Change' : 'Upload'}
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden aria-labelledby={`${id}-label`} disabled={uploading} onChange={(e) => void pick(e.target.files?.[0])} />
            </label>
            {value ? (
              <Button variant="ghost" type="button" onClick={() => set('')}>
                Remove
              </Button>
            ) : null}
          </div>
        )}
      </div>
      {problem || error ? (
        <p className="form-error inline" role="alert">
          {problem ?? error}
        </p>
      ) : help ? (
        <p className="field-help">{help}</p>
      ) : null}
    </div>
  );
}

function SettingInput({
  field,
  value,
  set,
  error,
  disabled,
  siteId,
  mediaBase,
}: {
  field: EditorField;
  value: Value;
  set: (v: Value) => void;
  error?: string;
  disabled: boolean;
  siteId: string;
  mediaBase: string;
}) {
  const id = `site-set-${field.key}`;
  switch (field.kind) {
    case 'image':
      return <ImageSetting id={id} label={field.label} value={String(value ?? '')} set={set} help={field.help} error={error} disabled={disabled} siteId={siteId} mediaBase={mediaBase} square={field.key === 'faviconImage'} />;
    case 'color':
      return <ColorField id={id} label={field.label} value={String(value ?? '')} onChange={set} help={field.help} error={error} disabled={disabled} />;
    case 'text':
      return <TextField id={id} label={field.label} value={String(value ?? '')} maxLength={field.max} placeholder={field.placeholder} onChange={(e) => set(e.target.value)} help={field.help} error={error} disabled={disabled} />;
    case 'textarea':
      return <TextAreaField id={id} label={field.label} value={String(value ?? '')} maxLength={field.max} rows={3} onChange={(e) => set(e.target.value)} help={field.help} error={error} disabled={disabled} className="site-span-2" />;
    case 'select':
      return <SelectField id={id} label={field.label} value={String(value ?? field.default)} onChange={set} options={field.options} help={field.help} error={error} disabled={disabled} />;
    case 'toggle':
      return (
        <SelectField
          id={id}
          label={field.label}
          value={value === false ? '0' : '1'}
          onChange={(v) => set(v === '1')}
          options={[
            { value: '1', label: 'Shown' },
            { value: '0', label: 'Hidden' },
          ]}
          help={field.help}
          disabled={disabled}
        />
      );
    case 'number':
      return <TextField id={id} label={field.label} inputMode="numeric" value={String(value ?? '')} onChange={(e) => set(e.target.value)} help={field.help ?? `${field.min} to ${field.max}`} error={error} disabled={disabled} />;
    case 'phone':
      return <TextField id={id} label={field.label} inputMode="tel" value={String(value ?? '')} placeholder="e.g. 077 123 4567" onChange={(e) => set(e.target.value)} help={field.help} error={error} disabled={disabled} />;
  }
}

function DesignPanel({ site, templates, canWrite, mediaBase }: { site: EditorSite; templates: EditorTemplate[]; canWrite: boolean; mediaBase: string }) {
  const s = useSave();
  const [templateId, setTemplateId] = useState(site.templateId);
  const [displayName, setDisplayName] = useState(site.displayName);
  const [settings, setSettings] = useState<Record<string, Value>>(site.settings);
  const [desktop, setDesktop] = useState(false);
  const template = templates.find((t) => t.id === templateId) ?? templates[0]!;
  const locked = !canWrite || site.status === 'closed';
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(() => saveWebsiteDesign(site.id, { templateId, displayName, settings }), 'Design saved.');
  };
  return (
    <form onSubmit={save} aria-label="Design" className="site-design">
      <div className="site-design-form">
        <Problems error={s.error} problems={s.problems} />
        <section className="ux-card">
          <div className="ux-card-head">
            <h2>Shop</h2>
            <span>The name customers see at the top of every page</span>
          </div>
          <div className="ux-card-body site-grid">
            <TextField id="site-display" label="Shop name" value={displayName} maxLength={120} onChange={(e) => setDisplayName(e.target.value)} error={s.fields.displayName} disabled={locked} />
            <SelectField
              id="site-template"
              label="Template"
              value={templateId}
              onChange={setTemplateId}
              options={templates.map((t) => ({ value: t.id, label: t.name, description: t.summary }))}
              help={template.summary}
              disabled={locked}
            />
          </div>
        </section>
        {template.groups.map((g) => (
          <section className="ux-card" key={g.title}>
            <div className="ux-card-head">
              <h2>{g.title}</h2>
            </div>
            <div className="ux-card-body site-grid">
              {g.fields.map((f) => (
                <SettingInput
                  key={f.key}
                  field={f}
                  value={settings[f.key] ?? f.default}
                  set={(v) => setSettings((x) => ({ ...x, [f.key]: v }))}
                  error={s.fields[f.key]}
                  disabled={locked}
                  siteId={site.id}
                  mediaBase={mediaBase}
                />
              ))}
            </div>
          </section>
        ))}
        {locked ? null : (
          <SaveBar note="Saved changes show on a live website straight away." error={s.error}>
            <Button variant="primary" type="submit" disabled={s.pending} aria-busy={s.pending || undefined}>
              Save design
            </Button>
          </SaveBar>
        )}
      </div>
      <aside className="site-design-preview" aria-label="Preview">
        <div className="site-preview-switch" role="group" aria-label="Preview size">
          <Button variant="secondary" type="button" className={desktop ? undefined : 'is-on'} aria-pressed={!desktop} onClick={() => setDesktop(false)}>
            Phone
          </Button>
          <Button variant="secondary" type="button" className={desktop ? 'is-on' : undefined} aria-pressed={desktop} onClick={() => setDesktop(true)}>
            Computer
          </Button>
        </div>
        <TemplatePreview
          settings={settings}
          shopName={displayName || site.brand.name}
          desktop={desktop}
          heroImageUrl={typeof settings.heroImage === 'string' && settings.heroImage ? `${mediaBase}/s_${settings.heroImage}/${settings.heroImage}.webp` : null}
          logoUrl={typeof settings.logoImage === 'string' && settings.logoImage ? `${mediaBase}/s_${settings.logoImage}/${settings.logoImage}.webp` : null}
        />
        <p className="site-muted">A sketch of the home page from these settings, with sample products.</p>
      </aside>
    </form>
  );
}

const PLACEMENT_WORDS: Record<string, string> = { menu: 'Top menu', footer: 'Footer', both: 'Menu and footer', none: 'Not linked' };

function PagesPanel({ site, canWrite }: { site: EditorSite; canWrite: boolean }) {
  const s = useSave();
  const router = useRouter();
  const [busy, startBusy] = useTransition();
  const [contact, setContact] = useState({ contactPhone: site.pages.contactPhone ?? '', contactEmail: site.pages.contactEmail ?? '', contactAddress: site.pages.contactAddress ?? '' });
  const locked = !canWrite || site.status === 'closed';
  const set = (k: keyof typeof contact) => (v: string) => setContact((x) => ({ ...x, [k]: v }));
  const empty = PAGES.filter((p) => !site.pages[p.key]?.trim());
  const base = `/ecommerce/websites/${site.id}/pages`;
  const own = site.ownPages;
  const saveContact = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(() => saveWebsiteContact(site.id, contact), 'Contact details saved.');
  };
  const fill = () => s.run(() => fillWebsiteStarterPages(site.id), 'Empty pages filled with starting text. Read and change them to fit your shop.');
  const move = (pageId: string, direction: 'up' | 'down') =>
    startBusy(() => {
      void withFormPending(async () => {
        const r = await moveWebsiteOwnPage(site.id, pageId, direction);
        if (!r.ok) pushStatusToast({ kind: 'error', message: r.error });
        router.refresh();
      });
    });
  const remove = async (p: EditorSite['ownPages'][number]) => {
    const ok = await askConfirm({
      title: `Delete ${p.title}?`,
      message: `The page leaves the website and its menu and footer links go. The address /pages/${p.slug} can be used again. BookOne keeps a copy for history.`,
      confirmLabel: 'Delete page',
      tone: 'danger',
    });
    if (!ok) return;
    s.run(() => deleteWebsiteOwnPage(site.id, p.id), 'Page deleted.');
  };

  const rows = [
    ...PAGES.map((p) => {
      const written = Boolean(site.pages[p.key]?.trim());
      return (
        <tr key={p.key}>
          <td className="asset-wrap">
            <Link href={`${base}/${p.key}`} className="site-page-name">
              {p.label}
            </Link>
            <span className="site-sub">{p.required ? 'Policy · needed before publishing' : 'About your shop'}</span>
          </td>
          <td className="site-host">/info/{p.key}</td>
          <td>{written ? <Badge tone="success">Written</Badge> : <Badge tone={p.required ? 'warning' : 'neutral'}>{p.required ? 'To write' : 'Empty'}</Badge>}</td>
          <td>{written ? 'Footer' : 'Not shown'}</td>
          <td className="site-page-actions">
            <Link href={`${base}/${p.key}`} className="button secondary">
              {locked ? 'View' : 'Edit'}
            </Link>
          </td>
        </tr>
      );
    }),
    ...own.map((p, i) => (
      <tr key={p.id}>
        <td className="asset-wrap">
          <Link href={`${base}/${p.id}`} className="site-page-name">
            {p.title}
          </Link>
          <span className="site-sub">Your page</span>
        </td>
        <td className="site-host">/pages/{p.slug}</td>
        <td>{p.status === 'published' ? <Badge tone="success">Published</Badge> : <Badge tone="neutral">Draft</Badge>}</td>
        <td>{PLACEMENT_WORDS[p.placement] ?? p.placement}</td>
        <td className="site-page-actions">
          <Link href={`${base}/${p.id}`} className="button secondary">
            {locked ? 'View' : 'Edit'}
          </Link>
          {locked ? null : (
            <>
              <Button variant="ghost" type="button" aria-label={`Move ${p.title} up`} title="Move up" disabled={i === 0 || busy} onClick={() => move(p.id, 'up')}>
                ↑
              </Button>
              <Button variant="ghost" type="button" aria-label={`Move ${p.title} down`} title="Move down" disabled={i === own.length - 1 || busy} onClick={() => move(p.id, 'down')}>
                ↓
              </Button>
              <Button variant="ghost" type="button" onClick={() => void remove(p)}>
                Delete
              </Button>
            </>
          )}
        </td>
      </tr>
    )),
  ];

  return (
    <div aria-label="Pages" className="site-pages-panel">
      <Problems error={s.error} problems={s.problems} />
      <section className="ux-card">
        <div className="ux-card-head">
          <h2>Pages</h2>
          <span>
            Policies, about us and {own.length === 1 ? '1 page' : `${own.length} pages`} of your own · up to 30
          </span>
        </div>
        <div className="ux-card-body">
          {locked ? null : (
            <div className="site-links site-pages-tools">
              {own.length < 30 ? (
                <Link href={`${base}/new`} className="button primary">
                  New page
                </Link>
              ) : null}
              {empty.length ? (
                <Button variant="secondary" type="button" disabled={s.pending} onClick={fill}>
                  Fill empty pages with starting text
                </Button>
              ) : null}
              <span className="site-muted">
                {empty.length ? 'Starting text is a starting point, not legal advice: read and change it. ' : ''}Own pages are for a size guide, FAQ, story or offers.
              </span>
            </div>
          )}
          <PagedTable
            className="table site-table site-pages-table"
            head={
              <tr>
                <th>Page</th>
                <th>Address</th>
                <th>Status</th>
                <th>Shown in</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            }
            rows={rows}
          />
        </div>
      </section>
      <form onSubmit={saveContact} aria-label="Contact" className="ux-card">
        <div className="ux-card-head">
          <h2>Contact</h2>
          <span>Shown in the footer, on the contact page and on the order confirmation</span>
        </div>
        <div className="ux-card-body site-grid">
          <TextField id="site-phone" label="Phone" inputMode="tel" value={contact.contactPhone} onChange={(e) => set('contactPhone')(e.target.value)} placeholder="e.g. 077 123 4567" error={s.fields.contactPhone} disabled={locked} help="Needed before publishing." />
          <TextField id="site-email" label="Email" type="email" value={contact.contactEmail} onChange={(e) => set('contactEmail')(e.target.value)} placeholder="e.g. hello@shop.lk" error={s.fields.contactEmail} disabled={locked} />
          <TextField id="site-address" label="Address" value={contact.contactAddress} maxLength={300} onChange={(e) => set('contactAddress')(e.target.value)} placeholder="e.g. 12 Main Street, Kandy" error={s.fields.contactAddress} disabled={locked} className="site-span-2" />
          {locked ? null : (
            <div className="site-span-2 site-contact-save">
              <Button variant="secondary" type="submit" disabled={s.pending} aria-busy={s.pending || undefined}>
                Save contact
              </Button>
            </div>
          )}
        </div>
      </form>
    </div>
  );
}

let ruleSeq = 0;
const newId = () => `r${Date.now().toString(36)}${(ruleSeq++).toString(36)}`;

function RuleEditor({ rule, set, remove, locations, districts, disabled }: { rule: Rule; set: (r: Rule) => void; remove: () => void; locations: { id: string; name: string }[]; districts: readonly string[]; disabled: boolean }) {
  const changeKind = (kind: string) => {
    const base = { id: rule.id, label: rule.label };
    if (kind === 'flat') set({ ...base, kind, fee: 'fee' in rule ? rule.fee : '' });
    if (kind === 'free_above') set({ ...base, kind, fee: 'fee' in rule ? rule.fee : '', freeFrom: '' });
    if (kind === 'by_district') set({ ...base, kind, fees: {}, otherFee: '' });
    if (kind === 'pickup') set({ ...base, kind, locationId: locations[0]?.id ?? '' });
  };
  const filled = rule.kind === 'by_district' ? Object.values(rule.fees).filter((v) => String(v).trim()).length : 0;
  return (
    <div className="site-rule">
      <div className="site-grid">
        <TextField id={`rule-${rule.id}-label`} label="Name customers see" value={rule.label} maxLength={60} placeholder="e.g. Courier" onChange={(e) => set({ ...rule, label: e.target.value })} disabled={disabled} />
        <SelectField id={`rule-${rule.id}-kind`} label="How it works" value={rule.kind} onChange={changeKind} options={Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label }))} disabled={disabled} />
        {rule.kind === 'flat' || rule.kind === 'free_above' ? (
          <TextField id={`rule-${rule.id}-fee`} label="Fee (LKR)" inputMode="decimal" value={rule.fee} placeholder="e.g. 350" onChange={(e) => set({ ...rule, fee: e.target.value })} disabled={disabled} />
        ) : null}
        {rule.kind === 'free_above' ? (
          <TextField id={`rule-${rule.id}-free`} label="Free from (LKR)" inputMode="decimal" value={rule.freeFrom} placeholder="e.g. 5000" onChange={(e) => set({ ...rule, freeFrom: e.target.value })} disabled={disabled} help="An order of this total or more has no fee." />
        ) : null}
        {rule.kind === 'by_district' ? (
          <TextField
            id={`rule-${rule.id}-other`}
            label="Other districts (LKR)"
            inputMode="decimal"
            value={rule.otherFee ?? ''}
            placeholder="Empty: no delivery there"
            onChange={(e) => set({ ...rule, otherFee: e.target.value })}
            disabled={disabled}
          />
        ) : null}
        {rule.kind === 'pickup' ? (
          <SelectField id={`rule-${rule.id}-loc`} label="Collect from" value={rule.locationId} onChange={(v) => set({ ...rule, locationId: v })} options={locations.map((l) => ({ value: l.id, label: l.name }))} disabled={disabled} />
        ) : null}
      </div>
      {rule.kind === 'by_district' ? (
        <details className="ux-disclosure site-districts" open={filled === 0}>
          <summary>
            Fees by district <span>{filled} of {districts.length} set</span>
          </summary>
          <div className="site-district-grid">
            {districts.map((d) => (
              <TextField
                key={d}
                id={`rule-${rule.id}-d-${d.replace(/\s/g, '-')}`}
                label={d}
                inputMode="decimal"
                value={rule.fees[d] ?? ''}
                placeholder="—"
                onChange={(e) => set({ ...rule, fees: { ...rule.fees, [d]: e.target.value } })}
                disabled={disabled}
              />
            ))}
          </div>
        </details>
      ) : null}
      {disabled ? null : (
        <div className="site-rule-actions">
          <Button variant="ghost" type="button" onClick={remove}>
            Remove this choice
          </Button>
        </div>
      )}
    </div>
  );
}

function DeliveryPanel({ site, districts, canWrite }: { site: EditorSite; districts: readonly string[]; canWrite: boolean }) {
  const s = useSave();
  const [rules, setRules] = useState<Rule[]>(site.delivery.rules);
  const [cod, setCod] = useState(site.delivery.cod);
  const [bank, setBank] = useState(site.delivery.bankTransfer);
  const [locationId, setLocationId] = useState(site.connection.locationId ?? '');
  const [postOn, setPostOn] = useState<'confirm' | 'placement'>(site.delivery.postOn);
  const [holdHours, setHoldHours] = useState(String(site.delivery.holdHours));
  const locked = !canWrite || site.status === 'closed';
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(
      () => saveWebsiteDelivery(site.id, { rules, cod, bankTransfer: bank, postOn, holdHours: Number(holdHours), locationId }),
      'Delivery and payment saved.',
    );
  };
  return (
    <form onSubmit={save} aria-label="Delivery and payment">
      <Problems error={s.error} problems={s.problems} />
      <section className="ux-card">
        <div className="ux-card-head">
          <h2>Stock and orders</h2>
          <span>Where orders take stock from, and what happens when one arrives</span>
        </div>
        <div className="ux-card-body site-grid">
          <SelectField
            id="site-stock-location"
            label="Orders take stock from"
            value={locationId}
            onChange={setLocationId}
            options={site.brandLocations.map((l) => ({ value: l.id, label: l.name }))}
            error={s.fields.locationId}
            disabled={locked}
            help={`Only ${site.brand.name}'s locations are listed.`}
          />
          <SelectField
            id="site-post-on"
            label="Post the invoice"
            value={postOn}
            onChange={(v) => setPostOn(v === 'placement' ? 'placement' : 'confirm')}
            options={[
              { value: 'confirm', label: 'When staff confirm (recommended)' },
              { value: 'placement', label: 'When the customer orders' },
            ]}
            disabled={locked}
            help={
              postOn === 'confirm'
                ? 'Orders wait in Online orders. Confirming posts the invoice; fake orders are cancelled before they reach the books.'
                : 'Each order posts its invoice at once. Choose this only if you trust your shop traffic.'
            }
          />
          {postOn === 'confirm' ? (
            <SelectField
              id="site-hold-hours"
              label="Hold stock for an unconfirmed order"
              value={holdHours}
              onChange={setHoldHours}
              options={[
                { value: '24', label: '1 day' },
                { value: '48', label: '2 days (recommended)' },
                { value: '72', label: '3 days' },
                { value: '168', label: '7 days' },
              ]}
              disabled={locked}
              help="After this the stock can sell again. Confirming the order later checks the stock again."
            />
          ) : null}
          <div className="site-readonly site-span-2">
            <strong>When an order arrives</strong>
            <span>
              Its stock is held at once, so it cannot sell twice. The invoice is left open in receivables; record the money in Sales →
              Receive Payments when the courier or the bank pays.
            </span>
          </div>
        </div>
      </section>
      <section className="ux-card">
        <div className="ux-card-head">
          <h2>Delivery choices</h2>
          <span>
            {rules.length} of 10 · the customer picks one at checkout
          </span>
        </div>
        <div className="ux-card-body">
          {rules.length === 0 ? <p className="ux-empty">No delivery choices yet. Add at least one before publishing.</p> : null}
          {rules.map((r, i) => (
            <RuleEditor
              key={r.id}
              rule={r}
              locations={site.brandLocations}
              districts={districts}
              disabled={locked}
              set={(next) => setRules((x) => x.map((y, j) => (j === i ? next : y)))}
              remove={() => setRules((x) => x.filter((_, j) => j !== i))}
            />
          ))}
          {!locked && rules.length < 10 ? (
            <div className="site-links">
              <Button variant="secondary" type="button" onClick={() => setRules((x) => [...x, { id: newId(), kind: 'flat', label: x.length ? '' : 'Courier', fee: '' }])}>
                Add a delivery choice
              </Button>
            </div>
          ) : null}
        </div>
      </section>
      <section className="ux-card">
        <div className="ux-card-head">
          <h2>Payment</h2>
          <span>Card payments come in a later release</span>
        </div>
        <div className="ux-card-body site-grid">
          <SelectField id="site-cod" label="Cash on delivery" value={cod ? '1' : '0'} onChange={(v) => setCod(v === '1')} options={onOff} disabled={locked} />
          <SelectField
            id="site-bank"
            label="Bank transfer"
            value={bank ? '1' : '0'}
            onChange={(v) => setBank(v === '1')}
            options={onOff}
            disabled={locked}
            help="The customer pays to the brand's account and quotes the order number; record it in Sales → Receive Payments."
          />
          {bank ? (
            <div className="site-readonly site-span-2">
              <strong>{site.brand.name}&apos;s bank details</strong>
              {site.brand.bankDetails?.trim() ? <pre>{site.brand.bankDetails}</pre> : <span>Not filled in yet. Add them on the brand in Company → Brands.</span>}
            </div>
          ) : null}
        </div>
      </section>
      {locked ? null : (
        <SaveBar error={s.error}>
          <Button variant="primary" type="submit" disabled={s.pending} aria-busy={s.pending || undefined}>
            Save delivery and payment
          </Button>
        </SaveBar>
      )}
    </form>
  );
}

function ProductsPanel({ site }: { site: EditorSite }) {
  const q = `?connection=${encodeURIComponent(site.connection.id)}`;
  return (
    <section className="ux-card" aria-label="Products">
      <div className="ux-card-head">
        <h2>Products on sale</h2>
        <span>{site.products === 1 ? '1 product' : `${site.products} products`}</span>
      </div>
      <div className="ux-card-body">
        <p className="site-lead">
          {site.products === 0
            ? 'No products on this website yet. Choose which BookOne products it sells in Online catalogue; their prices come from Online prices.'
            : 'This website sells the products chosen for it in Online catalogue, at the prices in Online prices. Stock is shown from its stock location.'}
        </p>
        <div className="site-links">
          <Link href={`/ecommerce/catalogue${q}`} className="button primary">
            Choose products
          </Link>
          <Link href={`/ecommerce/prices${q}`} className="button secondary">
            Prices
          </Link>
          <Link href={`/ecommerce/orders${q}`} className="button secondary">
            Orders
          </Link>
        </div>
      </div>
    </section>
  );
}

function DomainsPanel({ site }: { site: EditorSite }) {
  const shown = site.hosts.filter((h) => h.status !== 'removed');
  return (
    <section className="ux-card" aria-label="Domains">
      <div className="ux-card-head">
        <h2>Addresses</h2>
        <span>Your own domain (for example shop.yourbrand.lk) comes in the next release</span>
      </div>
      <div className="ux-card-body">
        {shown.length === 0 ? (
          <p className="ux-empty">This website is closed, so its address was released.</p>
        ) : (
          <div className="table-wrap">
            <table className="table site-table">
              <thead>
                <tr>
                  <th>Address</th>
                  <th>Kind</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((h) => (
                  <tr key={h.id}>
                    <td className="site-host">
                      <strong>{h.host}</strong>
                      {h.primary ? <span className="site-sub">Main address</span> : null}
                    </td>
                    <td>{h.kind === 'subdomain' ? 'BookOne address' : 'Own domain'}</td>
                    <td>
                      {site.status === 'live' ? <Badge tone="success">Open</Badge> : <Badge tone="neutral">Opens when published</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * Moves to another tab through history.replaceState, as the tab buttons do, so the router keeps the tab when the page refreshes
 * after a save (a plain #link changes the hash behind the router, which then puts its own back).
 */
function openTab(e: React.MouseEvent, tab: string) {
  e.preventDefault();
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${tab}`);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

function PublishPanel({ site, checklist, canWrite, previewAvailable }: { site: EditorSite; checklist: EditorChecklist; canWrite: boolean; previewAvailable: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<{ text: string; problems: string[] } | null>(null);

  /** Opens the tab at once (pop-up blockers allow it only on the click), then sends it to the signed preview link. */
  async function openPreview() {
    const tab = window.open('about:blank', '_blank');
    setOpening(true);
    setError(null);
    const r = await websitePreviewLink(site.id);
    setOpening(false);
    if (!r.ok) {
      tab?.close();
      return setError({ text: r.error, problems: [] });
    }
    if (tab) {
      tab.opener = null;
      tab.location.href = r.url;
    } else window.location.href = r.url;
  }
  const host = site.hosts.find((h) => h.primary && h.status !== 'removed')?.host ?? null;

  async function act(action: 'publish' | 'pause' | 'resume' | 'close') {
    const words = {
      publish: { title: `Publish ${site.displayName}?`, message: `Customers can open ${host ?? 'the website'} and place orders. Orders wait for your staff to confirm.`, confirmLabel: 'Publish', tone: 'primary' as const },
      pause: { title: `Pause ${site.displayName}?`, message: 'Customers see a closed sign and cannot order. Orders already placed stay in Online orders.', confirmLabel: 'Pause', tone: 'warning' as const },
      resume: { title: `Open ${site.displayName} again?`, message: 'Customers can order again.', confirmLabel: 'Open again', tone: 'primary' as const },
      close: {
        title: `Close ${site.displayName} for good?`,
        message: `The website stops for good and ${host ?? 'its address'} is freed for anyone to use. A closed website cannot be reopened, but you can make a new one for ${site.brand.name}. Orders already placed stay in Online orders.`,
        confirmLabel: 'Close website',
        tone: 'danger' as const,
      },
    }[action];
    if (!(await askConfirm(words))) return;
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const r = await changeWebsiteStatus(site.id, action);
        if (!r.ok) return setError({ text: r.error, problems: r.problems ?? [] });
        pushStatusToast({ kind: 'success', message: { publish: 'Website published.', pause: 'Website paused.', resume: 'Website open again.', close: 'Website closed.' }[action] });
        router.refresh();
      });
    });
  }

  const shopsWaiting = checklist.items.some((i) => i.key === 'open' && !i.done);
  return (
    <section className="ux-card" aria-label="Publish">
      <div className="ux-card-head">
        <h2>{site.status === 'draft' ? 'Before you publish' : 'Status'}</h2>
        <span>
          <Badge tone={SITE_STATUS[site.status].tone}>{SITE_STATUS[site.status].label}</Badge> {SITE_STATUS[site.status].help}
        </span>
      </div>
      <div className="ux-card-body">
        {error ? <Problems error={error.text} problems={error.problems} /> : null}
        {site.status !== 'closed' ? (
          <ul className="site-checklist">
            {checklist.items.map((i) => (
              <li key={i.key} className={i.done ? 'is-done' : 'is-todo'}>
                <span className="site-check" aria-hidden>
                  {i.done ? '✓' : '•'}
                </span>
                <span className="site-check-text">
                  <strong>{i.label}</strong>
                  {i.done ? null : (
                    <span>
                      {i.fix}{' '}
                      {i.tab !== 'publish' ? (
                        i.tab === 'products' ? (
                          <Link href={`/ecommerce/catalogue?connection=${encodeURIComponent(site.connection.id)}`}>Open</Link>
                        ) : (
                          <a href={`#${i.tab}`} onClick={(e) => openTab(e, i.tab)}>
                            Open
                          </a>
                        )
                      ) : null}
                    </span>
                  )}
                </span>
                <span className="sr-only">{i.done ? 'Done' : 'Not done'}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="site-lead">This website is closed. Its orders stay in Online orders. Make a new website for {site.brand.name} from the Websites list.</p>
        )}
        {previewAvailable && site.status !== 'closed' ? (
          <p className="site-preview-line">
            <Button variant="secondary" type="button" disabled={opening} aria-busy={opening || undefined} onClick={() => void openPreview()}>
              {site.status === 'live' ? 'Open website' : 'Open preview'}
            </Button>
            <span className="site-muted">
              {site.status === 'live' ? 'Opens the shop in a new tab.' : 'Shows the shop as customers will see it, in a new tab. Only people with the link can open it, for 4 hours, and it takes no orders.'}
            </span>
          </p>
        ) : null}
        {canWrite && site.status !== 'closed' ? (
          <div className="site-links">
            {site.status === 'draft' ? (
              <Button variant="primary" type="button" disabled={!checklist.ready || pending} aria-busy={pending || undefined} onClick={() => void act('publish')} title={checklist.ready ? undefined : 'Finish the list first'}>
                Publish
              </Button>
            ) : null}
            {site.status === 'live' ? (
              <Button variant="secondary" type="button" disabled={pending} onClick={() => void act('pause')}>
                Pause
              </Button>
            ) : null}
            {site.status === 'paused' ? (
              <Button variant="primary" type="button" disabled={!checklist.ready || pending} onClick={() => void act('resume')}>
                Open again
              </Button>
            ) : null}
            <Button variant="ghost" type="button" disabled={pending} onClick={() => void act('close')}>
              Close website
            </Button>
          </div>
        ) : null}
        {shopsWaiting && site.status === 'draft' ? <p className="site-muted">You can finish everything else now; Publish turns on when BookOne opens shops on this server.</p> : null}
      </div>
    </section>
  );
}

export function WebsiteEditor({
  site,
  templates,
  checklist,
  districts,
  canWrite,
  previewAvailable = false,
  mediaBase,
}: {
  site: EditorSite;
  templates: EditorTemplate[];
  checklist: EditorChecklist;
  districts: readonly string[];
  canWrite: boolean;
  previewAvailable?: boolean;
  mediaBase: string;
}) {
  const host = site.hosts.find((h) => h.primary && h.status !== 'removed')?.host ?? null;
  const todo = checklist.items.filter((i) => !i.done && i.key !== 'open').length;
  const missingPages = PAGES.filter((p) => p.required && !site.pages[p.key]?.trim()).length;
  const closed = site.status === 'closed';
  const draft = site.status === 'draft';
  // Built once per change of the counts: ScreenTabs re-reads the address whenever its tabs change.
  const tabs = useMemo(
    () => [
      { id: 'design', label: 'Design' },
      { id: 'pages', label: 'Pages', count: !closed && missingPages ? missingPages : undefined, tone: 'warning' as const },
      { id: 'delivery', label: 'Delivery and payment' },
      { id: 'products', label: 'Products', count: site.products || undefined },
      { id: 'domains', label: 'Domains' },
      { id: 'publish', label: 'Publish', count: draft && todo ? todo : undefined, tone: 'warning' as const },
    ],
    [closed, draft, missingPages, site.products, todo],
  );
  return (
    <ScreenTabs
      label="Website"
      backHref="/ecommerce/websites"
      backLabel="Websites"
      initial={site.status === 'closed' ? 'publish' : 'design'}
      head={
        <div className="screen-head">
          <p className="site-head">
            <strong>{site.displayName}</strong>
            <Badge tone={SITE_STATUS[site.status].tone}>{SITE_STATUS[site.status].label}</Badge>
            {host ? <span className="site-host">{host}</span> : null}
            {site.brand.name !== site.displayName ? <span>Brand: {site.brand.name}</span> : null}
          </p>
        </div>
      }
      actions={
        <Link href={`/ecommerce/orders?connection=${encodeURIComponent(site.connection.id)}`} className="button secondary">
          Online orders
        </Link>
      }
      tabs={tabs}
      panels={{
        design: <DesignPanel site={site} templates={templates} canWrite={canWrite} mediaBase={mediaBase} />,
        pages: <PagesPanel site={site} canWrite={canWrite} />,
        delivery: <DeliveryPanel site={site} districts={districts} canWrite={canWrite} />,
        products: <ProductsPanel site={site} />,
        domains: <DomainsPanel site={site} />,
        publish: <PublishPanel site={site} checklist={checklist} canWrite={canWrite} previewAvailable={previewAvailable} />,
      }}
    />
  );
}
