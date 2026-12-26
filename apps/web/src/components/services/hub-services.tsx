'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { CANCELLATION, FEE_STATUS, LISTING_STATUS, LISTING_VERSION_STATUS, PROVIDER_LANGUAGES, ROLE_STATUS, SERVICE_KIND, servicePrice } from '@bookone/partners';
import { applyAsProviderAction, closeGatewayAction, connectGatewayAction, listingStatusAction, replyReviewAction, saveListingAction, saveProviderLogoAction, saveProviderSetupAction } from '@/app/actions/marketplace';
import { day, useSupportWrite } from '@/components/support/use-write';
import { askConfirm, askText } from '@/components/ui/ask';
import { ProviderLogo } from '@/components/services/catalogue-screen';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { FormBackLink } from '@/components/ui/form-shell';
import { PagedTable } from '@/components/ui/paged-table';
import { SelectField } from '@/components/ui/select-field';
import { TextAreaField, TextField } from '@/components/ui/text-field';
import { formatPriceText, longDate } from '@/lib/billing-words';
import type { Category, ListingDetail, ListingRow, ProviderSetup, Question, Review } from '@/lib/marketplace';
import type { FeeStatement } from '@/lib/service-fees';

const month = (m: string) => new Date(`${m.slice(0, 7)}-15T12:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
export const feeWords = (c: Pick<Category, 'feeModel' | 'rateBp' | 'flatAmount'>) => (c.feeModel === 'percent' ? `${c.rateBp / 100}% of the price before VAT` : `${formatPriceText(c.flatAmount)} a month for each live listing`);

/** Partner Hub → Services, before the partner is a provider (design 7, 12.1). */
export function ProviderApply({ status, terms, canEdit, categories }: { status: string | null; terms: { id: string; title: string; version: number; body: string } | null; canEdit: boolean; categories: Category[] }) {
  const { write, busy } = useSupportWrite();
  const [agree, setAgree] = useState(false);
  return (
    <form
      className="ux-card support-form"
      aria-label="Offer services"
      onSubmit={(e) => {
        e.preventDefault();
        void write(applyAsProviderAction, { termsId: agree && terms ? terms.id : '' });
      }}
    >
      <div className="ux-card-head">
        <h2>Offer services on BookOne</h2>
        <span>{status ? <Badge tone={ROLE_STATUS[status]?.tone ?? 'neutral'}>{ROLE_STATUS[status]?.label ?? status}</Badge> : 'Companies that use BookOne can order from you'}</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 12 }}>
        <p>Customers pay you directly: to your bank account, or on your own PayHere page. BookOne never holds the money and sends you one bill a month for its fee.</p>
        <PagedTable
          head={
            <tr>
              <th>Category</th>
              <th>BookOne’s fee</th>
            </tr>
          }
          rows={categories
            .filter((c) => c.active)
            .map((c) => (
              <tr key={c.code}>
                <td className="asset-wrap">
                  {c.name}
                  <div className="muted-line">{c.summary}</div>
                </td>
                <td className="asset-wrap">{feeWords(c)}</td>
              </tr>
            ))}
        />
        {!status && terms ? (
          <>
            <div className="hub-terms">
              <h3>
                {terms.title} <span className="muted-line">version {terms.version}</span>
              </h3>
              <div className="hub-terms-text" tabIndex={0}>
                {terms.body}
              </div>
              <div className="support-checks">
                <label>
                  <input type="checkbox" checked={agree} disabled={!canEdit} onChange={(e) => setAgree(e.target.checked)} /> We accept these terms
                </label>
              </div>
            </div>
            {canEdit ? (
              <div className="support-actions">
                <Button variant="primary" type="submit" disabled={busy || !agree}>
                  Apply
                </Button>
              </div>
            ) : (
              <p className="muted-line">An owner or admin of an active partnership, with two-factor sign-in on, applies.</p>
            )}
          </>
        ) : null}
        {status === 'applied' ? <p className="muted-line">BookOne reviews your application. You can set up and write your listings after that.</p> : null}
      </div>
    </form>
  );
}

export function HubListings({ rows, canEdit }: { rows: ListingRow[]; canEdit: boolean }) {
  return (
    <section className="ux-card" aria-label="Listings">
      <div className="ux-card-body">
        {rows.length === 0 ? (
          <p className="muted-line">{canEdit ? 'No listing yet. Describe your first service with New listing.' : 'No listing yet.'}</p>
        ) : (
          <PagedTable
            head={
              <tr>
                <th>Service</th>
                <th className="th-num">Price</th>
                <th className="th-num">Views</th>
                <th className="th-num">Orders</th>
                <th>Status</th>
              </tr>
            }
            rows={rows.map((l) => (
              <tr key={l.id}>
                <td className="asset-wrap">
                  <Link href={`/hub/services/listings/${l.id}`}>{l.title}</Link>
                  <div className="muted-line">{l.categoryName}</div>
                </td>
                <td className="td-num billing-nowrap">{servicePrice(l)}</td>
                <td className="td-num">{l.views}</td>
                <td className="td-num">{l.orders}</td>
                <td>
                  <Badge tone={LISTING_STATUS[l.status]?.tone ?? 'neutral'}>{LISTING_STATUS[l.status]?.label ?? l.status}</Badge>
                  {l.change ? <div className="muted-line">{LISTING_VERSION_STATUS[l.change]?.label ?? l.change}</div> : null}
                </td>
              </tr>
            ))}
          />
        )}
      </div>
    </section>
  );
}

/** Writes a listing, or a change to one. Companies see the approved version until BookOne approves the change. */
export function ListingForm({ detail, categories, vat, jobs }: { detail: ListingDetail | null; categories: Category[]; vat: boolean; jobs: { value: string; label: string }[] }) {
  const router = useRouter();
  const { write, busy } = useSupportWrite();
  const now = detail?.versions[0] ?? null;
  const approved = detail?.versions.find((x) => x.status === 'approved') ?? null;
  const [f, setF] = useState({
    category: detail?.category ?? categories.find((c) => c.active)?.code ?? '',
    kind: now?.kind ?? 'fixed',
    title: now?.title ?? '',
    summary: now?.summary ?? '',
    description: now?.description ?? '',
    included: now?.included ?? '',
    excluded: now?.excluded ?? '',
    price: now?.price ?? '',
    deliveryDays: String(now?.deliveryDays ?? 7),
    revisions: String(now?.revisions ?? 1),
    unpaidDays: String(now?.unpaidDays ?? 7),
    cancellation: now?.cancellation ?? 'flexible',
    cancellationText: now?.cancellationText ?? '',
    warranty: now?.warranty ?? '',
    accessJob: now?.accessJob ?? '',
    accessReason: now?.accessReason ?? '',
    districts: now?.districts.join(', ') ?? '',
  });
  const [languages, setLanguages] = useState<string[]>(now?.languages.length ? now.languages : ['English']);
  const [questions, setQuestions] = useState<Question[]>(now?.questions ?? [{ ask: '', required: false }]);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const reviewing = now?.status === 'in_review';
  const category = categories.find((c) => c.code === f.category);
  const send = (submit: boolean) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(f)) fd.set(k, v);
    for (const l of languages) fd.append('languages', l);
    fd.set('questions', JSON.stringify(questions.filter((q) => q.ask.trim())));
    fd.set('listingId', detail?.id ?? '');
    fd.set('submit', submit ? 'yes' : 'no');
    void write(saveListingAction, fd, (r) => (detail ? undefined : router.push(`/hub/services/listings/${r.id}`)));
  };
  const status = async (to: string) => {
    if (to === 'paused' && !(await askConfirm({ title: 'Pause this listing?', message: 'Companies do not see it. Open orders go on.', confirmLabel: 'Pause' }))) return;
    if (to === 'removed' && !(await askConfirm({ title: 'Remove this listing?', message: 'It cannot come back. Open orders go on.', confirmLabel: 'Remove', tone: 'danger' }))) return;
    await write(listingStatusAction, { listingId: detail!.id, status: to });
  };
  return (
    <div className="stack support-ticket" style={{ gap: 16 }}>
      <div className="party-form-top support-top">
        <FormBackLink href="/hub/services" parent="Services" />
        <div className="support-title">
          <h1>{detail ? detail.title : 'New listing'}</h1>
          {detail ? <Badge tone={LISTING_STATUS[detail.status]?.tone ?? 'neutral'}>{LISTING_STATUS[detail.status]?.label ?? detail.status}</Badge> : null}
          {now && now.status !== 'approved' ? <Badge tone={LISTING_VERSION_STATUS[now.status]?.tone ?? 'neutral'}>{LISTING_VERSION_STATUS[now.status]?.label}</Badge> : null}
        </div>
        {detail ? (
          <div className="screen-tabs-actions service-buttons">
            {detail.status === 'live' ? (
              <Button variant="secondary" type="button" disabled={busy} onClick={() => void status('paused')}>
                Pause
              </Button>
            ) : null}
            {detail.status === 'paused' ? (
              <Button variant="primary" type="button" disabled={busy} onClick={() => void status('live')}>
                Make live
              </Button>
            ) : null}
            {detail.status !== 'removed' ? (
              <Button variant="ghost" type="button" disabled={busy} onClick={() => void status('removed')}>
                Remove
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {now?.status === 'changes_requested' && now.reviewNote ? (
        <div className="hub-notice warning" role="status">
          BookOne asks for a change: {now.reviewNote}
        </div>
      ) : null}
      {detail?.status === 'paused' && detail.reason ? (
        <div className="hub-notice warning" role="status">
          {detail.reason}
        </div>
      ) : null}
      {approved && now?.status !== 'approved' ? <p className="muted-line">Companies see the approved version until BookOne approves this change.</p> : null}
      <form
        className="ux-card support-form"
        aria-label="Listing"
        onSubmit={(e) => {
          e.preventDefault();
          send(true);
        }}
      >
        <div className="ux-card-body stack" style={{ gap: 12 }}>
          <div className="hub-grid">
            <SelectField id="l-category" label="Category" value={f.category} onChange={set('category')} disabled={Boolean(detail)} options={categories.filter((c) => c.active || c.code === f.category).map((c) => ({ value: c.code, label: c.name }))} help={category ? `BookOne’s fee: ${feeWords(category)}` : undefined} />
            <SelectField id="l-kind" label="Price" value={f.kind} onChange={set('kind')} disabled={reviewing} options={Object.entries(SERVICE_KIND).map(([value, k]) => ({ value, label: k.label, description: k.hint }))} />
            {f.kind !== 'quote' ? <TextField id="l-price" label={f.kind === 'subscription' ? 'Price a month, before VAT' : 'Price before VAT'} inputMode="decimal" value={f.price} onChange={(e) => set('price')(e.target.value)} disabled={reviewing} maxLength={14} help={vat ? 'VAT is added: your company is registered.' : 'No VAT is added: your company is not registered.'} /> : null}
          </div>
          <TextField id="l-title" label="Name of the service" value={f.title} onChange={(e) => set('title')(e.target.value)} disabled={reviewing} maxLength={120} />
          <TextField id="l-summary" label="In one sentence" value={f.summary} onChange={(e) => set('summary')(e.target.value)} disabled={reviewing} maxLength={240} />
          <TextAreaField id="l-description" label="What the customer gets" value={f.description} onChange={(e) => set('description')(e.target.value)} disabled={reviewing} rows={6} maxLength={6000} help="Leave out phone numbers, emails and links: orders and messages stay in BookOne." />
          <div className="hub-columns">
            <TextAreaField id="l-included" label="Included (optional)" value={f.included} onChange={(e) => set('included')(e.target.value)} disabled={reviewing} rows={3} maxLength={2000} />
            <TextAreaField id="l-excluded" label="Not included (optional)" value={f.excluded} onChange={(e) => set('excluded')(e.target.value)} disabled={reviewing} rows={3} maxLength={2000} />
          </div>
          <div className="hub-grid">
            {f.kind !== 'subscription' ? (
              <>
                <TextField id="l-days" label="Days to deliver" type="number" min={1} max={365} value={f.deliveryDays} onChange={(e) => set('deliveryDays')(e.target.value)} disabled={reviewing} />
                <TextField id="l-revisions" label="Rounds of changes included" type="number" min={0} max={20} value={f.revisions} onChange={(e) => set('revisions')(e.target.value)} disabled={reviewing} />
              </>
            ) : null}
            <TextField id="l-unpaid" label="Days to pay" type="number" min={1} max={30} value={f.unpaidDays} onChange={(e) => set('unpaidDays')(e.target.value)} disabled={reviewing} help="An unpaid order is cancelled after this." />
          </div>
          <SelectField id="l-cancel" label="If the customer cancels" value={f.cancellation} onChange={set('cancellation')} disabled={reviewing} options={Object.entries(CANCELLATION).map(([value, c]) => ({ value, label: c.label }))} help={CANCELLATION[f.cancellation]?.text || undefined} />
          {f.cancellation === 'custom' ? <TextAreaField id="l-cancel-text" label="Your cancellation policy" value={f.cancellationText} onChange={(e) => set('cancellationText')(e.target.value)} disabled={reviewing} rows={3} maxLength={1000} /> : null}
          <TextField id="l-warranty" label={category?.goods ? 'Warranty' : 'Warranty (optional)'} value={f.warranty} onChange={(e) => set('warranty')(e.target.value)} disabled={reviewing} maxLength={1000} />
          <div className="hub-grid">
            <SelectField id="l-access" label="Access to the customer’s books" value={f.accessJob} onChange={set('accessJob')} disabled={reviewing} options={[{ value: '', label: 'Not needed' }, ...jobs]} help="The customer approves it for each order." />
            {f.accessJob ? <TextField id="l-access-why" label="Why it is needed" value={f.accessReason} onChange={(e) => set('accessReason')(e.target.value)} disabled={reviewing} maxLength={500} /> : null}
          </div>
          <div className="hub-grid">
            <TextField id="l-districts" label="Districts (optional)" value={f.districts} onChange={(e) => set('districts')(e.target.value)} disabled={reviewing} maxLength={600} help="With commas. Leave empty for all of Sri Lanka." />
            <div className="field">
              <span id="l-languages" className="support-group-label">
                Languages
              </span>
              <div className="support-checks" role="group" aria-labelledby="l-languages">
                {PROVIDER_LANGUAGES.map((l) => (
                  <label key={l}>
                    <input type="checkbox" checked={languages.includes(l)} disabled={reviewing} onChange={(e) => setLanguages(e.target.checked ? [...languages, l] : languages.filter((x) => x !== l))} /> {l}
                  </label>
                ))}
              </div>
            </div>
          </div>
          <div className="stack" style={{ gap: 8 }}>
            <h3 className="service-sub">Questions for the customer</h3>
            {questions.map((q, i) => (
              <div key={i} className="service-line">
                <TextField id={`l-q-${i}`} label={`Question ${i + 1}`} value={q.ask} onChange={(e) => setQuestions(questions.map((x, n) => (n === i ? { ...x, ask: e.target.value } : x)))} disabled={reviewing} maxLength={300} />
                <div className="support-checks">
                  <label>
                    <input type="checkbox" checked={q.required} disabled={reviewing} onChange={(e) => setQuestions(questions.map((x, n) => (n === i ? { ...x, required: e.target.checked } : x)))} /> Must answer
                  </label>
                </div>
              </div>
            ))}
            {!reviewing && questions.length < 15 ? (
              <div>
                <Button variant="ghost" type="button" onClick={() => setQuestions([...questions, { ask: '', required: false }])}>
                  Add a question
                </Button>
              </div>
            ) : null}
          </div>
          {reviewing ? (
            <p className="muted-line">BookOne is reviewing it. You can change it after that.</p>
          ) : (
            <div className="support-actions">
              <Button variant="secondary" type="button" disabled={busy} onClick={() => send(false)}>
                Save draft
              </Button>
              <Button variant="primary" type="submit" disabled={busy}>
                Send for review
              </Button>
            </div>
          )}
        </div>
      </form>
    </div>
  );
}

export function HubReviews({ rows, canReply }: { rows: Review[]; canReply: boolean }) {
  const { write, busy } = useSupportWrite();
  return (
    <section className="ux-card" aria-label="Reviews">
      {rows.length === 0 ? (
        <div className="ux-card-body">
          <p className="muted-line">No reviews yet.</p>
        </div>
      ) : (
        <ol className="support-thread">
          {rows.map((r) => (
            <li key={r.id}>
              <p className="support-who">
                <strong>{r.rating} of 5</strong>{' '}
                <span className="muted-line">
                  {r.title} · {r.company} · {day(r.at)}
                </span>
              </p>
              {r.body ? <p className="support-body">{r.body}</p> : null}
              {r.reply ? (
                <p className="muted-line">You: {r.reply}</p>
              ) : canReply ? (
                <Button
                  variant="ghost"
                  type="button"
                  disabled={busy}
                  onClick={() => void askText({ title: 'Reply to the review', message: 'Everyone can read it, and it cannot be changed.', label: 'Your reply', confirmLabel: 'Reply' }).then((reply) => (reply === null ? undefined : write(replyReviewAction, { reviewId: r.id, reply })))}
                >
                  Reply
                </Button>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** The logo companies see beside the provider's name in Services. */
function LogoRow({ s, canEdit }: { s: ProviderSetup; canEdit: boolean }) {
  const { write, busy } = useSupportWrite();
  const input = useRef<HTMLInputElement>(null);
  const send = (file: File | null) => {
    const fd = new FormData();
    if (file) fd.set('logo', file);
    void write(saveProviderLogoAction, fd);
  };
  return (
    <section className="ux-card support-form" aria-label="Logo">
      <div className="ux-card-body">
        <div className="ux-row svc-logo-row">
          <ProviderLogo name={s.name} src={s.logo} large />
          <div className="ux-row-text">
            <strong>Your logo</strong>
            <span>Companies see it on every service. A square PNG, JPG or WebP looks best, up to 5 MB.</span>
          </div>
          {canEdit ? (
            <div className="dep-actions">
              {s.logo ? (
                <Button variant="ghost" type="button" disabled={busy} onClick={() => send(null)}>
                  Remove
                </Button>
              ) : null}
              <Button variant="secondary" type="button" disabled={busy} onClick={() => input.current?.click()}>
                {s.logo ? 'Change logo' : 'Add logo'}
              </Button>
              <input
                ref={input}
                type="file"
                hidden
                aria-label="Logo file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) send(file);
                }}
              />
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

/** Partner Hub → Services → Set-up: the company that issues invoices, how customers pay, and what they read about the provider. */
export function ProviderSetupPanel({ s, canEdit }: { s: ProviderSetup; canEdit: boolean }) {
  const { write, busy } = useSupportWrite();
  const [f, setF] = useState({
    ownCompanyId: s.ownCompany?.id ?? s.companies[0]?.value ?? '',
    about: s.about,
    membership: s.membership,
    autoInvoice: s.autoInvoice ? 'yes' : 'no',
    incomeAccount: s.incomeAccount,
    bankAccount: s.bankAccount,
    gatewayAccount: s.gatewayAccount,
  });
  const [g, setG] = useState({ merchantId: '', secret: '', mode: 'live', code: '' });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  return (
    <div className="stack" style={{ gap: 16 }}>
      <form
        className="ux-card support-form"
        aria-label="Set-up"
        onSubmit={(e) => {
          e.preventDefault();
          void write(saveProviderSetupAction, f);
        }}
      >
        <div className="ux-card-head">
          <h2>Your company in BookOne</h2>
          <span>It issues the invoices of your orders</span>
        </div>
        <div className="ux-card-body stack" style={{ gap: 12 }}>
          {s.companies.length === 0 ? (
            <p className="hub-notice warning">You need a company in BookOne that an owner of this partnership owns. Create one, then come back.</p>
          ) : (
            <div className="hub-grid">
              <SelectField id="s-company" label="Company" value={f.ownCompanyId} onChange={set('ownCompanyId')} disabled={!canEdit} options={s.companies} help={s.ownCompany ? (s.ownCompany.vat ? 'Registered for VAT: prices are plus VAT.' : 'Not registered for VAT.') : undefined} />
              <SelectField
                id="s-auto"
                label="Invoices"
                value={f.autoInvoice}
                onChange={set('autoInvoice')}
                disabled={!canEdit}
                options={[
                  { value: 'no', label: 'I post them from the order' },
                  { value: 'yes', label: 'Post them when an order is paid' },
                ]}
              />
            </div>
          )}
          <div className="hub-grid">
            <TextField id="s-income" label="Income account" value={f.incomeAccount} onChange={(e) => set('incomeAccount')(e.target.value)} disabled={!canEdit} maxLength={10} />
            <TextField id="s-bank" label="Account for bank transfers" value={f.bankAccount} onChange={(e) => set('bankAccount')(e.target.value)} disabled={!canEdit} maxLength={10} />
            <TextField id="s-gateway" label="Account for card payments" value={f.gatewayAccount} onChange={(e) => set('gatewayAccount')(e.target.value)} disabled={!canEdit} maxLength={10} />
          </div>
          <TextAreaField id="s-about" label="About you" value={f.about} onChange={(e) => set('about')(e.target.value)} disabled={!canEdit} rows={3} maxLength={1000} help="Companies read it on your listings." />
          <TextField id="s-membership" label="Professional registration (optional)" value={f.membership} onChange={(e) => set('membership')(e.target.value)} disabled={!canEdit} maxLength={120} placeholder="For example: a membership or licence number" />
          {canEdit ? (
            <div className="support-actions">
              <Button variant="primary" type="submit" disabled={busy || !f.ownCompanyId}>
                Save
              </Button>
            </div>
          ) : (
            <p className="muted-line">An owner or admin, with two-factor sign-in on, changes this.</p>
          )}
        </div>
      </form>
      <LogoRow s={s} canEdit={canEdit} />
      <section className="ux-card support-form" aria-label="How customers pay you">
        <div className="ux-card-head">
          <h2>How customers pay you</h2>
          <span>One of the two is enough</span>
        </div>
        <div className="ux-card-body stack" style={{ gap: 12 }}>
          <div className="ux-row">
            <div className="ux-row-text">
              <strong>Bank transfer</strong>
              <span>{s.bankVerified ? 'To your verified bank account' : 'Add your bank account in Profile. BookOne checks it.'}</span>
            </div>
            {s.bankVerified ? (
              <Badge tone="success">Ready</Badge>
            ) : (
              <Link className="button secondary" href="/hub/profile?tab=bank">
                Add it
              </Link>
            )}
          </div>
          <div className="ux-row">
            <div className="ux-row-text">
              <strong>PayHere, your own merchant account</strong>
              <span>
                {s.gateway ? `Merchant ${s.gateway.merchantId}, secret ${s.gateway.secretTail}${s.gateway.sandbox ? ', test mode' : ''}` : 'Card and wallet payments go to you. An order is paid as soon as PayHere tells BookOne.'}
                {s.gatewayWaiting?.status === 'pending' ? ` Merchant ${s.gatewayWaiting.merchantId} waits for BookOne.` : ''}
                {s.gatewayWaiting?.status === 'rejected' ? ` Merchant ${s.gatewayWaiting.merchantId} was refused: ${s.gatewayWaiting.note ?? ''}` : ''}
              </span>
            </div>
            {s.gateway && canEdit ? (
              <Button variant="ghost" type="button" disabled={busy} onClick={() => void askConfirm({ title: 'Disconnect PayHere?', message: 'Customers can pay only by bank transfer then.', confirmLabel: 'Disconnect', tone: 'danger' }).then((ok) => (ok ? write(closeGatewayAction, { gatewayId: s.gateway!.id }) : undefined))}>
                Disconnect
              </Button>
            ) : null}
          </div>
          {canEdit && s.gatewayWaiting?.status !== 'pending' ? (
            <form
              className="stack"
              style={{ gap: 12 }}
              aria-label="Connect PayHere"
              onSubmit={(e) => {
                e.preventDefault();
                void write(connectGatewayAction, g, () => setG({ merchantId: '', secret: '', mode: 'live', code: '' }));
              }}
            >
              <div className="hub-grid">
                <TextField id="g-merchant" label="Merchant ID" value={g.merchantId} onChange={(e) => setG({ ...g, merchantId: e.target.value })} maxLength={40} autoComplete="off" />
                <TextField id="g-secret" label="Merchant secret" type="password" value={g.secret} onChange={(e) => setG({ ...g, secret: e.target.value })} maxLength={400} autoComplete="new-password" help="Kept encrypted. Nobody can read it back." />
                <SelectField
                  id="g-mode"
                  label="Account"
                  value={g.mode}
                  onChange={(mode) => setG({ ...g, mode })}
                  options={[
                    { value: 'live', label: 'Real payments' },
                    { value: 'sandbox', label: 'PayHere test account' },
                  ]}
                />
                <TextField id="g-code" label="Code from your authenticator app" inputMode="numeric" autoComplete="one-time-code" value={g.code} onChange={(e) => setG({ ...g, code: e.target.value })} maxLength={20} />
              </div>
              <div className="support-actions">
                <Button variant="secondary" type="submit" disabled={busy || !g.merchantId.trim() || !g.secret.trim() || !g.code.trim()}>
                  {s.gateway ? 'Replace it' : 'Connect'}
                </Button>
              </div>
            </form>
          ) : null}
        </div>
      </section>
    </div>
  );
}

/** Partner Hub → Payouts → Fee statements: BookOne's monthly bill for marketplace orders (design 12.8). */
export function FeeStatements({ rows, soFar, howToPay, base = '/hub/payouts/fees', showPartner = false }: { rows: FeeStatement[]; soFar: string; howToPay: string; base?: string; showPartner?: boolean }) {
  return (
    <section className="ux-card" aria-label="Marketplace fees">
      <div className="ux-card-head">
        <h2>Marketplace fees</h2>
        <span>{Number(soFar) > 0 ? `So far for the next statement: ${formatPriceText(soFar)} before VAT` : `One statement a month, for what customers paid ${showPartner ? 'providers' : 'you'}`}</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 12 }}>
        {rows.length === 0 ? (
          <p className="muted-line">None yet.</p>
        ) : (
          <PagedTable
            head={
              <tr>
                <th>Statement</th>
                <th>Month</th>
                <th>Due</th>
                <th className="th-num">Total</th>
                <th className="th-num">To pay</th>
                <th>Status</th>
              </tr>
            }
            rows={rows.map((s) => (
              <tr key={s.id}>
                <td className="billing-nowrap">
                  <Link href={`${base}/${s.id}`}>{s.documentNumber}</Link>
                  {showPartner ? <div className="muted-line">{s.partnerName}</div> : null}
                </td>
                <td>{month(s.month)}</td>
                <td className="billing-nowrap">{longDate(s.dueDate)}</td>
                <td className="td-num billing-nowrap">{formatPriceText(s.total)}</td>
                <td className="td-num billing-nowrap">{formatPriceText(s.balance)}</td>
                <td>
                  <Badge tone={s.daysOverdue > 0 ? 'danger' : (FEE_STATUS[s.status]?.tone ?? 'neutral')}>{s.daysOverdue > 0 ? `${s.daysOverdue} days late` : FEE_STATUS[s.status]?.label}</Badge>
                </td>
              </tr>
            ))}
          />
        )}
        {rows.some((r) => r.status === 'open') && howToPay ? (
          <div>
            <h3 className="billing-invoice-subtitle">How to pay</h3>
            <p className="billing-how-to-pay">{howToPay}</p>
            <p className="ux-muted">Quote the statement number as the reference.</p>
          </div>
        ) : null}
      </div>
    </section>
  );
}
