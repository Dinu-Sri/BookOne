'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, useTransition } from 'react';
import { checkWebsiteName, createWebsite, type NameCheck } from '@/app/actions/websites';
import { pushStatusToast } from '@/components/layout/status-toast';
import { Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { FormFooter, FormShell } from '@/components/ui/form-shell';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';
import { TemplatePreview } from '@/components/commerce/website-preview';

/** E-commerce → Websites → New website (design section 9): brand, template, name and stock location; it makes a draft. */

export type BrandOption = { id: string; name: string; openSite: string | null; locations: { id: string; name: string }[] };
export type TemplateOption = { id: string; name: string; summary: string; defaults: Record<string, string | number | boolean> };

const suggest = (brand: string) =>
  brand
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');

export function NewWebsiteForm({ brands, templates, baseDomain }: { brands: BrandOption[]; templates: TemplateOption[]; baseDomain: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const free = brands.filter((b) => !b.openSite);
  const [brandId, setBrandId] = useState(free.length === 1 ? free[0]!.id : '');
  const [templateId, setTemplateId] = useState(templates[0]?.id ?? '');
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [check, setCheck] = useState<NameCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [locationId, setLocationId] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const brand = brands.find((b) => b.id === brandId) ?? null;

  // Fill the name and location from the brand, until the person types their own name.
  useEffect(() => {
    if (!brand) return;
    if (!nameTouched) setName(suggest(brand.name));
    setLocationId(brand.locations.length === 1 ? brand.locations[0]!.id : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brandId]);

  useEffect(() => {
    if (!name.trim()) {
      setCheck(null);
      return;
    }
    setChecking(true);
    const t = window.setTimeout(async () => {
      const r = await checkWebsiteName(name);
      setCheck(r);
      setChecking(false);
    }, 350);
    return () => window.clearTimeout(t);
  }, [name]);

  const steps = useMemo(
    () => [
      { label: 'Brand', done: Boolean(brand) },
      { label: 'Template', done: Boolean(templateId) },
      { label: 'Name', done: check?.ok === true },
      { label: 'Stock location', done: Boolean(locationId) },
    ],
    [brand, templateId, check, locationId],
  );
  const current = steps.findIndex((s) => !s.done);
  const ready = current === -1 && !checking;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setError(null);
    setFields({});
    start(() => {
      void withFormPending(async () => {
        const r = await createWebsite({ brandId, templateId, siteName: name, locationId });
        if (!r.ok) {
          setError(r.error);
          setFields(r.fields ?? {});
          return;
        }
        pushStatusToast({ kind: 'success', message: `Draft website made at ${r.host}. Next: its design, pages and delivery.` });
        router.push(`/ecommerce/websites/${r.id}#design`);
      });
    });
  }

  const nameHelp = checking
    ? 'Checking…'
    : check?.ok
      ? `Your shop address: ${check.host}`
      : `Lower-case letters, numbers and hyphens, 3 to 40. Your address will be {name}.${baseDomain}.`;
  const nameError = fields.siteName ?? (check && !check.ok && !checking ? check.message : undefined);

  return (
    <form onSubmit={submit} aria-label="New website">
      <FormShell
        backHref="/ecommerce/websites"
        backParent="Websites"
        title="New website"
        size="wide"
        footer={
          <FormFooter>
            <span className="site-footer-note">It starts as a draft. Nobody can see it until you publish it.</span>
            <Button variant="secondary" type="button" onClick={() => router.push('/ecommerce/websites')}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" disabled={!ready || pending} aria-busy={pending || undefined}>
              Make draft website
            </Button>
          </FormFooter>
        }
      >
        <ol className="ux-stages site-stages" aria-label="Steps">
          {steps.map((s, i) => (
            <li key={s.label} className={s.done ? 'is-done' : i === current ? 'is-current' : undefined}>
              <span aria-hidden>{s.done ? '✓' : i + 1}</span>
              {s.label}
            </li>
          ))}
        </ol>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}

        <section className="ux-card" aria-label="Brand">
          <div className="ux-card-head">
            <h2>Brand</h2>
            <span>A website sells for one brand, under its name and on its invoices</span>
          </div>
          <div className="ux-card-body site-grid">
            <SelectField
              id="site-brand"
              label="Brand"
              value={brandId}
              onChange={setBrandId}
              required
              placeholder="Choose a brand"
              error={fields.brandId}
              emptyReason="Add a brand in Company → Brands first."
              options={brands.map((b) => ({
                value: b.id,
                label: b.openSite ? `${b.name} (has a website)` : b.locations.length ? b.name : `${b.name} (no location yet)`,
                disabled: Boolean(b.openSite) || b.locations.length === 0,
              }))}
              help={brand && brand.locations.length === 0 ? 'Give this brand a location in Company → Locations first.' : undefined}
            />
          </div>
        </section>

        <section className="ux-card" aria-label="Template">
          <div className="ux-card-head">
            <h2>Template</h2>
            <span>Colours, text and sections are changed after; the template can be changed later too</span>
          </div>
          <div className="ux-card-body site-template-grid" role="radiogroup" aria-label="Template">
            {templates.map((t) => (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={templateId === t.id}
                className={`site-template-card${templateId === t.id ? ' is-on' : ''}`}
                onClick={() => setTemplateId(t.id)}
              >
                <TemplatePreview settings={t.defaults} shopName={brand?.name ?? 'Your shop'} compact />
                <span className="site-template-text">
                  <strong>{t.name}</strong>
                  <span>{t.summary}</span>
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="ux-card" aria-label="Name and stock">
          <div className="ux-card-head">
            <h2>Name and stock</h2>
            <span>The name is the shop&apos;s address; its own domain can be added later</span>
          </div>
          <div className="ux-card-body site-grid">
            <TextField
              id="site-name"
              label="Website name"
              value={name}
              required
              autoComplete="off"
              spellCheck={false}
              maxLength={40}
              placeholder="e.g. kandy-phones"
              onChange={(e) => {
                setNameTouched(true);
                setName(e.target.value.toLowerCase());
              }}
              help={nameError ? undefined : nameHelp}
              error={nameError}
            />
            <SelectField
              id="site-location"
              label="Orders take stock from"
              value={locationId}
              onChange={setLocationId}
              required
              placeholder={brand ? 'Choose a location' : 'Choose a brand first'}
              disabled={!brand}
              disabledReason="Choose a brand first."
              error={fields.locationId}
              options={(brand?.locations ?? []).map((l) => ({ value: l.id, label: l.name }))}
              help="Only this brand's locations are listed. It can be changed in the website's Delivery and payment."
            />
          </div>
        </section>
      </FormShell>
    </form>
  );
}
