'use client';

import { useMemo, useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ECOMMERCE_SCREENS, ecommercePath, type EcommerceScreen } from '@/lib/ecommerce-routes';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { FormFooter, FormShell } from '@/components/ui/form-shell';
import { SelectField } from '@/components/ui/select-field';
import { SearchField, TextField } from '@/components/ui/text-field';
import { withFormPending } from '@/components/ui/form-busy';
import { CommercePaymentsCard, type CommercePaymentSettingsView } from '@/components/commerce/commerce-payments-card';
import { CommerceFulfilmentCard } from '@/components/commerce/commerce-fulfilment-card';
import {
  CommerceChannelCatalog,
  CommerceChannelSettingsCard,
  SampleCatalogCard,
  type ChannelCatalogView,
} from '@/components/commerce/commerce-channel-catalog';
import { CommercePrices, type PricesView } from '@/components/commerce/commerce-prices';
import {
  CommerceApiLogCard,
  CommerceReservationsCard,
  CommerceWebhooksCard,
  type ApiCallView,
  type ReservationView,
  type WebhookView,
} from '@/components/commerce/commerce-developer-extras';
import { CommerceWebOrders, nextStepFor, type WebOrderView } from '@/components/commerce/commerce-web-orders';
import { LOCATION_TYPE_LABELS, isFleetLocationType } from '@/lib/rental-locations';
import {
  applyCommerceMappingFromForm,
  applyCommerceMappingProposalFromForm,
  createCommerceConnectionFromForm,
  issueCommerceCredentialFromForm,
  previewCommerceMappingFromForm,
  previewCommercePublishFromForm,
  publishCommerceStockFromForm,
  queueCommercePublishFromForm,
  rejectCommerceMappingProposalFromForm,
  retryCommerceReviewFromForm,
  revokeCommerceCredentialFromForm,
  rotateCommerceCredentialFromForm,
  testCommerceConnectionFromForm,
  updateCommerceConnectionFromForm,
} from '@/app/actions/commerce';

type Tab = 'overview' | 'orders' | 'mapping' | 'prices' | 'payments' | 'settings' | 'developer' | 'activity';
const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'orders', label: 'Orders' },
  { id: 'mapping', label: 'Products' },
  { id: 'prices', label: 'Prices' },
  { id: 'payments', label: 'Payments' },
  { id: 'settings', label: 'Settings' },
  { id: 'developer', label: 'Developer' },
  { id: 'activity', label: 'Activity' },
];

const SCOPE_OPTIONS = [
  { value: 'catalog', label: 'Catalog', help: 'Read BookOne products.' },
  { value: 'inventory', label: 'Inventory', help: 'Read and publish stock.' },
  { value: 'order', label: 'Orders', help: 'Submit paid store orders.' },
  { value: 'lifecycle', label: 'Lifecycle', help: 'Paid, cancelled, fulfilled and refund events.' },
] as const;

type CredentialView = {
  id: string;
  prefix: string;
  scopes: string[];
  status: string;
  lastUsedAt: string | null;
  createdAt: string;
  expiresAt: string | null;
  secret: string | null;
};

type MappingView = {
  id: string;
  sku: string;
  bookoneProductId: string;
  bookoneName: string | null;
  externalProductId: string;
  externalVariantId: string;
  status: string;
};

type ReviewView = {
  id: string;
  externalId: string;
  status: string;
  reviewReason: string | null;
  createdAt: string;
};

type ConnectionView = {
  id: string;
  name: string;
  kind: string;
  environment: string;
  postingMode: string;
  inboundPaused: boolean;
  outboundPaused: boolean;
  currency: string;
  locationId: string | null;
  mappingCount: number;
  reviewCount: number;
  lastCatalog: string | null;
  lastStock: string | null;
  lastOrder: string | null;
  credentials: CredentialView[];
  mappings: MappingView[];
  reviews: ReviewView[];
  activity: Array<{ id: string; action: string; entity: string; createdAt: string }>;
  proposals: Array<{
    id: string;
    status: string;
    origin: string;
    items: Array<{ sku: string; kind: string; reason: string; bookoneName: string | null; origin: string }>;
  }>;
  publishClaims: Array<{ id: string; sku: string; status: string; issue: string | null }>;
  paymentSettings: CommercePaymentSettingsView;
  webOrders: WebOrderView[];
  channelCatalog: ChannelCatalogView | null;
  prices: PricesView;
  webhooks: WebhookView[];
  reservations: ReservationView[];
  apiCalls: ApiCallView[];
};

const ACTION_LABELS: Record<string, string> = {
  'connection.create': 'Created connection',
  'connection.update': 'Updated connection',
  'credential.issue': 'Issued key',
  'credential.rotate': 'Rotated key',
  'credential.revoke': 'Revoked key',
  'mapping.apply': 'Applied mapping',
  'mapping.propose': 'Proposed mapping',
  'mapping.reject': 'Rejected mapping proposal',
  'catalog.queue': 'Sent products from BookOne to the website',
  'connection.price_list': 'Changed the price list',
  'connection.settings': 'Changed store settings',
  'connection.couriers': 'Changed couriers',
  'webhook.create': 'Added a webhook',
  'webhook.delete': 'Removed a webhook',
  'catalog.publish': 'Published products',
  'catalog.unpublish': 'Unpublished products',
  'stock.publish': 'Published stock',
  'order.retry': 'Retried review order',
  'connection.payments': 'Changed payment accounts',
  'order.unsettled': 'Paid order left unpaid (payment account not set)',
};

const ENTITY_LABELS: Record<string, string> = {
  inventory: 'Stock',
  credential: 'API key',
  connection: 'Store',
  mapping: 'Product mapping',
  order: 'Order',
};

function kindLabel(kind: string) {
  return kind === 'woocommerce' ? 'WooCommerce' : kind === 'bookone_site' ? 'BookOne website' : 'Custom website';
}

function modeLabel(mode: string) {
  return mode === 'posting' ? 'Posting' : 'Preview';
}

function formatWhen(value: string | null | undefined) {
  if (!value) return 'Not yet reported';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Colombo',
  }).format(date);
}

function mappingSignature(data: FormData) {
  return JSON.stringify(
    ['connectionId', 'bookoneProductId', 'sku', 'externalProductId', 'externalVariantId'].map(
      (name) => String(data.get(name) ?? ''),
    ),
  );
}

function locationReason(locationType: string) {
  const label = LOCATION_TYPE_LABELS[locationType] ?? locationType;
  if (isFleetLocationType(locationType)) {
    return `${label} is a rental fleet bay. Online store stock uses a shop or warehouse.`;
  }
  return label;
}

export function CompanyCommerce(props: {
  /** E-commerce menu (v2.66.0): which screen this is; it shows only that screen's tabs. */
  screen: EcommerceScreen;
  canWrite: boolean;
  /** QA-1126-06: connections need Inventory; say so before the Owner fills the form. */
  inventoryOff?: boolean;
  saved: boolean;
  saveError: string | null;
  publishedCount: number | null;
  productsError: string | null;
  initialTab: Tab;
  initialConnectionId: string;
  apiBase: string;
  locations: Array<{ id: string; name: string; locationType: string }>;
  products: Array<{ id: string; sku: string; name: string }>;
  connections: ConnectionView[];
  paymentAccounts: Array<{ code: string; name: string }>;
  initialOrderId?: string;
}) {
  const router = useRouter();
  const screenDef = ECOMMERCE_SCREENS[props.screen];
  const screenTabs = TABS.filter((t) => screenDef.tabs.includes(t.id));
  /** Only Channels has two parts; a one-part screen has no tab strip and its panel is plain content. */
  const multiTab = screenTabs.length > 1;
  const [tab, setTab] = useState<Tab>(props.initialTab);
  const [previewing, setPreviewing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [kind, setKind] = useState('woocommerce');
  const [environment, setEnvironment] = useState('sandbox');
  const [locationId, setLocationId] = useState('');
  const [selectedId, setSelectedId] = useState(props.initialConnectionId || props.connections[0]?.id || '');
  const [productId, setProductId] = useState('');
  const [sku, setSku] = useState('');
  const [externalProductId, setExternalProductId] = useState('');
  const [externalVariantId, setExternalVariantId] = useState('');
  const [mapQuery, setMapQuery] = useState('');
  const [activityQuery, setActivityQuery] = useState('');
  const [issued, setIssued] = useState<{
    token: string;
    prefix: string;
    previousExpiresAt?: string | null;
    rotatedFromPrefix?: string | null;
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copyFeedback, setCopyFeedback] = useState('');
  const [mappingPreview, setMappingPreview] = useState<{
    signature: string;
    items: Array<{ sku: string; bookoneName: string | null; issue: string | null }>;
  } | null>(null);
  const [publishPreview, setPublishPreview] = useState<
    Array<{ bookoneProductId: string; sku: string; name: string | null; kind: string; reason: string }>
  >([]);
  const [confirmPosting, setConfirmPosting] = useState(false);
  const [revokeId, setRevokeId] = useState<string | null>(null);
  const [draftPosting, setDraftPosting] = useState<string | null>(null);
  const [locationDraft, setLocationDraft] = useState<string | null>(null);
  const selected = useMemo(
    () => props.connections.find((c) => c.id === selectedId) ?? props.connections[0] ?? null,
    [props.connections, selectedId],
  );
  const postingMode = draftPosting ?? selected?.postingMode ?? 'preview';
  const selectedProduct = props.products.find((p) => p.id === productId);
  const selectedLocation = props.locations.find((l) => l.id === (locationDraft ?? selected?.locationId ?? ''));
  const locationName = selectedLocation?.name ?? 'Not chosen';
  const fleetLocation = Boolean(selectedLocation && isFleetLocationType(selectedLocation.locationType));
  const signature = JSON.stringify([selected?.id ?? '', productId, sku, externalProductId, externalVariantId]);
  const preview = mappingPreview?.signature === signature ? mappingPreview.items : [];
  const empty = props.connections.length === 0;
  const mappingReturn = ecommercePath('mapping', { connection: selected?.id });

  function syncUrl(nextTab: Tab, nextId: string) {
    if (typeof window === 'undefined') return;
    window.history.replaceState(null, '', ecommercePath(nextTab, { connection: nextId }));
  }

  function changeTab(next: Tab) {
    // A tab of another screen (e.g. the overview's next step) opens that screen.
    if (!screenDef.tabs.includes(next)) {
      router.push(ecommercePath(next, { connection: selected?.id ?? selectedId }));
      return;
    }
    setTab(next);
    syncUrl(next, selected?.id ?? selectedId);
  }

  function openCreate() {
    setCreating(true);
    if (screenDef.tabs.includes('overview')) setTab('overview');
    setActionError(null);
  }

  function selectConnection(id: string) {
    setSelectedId(id);
    setCreating(false);
    setMappingPreview(null);
    setProductId('');
    setSku('');
    setExternalProductId('');
    setExternalVariantId('');
    setMapQuery('');
    setActivityQuery('');
    setCopyFeedback('');
    setIssued(null);
    setActionError(null);
    setDraftPosting(null);
    setLocationDraft(null);
    syncUrl(tab, id);
  }

  function pickProduct(id: string) {
    setProductId(id);
    const next = props.products.find((p) => p.id === id);
    setSku(next?.sku ?? '');
  }

  async function onIssue(formData: FormData) {
    setActionError(null);
    const result = await withFormPending(() => issueCommerceCredentialFromForm(formData));
    if (result.ok) setIssued({ token: result.token, prefix: result.prefix });
    else setActionError(result.error);
  }

  async function onRotate(formData: FormData) {
    setActionError(null);
    const result = await withFormPending(() => rotateCommerceCredentialFromForm(formData));
    if (result.ok) {
      setIssued({
        token: result.token,
        prefix: result.prefix,
        previousExpiresAt: result.previousExpiresAt,
        rotatedFromPrefix: result.rotatedFromPrefix,
      });
    } else setActionError(result.error);
  }

  async function onPreviewMapping(formData: FormData) {
    setActionError(null);
    setMappingPreview(null);
    const result = await withFormPending(() => previewCommerceMappingFromForm(formData));
    if (result.ok) setMappingPreview({ signature: mappingSignature(formData), items: result.items });
    else setActionError(result.error);
  }

  async function onApplyMapping(formData: FormData) {
    if (mappingSignature(formData) !== mappingPreview?.signature || !preview.length || preview.some((row) => row.issue)) {
      setActionError('Preview the current mapping before applying it.');
      return;
    }
    setActionError(null);
    await withFormPending(() => applyCommerceMappingFromForm(formData));
    setMappingPreview(null);
  }

  async function copyText(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopyFeedback(`${label} copied.`);
    } catch {
      setCopyFeedback(`Could not copy ${label.toLowerCase()}. Select the value and copy it manually.`);
    }
  }

  const filteredMappings = (selected?.mappings ?? []).filter((row) => {
    const q = mapQuery.trim().toLowerCase();
    if (!q) return true;
    return [row.sku, row.bookoneName, row.externalProductId, row.externalVariantId, row.status]
      .join(' ')
      .toLowerCase()
      .includes(q);
  });
  const filteredActivity = (selected?.activity ?? []).filter((row) => {
    const q = activityQuery.trim().toLowerCase();
    if (!q) return true;
    return `${ACTION_LABELS[row.action] ?? row.action} ${row.entity} ${selected?.name ?? ''}`.toLowerCase().includes(q);
  });

  const hasActiveKey = Boolean(selected?.credentials.some((c) => c.status === 'active'));
  const openOrders = (selected?.webOrders ?? []).filter((o) => nextStepFor(o, selected?.kind === 'bookone_site') !== '—').length;
  const keyUsed = Boolean(selected?.credentials.some((c) => c.lastUsedAt));
  const mapped = (selected?.mappingCount ?? 0) > 0;
  const stockPublished = mapped && Boolean(selected?.lastStock);

  const nextAction = (() => {
    if (!selected) return null;
    if (fleetLocation) {
      return {
        title: 'Choose a shop or warehouse',
        detail: `${locationName} cannot hold online store stock. Save a branch or warehouse on this store.`,
        tab: 'settings' as Tab,
        label: 'Open Channels',
      };
    }
    // A BookOne website (R2b) talks to BookOne through the Storefront API and has no Commerce key.
    if (!hasActiveKey && selected.kind !== 'bookone_site') {
      return {
        title: 'Connect your website',
        detail:
          selected.kind === 'woocommerce'
            ? 'Create a key under Developer and paste it into the BookOne Commerce plugin on your WooCommerce site.'
            : 'Create a key under Developer and give it to whoever runs your website, to keep on the website server.',
        tab: 'developer' as Tab,
        label: 'Open Developer API',
      };
    }
    if (!keyUsed) {
      return {
        title: 'Test the key',
        detail: 'Use Test connection under Developer to check your website can sign in with the key.',
        tab: 'developer' as Tab,
        label: 'Open Developer API',
      };
    }
    if (!mapped) {
      return {
        title: 'Map products and test sync',
        detail: 'Link your website products to BookOne products: choose, preview, then apply. Nothing changes on the website yet.',
        tab: 'mapping' as Tab,
        label: 'Open Online catalogue',
      };
    }
    if (!stockPublished) {
      return {
        title: 'Publish BookOne stock',
        detail: `Send the stock BookOne has at ${locationName} for your linked products to the website.`,
        tab: 'mapping' as Tab,
        label: 'Open Online catalogue',
      };
    }
    return {
      title: 'Verify stock and orders',
      detail: 'Place a test order on your website and check it arrives under Orders with the right items and total.',
      tab: 'orders' as Tab,
      label: 'Open Online orders',
    };
  })();

  function tabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const nextIndex =
      event.key === 'ArrowRight'
        ? (index + 1) % screenTabs.length
        : event.key === 'ArrowLeft'
          ? (index + screenTabs.length - 1) % screenTabs.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? screenTabs.length - 1
              : null;
    if (nextIndex === null) return;
    event.preventDefault();
    const next = screenTabs[nextIndex]!.id;
    changeTab(next);
    document.getElementById(`commerce-tab-${next}`)?.focus();
  }

  return (
    <div className="workspace party-workspace commerce-workspace commerce-v2">
      <FormShell
        backHref={props.screen === 'overview' ? '/dashboard' : '/ecommerce'}
        backParent={props.screen === 'overview' ? 'Dashboard' : 'E-commerce'}
        size="wide"
        fillViewport
      >
        {creating ? (
          <form action={createCommerceConnectionFromForm} className="commerce-create-view">
            <input type="hidden" name="tab" value="developer" />
            <header className="commerce-page-head">
              <h1 className="commerce-page-title">Create a connection</h1>
              <p className="commerce-page-lead">
                Name the store, choose WooCommerce or a custom website, and pick a shop or warehouse for stock.
              </p>
            </header>
            {actionError ? (
              <p className="form-error" role="alert">
                {actionError}
              </p>
            ) : null}
            {props.inventoryOff ? (
              <p className="form-error" role="status">
                Store connections sell BookOne stock, so they need Inventory. Inventory is not part of this
                company&apos;s plan yet; upgrade to Growth or Pro before creating a connection.
              </p>
            ) : null}
            <fieldset className="commerce-fields">
              <legend className="visually-hidden">Connection details</legend>
              <div className="field-full">
                <TextField id="conn-name" name="name" label="Connection name" required />
              </div>
              <SelectField
                id="conn-kind"
                name="kind"
                label="Platform"
                value={kind}
                onChange={setKind}
                options={[
                  { value: 'woocommerce', label: 'WooCommerce' },
                  { value: 'custom_website', label: 'Custom website' },
                ]}
              />
              <SelectField
                id="conn-env"
                name="environment"
                label="Environment"
                value={environment}
                onChange={setEnvironment}
                options={[
                  { value: 'sandbox', label: 'Sandbox' },
                  { value: 'live', label: 'Live' },
                ]}
                help="Start in sandbox. Live is for a real store after mapping and a paid last-unit check."
              />
              <SelectField
                id="conn-location"
                name="locationId"
                label="Stock location"
                value={locationId}
                onChange={setLocationId}
                options={[
                  { value: '', label: 'Choose a stock location' },
                  ...props.locations.map((l) => ({
                    value: l.id,
                    label: l.name,
                    disabled: isFleetLocationType(l.locationType),
                    description: locationReason(l.locationType),
                  })),
                ]}
                emptyReason="Add a company location first."
                help="Required. Choose a shop or warehouse. BookOne does not preselect one."
                required
              />
              <SelectField
                id="conn-currency"
                name="currency"
                label="Currency"
                value="LKR"
                onChange={() => undefined}
                options={[{ value: 'LKR', label: 'LKR' }]}
                help="This company posts store orders in LKR."
              />
            </fieldset>
            <FormFooter>
              <Button
                type="button"
                onClick={() => {
                  setCreating(false);
                  setActionError(null);
                }}
              >
                Cancel
              </Button>
              <Button variant="primary" type="submit" disabled={!props.canWrite}>
                Create connection
              </Button>
            </FormFooter>
          </form>
        ) : (
          <>
            <header className="commerce-page-head">
              <div className="commerce-title-row">
                <div>
                  <h1 className="commerce-page-title">{screenDef.title}</h1>
                  <p className="commerce-page-lead">
                    {screenDef.lead}{' '}
                    <a href="/docs/developers" target="_blank" rel="noopener noreferrer">
                      Developers &amp; Integrations
                    </a>
                  </p>
                </div>
                <div className="commerce-head-actions">
                  {props.canWrite && !empty ? (
                    <Button type="button" onClick={openCreate}>
                      New connection
                    </Button>
                  ) : null}
                </div>
              </div>
              {selected ? (
                <div className="commerce-store-bar">
                  <SelectField
                    id="commerce-store"
                    label="Store"
                    value={selected.id}
                    onChange={selectConnection}
                    options={props.connections.map((row) => ({
                      value: row.id,
                      label: row.name,
                      description: `${kindLabel(row.kind)} · ${row.environment} · ${modeLabel(row.postingMode)}`,
                    }))}
                  />
                  <div className="commerce-store-meta">
                    <p className="commerce-status-line">
                      <Badge tone={selected.environment === 'live' ? 'success' : 'neutral'}>
                        {selected.environment === 'live' ? 'Live store' : 'Test store'}
                      </Badge>
                      <span>
                        {kindLabel(selected.kind)} ·{' '}
                        {selected.kind === 'bookone_site'
                          ? `stock from ${locationName}`
                          : `${selected.postingMode === 'posting' ? 'paid orders become invoices automatically' : 'orders wait for your review'} · stock from ${locationName} · ${selected.mappingCount} product${selected.mappingCount === 1 ? '' : 's'} linked`}
                        {selected.reviewCount > 0 ? ` · ${selected.reviewCount} ${selected.kind === 'bookone_site' ? 'to confirm or check' : 'to review'}` : ''}
                        {selected.inboundPaused ? ' · new orders paused' : ''}
                        {selected.outboundPaused ? ' · stock updates paused' : ''}
                      </span>
                    </p>
                    {fleetLocation ? (
                      <p className="form-error">{locationName} cannot hold online stock. Choose a shop or warehouse in Settings.</p>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </header>
            {props.saved ? (
              <p className="form-success" role="status">
                {props.publishedCount && props.publishedCount > 0
                  ? `Published ${props.publishedCount} BookOne variant${props.publishedCount === 1 ? '' : 's'} at ${locationName}.`
                  : 'Changes saved.'}
              </p>
            ) : null}
            {props.saveError ? (
              <p className="form-error" role="alert">
                {props.saveError}
              </p>
            ) : null}
            {actionError ? (
              <p className="form-error" role="alert">
                {actionError}
              </p>
            ) : null}

            {issued ? (
              <ConfirmDialog
                open
                title="Copy your Commerce key"
                confirmLabel="I have copied this key"
                cancelLabel="Close"
                tone="primary"
                onConfirm={() => {
                  setIssued(null);
                  setCopyFeedback('');
                }}
                onCancel={() => {
                  setIssued(null);
                  setCopyFeedback('');
                }}
              >
                <p>
                  Copy this key now. BookOne will not show it again. Prefix <strong>{issued.prefix}</strong>
                </p>
                {selected?.kind === 'woocommerce' ? (
                  <p className="field-help">
                    Paste it into the BookOne Commerce WooCommerce plugin. Issuing a key does not mean the store is connected.
                  </p>
                ) : (
                  <p className="field-help">
                    Store this key on your website server. Never put it in a theme file. Issuing a key does not mean the store is
                    connected.
                  </p>
                )}
                {issued.previousExpiresAt ? (
                  <p className="field-help">
                    Previous key {issued.rotatedFromPrefix} stays valid until {formatWhen(issued.previousExpiresAt)}.
                  </p>
                ) : null}
                <TextField id="issued-token" label="Commerce key" name="issuedToken" defaultValue={issued.token} readOnly />
                <Button type="button" onClick={() => void copyText(issued.token, 'Key')}>
                  Copy key
                </Button>
                <p className="field-help" role="status">
                  {copyFeedback}
                </p>
              </ConfirmDialog>
            ) : null}

            {empty ? (
              <section className="commerce-first-card">
                <h2 className="commerce-section-title">Connect your first store</h2>
                <ol className="commerce-steps">
                  <li>
                    <strong>Create a connection</strong>
                    <span>Name the store, choose WooCommerce or a custom website, and pick a stock location.</span>
                  </li>
                  <li>
                    <strong>Connect your website</strong>
                    <span>Create a key and paste it into the plugin or your website server, then test it.</span>
                  </li>
                  <li>
                    <strong>Map products and test sync</strong>
                    <span>Link your website products to BookOne products, then send BookOne stock to the website.</span>
                  </li>
                  <li>
                    <strong>Verify stock and orders</strong>
                    <span>Place a test order on your website and check it arrives here.</span>
                  </li>
                </ol>
                {props.canWrite ? (
                  <Button type="button" variant="primary" onClick={openCreate}>
                    New connection
                  </Button>
                ) : (
                  <p className="field-help">Ask an owner to add a store. You can view connections after they exist.</p>
                )}
              </section>
            ) : (
              <>
                {multiTab ? (
                <div className="party-tabs" role="tablist">
                  {screenTabs.map(({ id, label }, index) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      id={`commerce-tab-${id}`}
                      aria-controls={`commerce-panel-${id}`}
                      tabIndex={tab === id ? 0 : -1}
                      className={tab === id ? 'party-tab active' : 'party-tab'}
                      aria-selected={tab === id}
                      onClick={() => changeTab(id)}
                      onKeyDown={(event) => tabKeyDown(event, index)}
                    >
                      {label}
                      {id === 'orders' && openOrders > 0 ? (
                        <span className="ux-count" aria-label={`${openOrders} waiting`}>
                          {openOrders}
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
                ) : null}

                {tab === 'overview' && selected ? (
                  <div
                    className="party-tab-panel"
                    role={multiTab ? 'tabpanel' : undefined}
                    id="commerce-panel-overview"
                    aria-labelledby={multiTab ? 'commerce-tab-overview' : undefined}
                  >
                    <div className="commerce-panel-stack commerce-overview">
                      {openOrders > 0 ? (
                        <div className="ux-next-row is-warn">
                          <div>
                            <strong>
                              {openOrders} web order{openOrders === 1 ? ' is' : 's are'} waiting for you
                            </strong>
                            <span>Confirm, dispatch or mark them paid from Online orders.</span>
                          </div>
                          <Button type="button" variant="primary" onClick={() => changeTab('orders')}>
                            Open Online orders
                          </Button>
                        </div>
                      ) : null}
                      {!stockPublished && nextAction ? (
                        <section className="commerce-card commerce-setup">
                          <h2 className="commerce-section-title">Finish setting up</h2>
                          <ol className="ux-stages">
                            <li className="is-done">
                              <span>1</span> Create a connection
                            </li>
                            <li className={keyUsed ? 'is-done' : 'is-current'}>
                              <span>2</span> Connect your website
                            </li>
                            <li className={mapped ? 'is-done' : keyUsed ? 'is-current' : ''}>
                              <span>3</span> Map products and test sync
                            </li>
                            <li className={stockPublished ? 'is-done' : mapped ? 'is-current' : ''}>
                              <span>4</span> Verify stock and orders
                            </li>
                          </ol>
                          <div className="ux-next-row">
                            <div>
                              <strong>{nextAction.title}</strong>
                              <span>{nextAction.detail}</span>
                            </div>
                            {nextAction.label && tab !== nextAction.tab ? (
                              <Button type="button" variant={openOrders > 0 ? 'secondary' : 'primary'} onClick={() => changeTab(nextAction.tab)}>
                                {nextAction.label}
                              </Button>
                            ) : null}
                          </div>
                        </section>
                      ) : openOrders === 0 ? (
                        <div className="ux-next-row is-ok">
                          <div>
                            <strong>Your store is connected and up to date.</strong>
                            <span>New web orders show here and in Online orders as they arrive.</span>
                          </div>
                        </div>
                      ) : null}
                      <section className="commerce-card">
                        <h2 className="commerce-section-title">At a glance</h2>
                        <dl className="ux-statement commerce-glance">
                          <div>
                            <dt>Orders waiting for you </dt>
                            <dd>{openOrders}</dd>
                          </div>
                          <div>
                            <dt>Orders to review </dt>
                            <dd>{selected.reviewCount}</dd>
                          </div>
                          <div>
                            <dt>Orders received </dt>
                            <dd>{selected.webOrders.length}</dd>
                          </div>
                          <div>
                            <dt>Products linked </dt>
                            <dd>{selected.mappingCount}</dd>
                          </div>
                          <div>
                            <dt>Last order received </dt>
                            <dd>{formatWhen(selected.lastOrder)}</dd>
                          </div>
                          <div>
                            <dt>Last mapping change </dt>
                            <dd>{formatWhen(selected.lastCatalog)}</dd>
                          </div>
                          <div>
                            <dt>Stock last sent </dt>
                            <dd>{mapped ? formatWhen(selected.lastStock) : 'No products linked yet'}</dd>
                          </div>
                        </dl>
                      </section>
                      <p className="field-help">
                        How it works: your website reads products and stock from BookOne and sends orders back.{' '}
                        {selected.postingMode === 'posting'
                          ? 'Paid orders become invoices automatically.'
                          : 'Orders wait for you to review them.'}{' '}
                        Payments decides which account the money goes to.
                      </p>
                    </div>
                  </div>
                ) : null}

                {tab === 'orders' && selected ? (
                  <div
                    className="party-tab-panel"
                    role={multiTab ? 'tabpanel' : undefined}
                    id="commerce-panel-orders"
                    aria-labelledby={multiTab ? 'commerce-tab-orders' : undefined}
                  >
                    <CommerceWebOrders
                      key={`orders-${selected.id}`}
                      connectionId={selected.id}
                      canWrite={props.canWrite}
                      orders={selected.webOrders}
                      couriers={selected.paymentSettings.couriers ?? []}
                      initialOrderId={props.initialOrderId}
                      website={selected.kind === 'bookone_site'}
                    />
                  </div>
                ) : null}

                {tab === 'prices' && selected ? (
                  <div className="party-tab-panel" role={multiTab ? 'tabpanel' : undefined} id="commerce-panel-prices" aria-labelledby={multiTab ? 'commerce-tab-prices' : undefined}>
                    <CommercePrices key={`prices-${selected.id}`} connectionId={selected.id} canWrite={props.canWrite} data={selected.prices} />
                  </div>
                ) : null}

                {tab === 'payments' && selected ? (
                  <div
                    className="party-tab-panel"
                    role={multiTab ? 'tabpanel' : undefined}
                    id="commerce-panel-payments"
                    aria-labelledby={multiTab ? 'commerce-tab-payments' : undefined}
                  >
                    <CommercePaymentsCard
                        key={`payments-${selected.id}`}
                        connectionId={selected.id}
                        connectionName={selected.name}
                        canWrite={props.canWrite}
                        accounts={props.paymentAccounts}
                        settings={selected.paymentSettings}
                      />
                  </div>
                ) : null}

                {tab === 'settings' && selected ? (
                  <div
                    className="party-tab-panel"
                    role={multiTab ? 'tabpanel' : undefined}
                    id="commerce-panel-settings"
                    aria-labelledby={multiTab ? 'commerce-tab-settings' : undefined}
                  >
                    <div className="commerce-panel-stack">
                    <form action={updateCommerceConnectionFromForm} className="commerce-card">
                        <h2 className="commerce-section-title">Posting controls</h2>
                        <input type="hidden" name="connectionId" value={selected.id} />
                        <input type="hidden" name="tab" value="settings" />
                        <SelectField
                          id={`posting-location-${selected.id}`}
                          name="locationId"
                          disabled={!props.canWrite}
                          label="Stock location"
                          value={locationDraft ?? selected.locationId ?? ''}
                          onChange={setLocationDraft}
                          options={[
                            { value: '', label: 'Choose a stock location' },
                            ...props.locations.map((l) => ({
                              value: l.id,
                              label: l.name,
                              disabled: isFleetLocationType(l.locationType),
                              description: locationReason(l.locationType),
                            })),
                          ]}
                          help={
                            fleetLocation
                              ? locationReason(selectedLocation?.locationType ?? '')
                              : 'Online stock uses this shop or warehouse.'
                          }
                        />
                        <SelectField
                          id={`posting-mode-${selected.id}`}
                          name="postingMode"
                          disabled={!props.canWrite}
                          label="Incoming orders"
                          value={postingMode}
                          onChange={(value) => {
                            if (value === 'posting' && selected.postingMode !== 'posting') {
                              setConfirmPosting(true);
                              return;
                            }
                            setDraftPosting(value);
                          }}
                          options={[
                            { value: 'preview', label: 'Preview — review incoming orders before they are posted' },
                            { value: 'posting', label: 'Post supported paid orders' },
                          ]}
                          help="Review first is safest while testing. Post supported paid orders turns paid web orders into invoices automatically, into the accounts chosen under Payments."
                        />
                        <label className="party-check">
                          <input
                            type="checkbox"
                            name="inboundPaused"
                            disabled={!props.canWrite}
                            defaultChecked={selected.inboundPaused}
                          />{' '}
                          Stop taking new orders from the website
                        </label>
                        <label className="party-check">
                          <input
                            type="checkbox"
                            name="outboundPaused"
                            disabled={!props.canWrite}
                            defaultChecked={selected.outboundPaused}
                          />{' '}
                          Stop sending stock changes to the website
                        </label>
                        <Button type="submit" disabled={!props.canWrite}>
                          Save pauses and posting
                        </Button>
                      </form>
                    {selected.channelCatalog ? (
                      <CommerceChannelSettingsCard
                        key={`chan-${selected.id}`}
                        connectionId={selected.id}
                        canWrite={props.canWrite}
                        channel={selected.channelCatalog.channel}
                      />
                    ) : null}
                    <CommerceFulfilmentCard
                      key={`fulfil-${selected.id}`}
                      connectionId={selected.id}
                      canWrite={props.canWrite}
                      seenMethods={selected.paymentSettings.seenMethods}
                      holdMethods={selected.paymentSettings.commitStockMethods}
                      couriers={selected.paymentSettings.couriers ?? []}
                    />
                    </div>
                  </div>
                ) : null}

                {tab === 'developer' && selected?.kind === 'bookone_site' ? (
                  <div className="party-tab-panel" id="commerce-panel-developer">
                    <p className="ux-empty">
                      This channel is a BookOne website. It needs no API key; change it in{' '}
                      <a href="/ecommerce/websites">E-commerce → Websites</a>.
                    </p>
                  </div>
                ) : null}

                {tab === 'developer' && selected && selected.kind !== 'bookone_site' ? (
                  <div
                    className="party-tab-panel"
                    role={multiTab ? 'tabpanel' : undefined}
                    id="commerce-panel-developer"
                    aria-labelledby={multiTab ? 'commerce-tab-developer' : undefined}
                  >
                    <p className="field-help">
                      For whoever builds or runs your website. Issue a key, paste it into the plugin or your server, then
                      test it. The API reference is at{' '}
                      <a href="/docs/developers" target="_blank" rel="noopener noreferrer">
                        Developers &amp; Integrations
                      </a>
                      .
                    </p>
                    <section className="commerce-card">
                        <h2 className="commerce-section-title">API credentials</h2>
                        <p className="field-help">
                          Keys are shown once. They never appear in the page URL. Rotation keeps the current scopes.
                        </p>
                        <div className="commerce-copy-list">
                          <div className="commerce-copy-row">
                            <span>API endpoint</span>
                            <code>{props.apiBase}</code>
                            <Button type="button" onClick={() => void copyText(props.apiBase, 'Endpoint')}>
                              Copy endpoint
                            </Button>
                          </div>
                          <div className="commerce-copy-row">
                            <span>Connection ID</span>
                            <code>{selected.id}</code>
                            <Button type="button" onClick={() => void copyText(selected.id, 'Connection ID')}>
                              Copy connection ID
                            </Button>
                          </div>
                          <p className="field-help" role="status">
                            {issued ? '' : copyFeedback}
                          </p>
                        </div>
                        {selected.kind === 'woocommerce' ? (
                          <p className="field-help">
                            Install `bookone-commerce-1.2.0.zip`, turn HPOS on, then paste the endpoint and sandbox key.
                          </p>
                        ) : (
                          <p className="field-help">
                            Call this endpoint from your server with `Authorization: Bearer` and an Idempotency-Key on orders.
                          </p>
                        )}
                        <form action={props.canWrite ? onIssue : undefined}>
                          <input type="hidden" name="connectionId" value={selected.id} />
                          <input type="hidden" name="tab" value="developer" />
                          <fieldset className="commerce-scope-list">
                            <legend>Scopes for a new key</legend>
                            {SCOPE_OPTIONS.map((scope) => (
                              <label key={scope.value} className="party-check">
                                <input type="checkbox" name="scope" value={scope.value} defaultChecked /> {scope.label}
                                <span className="field-help">{scope.help}</span>
                              </label>
                            ))}
                          </fieldset>
                          <Button variant="primary" type="submit" disabled={!props.canWrite}>
                            Issue scoped key
                          </Button>
                        </form>
                        <form action={testCommerceConnectionFromForm} className="commerce-test-form">
                          <input type="hidden" name="connectionId" value={selected.id} />
                          <input type="hidden" name="tab" value="developer" />
                          <TextField
                            id={`test-token-${selected.id}`}
                            name="token"
                            label="Test a key (paste once)"
                            type="password"
                            autoComplete="new-password"
                            help="Confirms this key authenticates the selected store. It does not prove catalog or stock sync, and it does not enable live posting."
                          />
                          <Button type="submit">Test connection</Button>
                        </form>
                        <ul className="commerce-key-list">
                          {selected.credentials.length === 0 ? <li>No API keys have been issued.</li> : null}
                          {selected.credentials.map((cred) => (
                            <li key={cred.id}>
                              <span>
                                <strong>Key {cred.prefix}</strong>{' '}
                                <Badge tone={cred.status === 'active' ? 'success' : cred.status === 'rotated' ? 'warning' : 'neutral'}>
                                  {cred.status === 'active' ? 'Active' : cred.status === 'rotated' ? 'Being replaced' : 'Revoked'}
                                </Badge>{' '}
                                · {cred.scopes.join(', ')} · last used {cred.lastUsedAt ? formatWhen(cred.lastUsedAt) : 'never'}
                                {cred.expiresAt && cred.status === 'rotated'
                                  ? ` · overlap until ${formatWhen(cred.expiresAt)}`
                                  : ''}
                              </span>
                              {props.canWrite && cred.status === 'active' ? (
                                <span className="commerce-inline-actions">
                                  <form action={onRotate}>
                                    <input type="hidden" name="connectionId" value={selected.id} />
                                    <input type="hidden" name="credentialId" value={cred.id} />
                                    <input type="hidden" name="tab" value="developer" />
                                    <Button type="submit">Rotate</Button>
                                  </form>
                                  <Button type="button" onClick={() => setRevokeId(cred.id)}>
                                    Revoke
                                  </Button>
                                </span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </section>
                    {props.canWrite && selected.environment === 'sandbox' ? <SampleCatalogCard connectionId={selected.id} /> : null}
                    <CommerceWebhooksCard key={`hooks-${selected.id}`} connectionId={selected.id} canWrite={props.canWrite} webhooks={selected.webhooks} />
                    <CommerceReservationsCard reservations={selected.reservations} />
                    <CommerceApiLogCard calls={selected.apiCalls} />
                  </div>
                ) : null}

                {tab === 'mapping' ? (
                  <div
                    className="party-tab-panel"
                    role={multiTab ? 'tabpanel' : undefined}
                    id="commerce-panel-mapping"
                    aria-labelledby={multiTab ? 'commerce-tab-mapping' : undefined}
                  >
                    {!selected ? (
                      <section className="commerce-empty-panel">
                        <p className="field-help">
                          {props.canWrite
                            ? 'Add a store first. Mapping matches BookOne products to website SKUs.'
                            : 'No store is connected yet. Mapping appears after an owner adds one.'}
                        </p>
                        {props.canWrite ? (
                          <Button type="button" variant="primary" onClick={openCreate}>
                            New connection
                          </Button>
                        ) : null}
                      </section>
                    ) : (
                      <div key={`map-${selected.id}`} className="commerce-panel-stack">
                        {selected.channelCatalog ? (
                          <CommerceChannelCatalog connectionId={selected.id} canWrite={props.canWrite} data={selected.channelCatalog} />
                        ) : null}
                        {props.productsError ? (
                          <section className="commerce-empty-panel" role="alert">
                            <p>{props.productsError} Refresh this page to retry. Do not recreate products until the catalog loads.</p>
                            <Link className="button secondary" href={mappingReturn}>
                              Retry
                            </Link>
                          </section>
                        ) : null}
                        {!props.productsError && props.products.length === 0 ? (
                          <section className="commerce-empty-panel">
                            <h2 className="commerce-section-title">The BookOne catalog is empty</h2>
                            <p className="field-help">
                              Add a sellable BookOne product before mapping SKUs. Search appears after products exist.
                            </p>
                            <Link className="button primary" href={`/inventory/products?from=${encodeURIComponent(mappingReturn)}`}>
                              Open Products
                            </Link>
                          </section>
                        ) : null}
                        {selected.mappings.length > 0 ? (
                          <section className="commerce-card commerce-links">
                          <h2 className="commerce-section-title">
                            Linked to website products <span className="ux-muted">({selected.mappings.length})</span>
                          </h2>
                          <SearchField
                            id="map-search"
                            label="Search mappings"
                            value={mapQuery}
                            onChange={setMapQuery}
                            placeholder="SKU, BookOne name, store product"
                            showLabel
                          />
                        {filteredMappings.length ? (
                          <div className="commerce-table-scroll" tabIndex={0} role="region" aria-label="Product mappings">
                            <table className="commerce-table">
                              <thead>
                                <tr>
                                  <th>SKU</th>
                                  <th>BookOne product</th>
                                  <th>Website product</th>
                                  <th>Variant</th>
                                  <th>Status</th>
                                </tr>
                              </thead>
                              <tbody>
                                {filteredMappings.map((row) => (
                                  <tr key={row.id}>
                                    <td>{row.sku}</td>
                                    <td>{row.bookoneName ?? row.bookoneProductId}</td>
                                    <td title={row.externalProductId}>
                                      {row.externalProductId.length > 14 ? `${row.externalProductId.slice(0, 8)}…` : row.externalProductId}
                                    </td>
                                    <td>{row.externalVariantId || '—'}</td>
                                    <td>
                                      <Badge tone={row.status === 'mapped' || row.status === 'active' ? 'success' : 'warning'}>
                                        {row.status === 'mapped' || row.status === 'active' ? 'Linked' : row.status.replaceAll('_', ' ')}
                                      </Badge>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ) : (
                          <p className="field-help">No linked products match your search.</p>
                        )}
                          </section>
                        ) : !props.productsError && props.products.length > 0 ? (
                          <p className="field-help">Nothing mapped yet for this store. Preview a SKU, then apply it.</p>
                        ) : null}

                        {selected.proposals?.length ? (
                          <section className="commerce-card">
                            <h2 className="commerce-section-title">Agent mapping proposals</h2>
                            <p className="field-help">
                              Review suggested links. Apply stays in BookOne. Agents cannot change stock, prices, or posting.
                            </p>
                            {selected.proposals.map((proposal) => (
                              <div key={proposal.id} className="commerce-card">
                                <p>
                                  {proposal.origin === 'verified_store' ? 'Verified store data' : 'Agent-supplied'} ·{' '}
                                  {proposal.status}
                                </p>
                                <ul>
                                  {proposal.items.map((item, index) => (
                                    <li key={`${proposal.id}-${index}`}>
                                      {item.sku || 'No SKU'} · {item.bookoneName ?? 'Unmatched'} · {item.kind} · {item.reason}
                                    </li>
                                  ))}
                                </ul>
                                {props.canWrite ? (
                                  <FormFooter>
                                    <form action={applyCommerceMappingProposalFromForm}>
                                      <input type="hidden" name="connectionId" value={selected.id} />
                                      <input type="hidden" name="proposalId" value={proposal.id} />
                                      <input type="hidden" name="tab" value="mapping" />
                                      <Button variant="primary" type="submit">
                                        Apply proposal
                                      </Button>
                                    </form>
                                    <form action={rejectCommerceMappingProposalFromForm}>
                                      <input type="hidden" name="connectionId" value={selected.id} />
                                      <input type="hidden" name="proposalId" value={proposal.id} />
                                      <input type="hidden" name="tab" value="mapping" />
                                      <Button type="submit">Reject proposal</Button>
                                    </form>
                                  </FormFooter>
                                ) : null}
                              </div>
                            ))}
                          </section>
                        ) : null}

                        {props.canWrite && props.products.length > 0 ? (
                          <form action={onPreviewMapping} className="commerce-map-form">
                            <input type="hidden" name="connectionId" value={selected.id} />
                            <input type="hidden" name="tab" value="mapping" />
                            <fieldset className="commerce-fields">
                              <legend className="commerce-section-title">Link existing products</legend>
                              <SelectField
                                id={`map-product-${selected.id}`}
                                name="bookoneProductId"
                                label="BookOne product"
                                value={productId}
                                onChange={pickProduct}
                                searchable={false}
                                options={[
                                  { value: '', label: 'Choose a product' },
                                  ...props.products.map((p) => ({ value: p.id, label: `${p.sku} · ${p.name}` })),
                                ]}
                                emptyReason="Add a sellable product first."
                              />
                              <TextField
                                key={`sku-${productId}`}
                                id="map-sku"
                                name="sku"
                                label="SKU"
                                value={sku}
                                onChange={(e) => setSku(e.target.value)}
                                help={
                                  selectedProduct
                                    ? `Derived from ${selectedProduct.name}. Recalculated when the product changes.`
                                    : undefined
                                }
                              />
                              <TextField
                                id="map-ext"
                                name="externalProductId"
                                label="Store product ID"
                                value={externalProductId}
                                onChange={(event) => setExternalProductId(event.target.value)}
                                required
                              />
                              <TextField
                                id="map-var"
                                name="externalVariantId"
                                label="Store variant ID"
                                value={externalVariantId}
                                onChange={(event) => setExternalVariantId(event.target.value)}
                              />
                              <FormFooter>
                                {/* Called directly (not as the form action) so a stuck form transition cannot keep Apply busy; Enter still submits the form. */}
                                <Button
                                  type="button"
                                  disabled={!productId || previewing}
                                  aria-busy={previewing || undefined}
                                  onClick={(event) => {
                                    const form = event.currentTarget.form;
                                    if (!form) return;
                                    setPreviewing(true);
                                    void onPreviewMapping(new FormData(form)).finally(() => setPreviewing(false));
                                  }}
                                >
                                  Preview mapping
                                </Button>
                                <Button
                                  variant="primary"
                                  type="submit"
                                  formAction={onApplyMapping}
                                  disabled={!props.canWrite || preview.length === 0 || preview.some((row) => row.issue)}
                                >
                                  Apply mapping
                                </Button>
                              </FormFooter>
                            </fieldset>
                          </form>
                        ) : null}
                        {preview.length ? (
                          <div className="commerce-card" role="status">
                            <h2 className="commerce-section-title">Mapping preview</h2>
                            <ul>
                              {preview.map((row) => (
                                <li key={`${row.sku}-${row.bookoneName}`}>
                                  {row.sku} · {row.bookoneName ?? 'Unknown product'}
                                  {row.issue ? ` · ${row.issue}` : ' · ready to apply'}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : props.canWrite && props.products.length > 0 ? (
                          <p className="field-help">Preview first to check the link, then apply it.</p>
                        ) : null}
                        <form action={props.canWrite ? publishCommerceStockFromForm : undefined} className="commerce-publish">
                          <input type="hidden" name="connectionId" value={selected.id} />
                          <input type="hidden" name="tab" value="mapping" />
                          <Button
                            type="submit"
                            disabled={
                              !props.canWrite || selected.mappingCount === 0 || selected.outboundPaused || fleetLocation
                            }
                          >
                            Publish BookOne stock
                          </Button>
                          <p className="field-help">
                            {selected.mappingCount === 0
                              ? 'Link at least one product first. There is no stock to send yet.'
                              : fleetLocation
                                ? `Choose a shop or warehouse. ${locationName} cannot receive online stock.`
                                : `Sends the stock BookOne has at ${locationName} for every linked product. The website updates when it next checks in.`}
                          </p>
                        </form>

                        {props.canWrite && props.products.length > 0 ? (
                          <form
                            action={async (data) => {
                              const result = await previewCommercePublishFromForm(data);
                              if (!result.ok) {
                                setActionError(result.error);
                                setPublishPreview([]);
                                return;
                              }
                              setActionError(null);
                              setPublishPreview(result.items);
                            }}
                            className="commerce-map-form"
                          >
                            <input type="hidden" name="connectionId" value={selected.id} />
                            <input type="hidden" name="tab" value="mapping" />
                            <fieldset className="commerce-fields">
                              <legend className="commerce-section-title">Publish from BookOne</legend>
                              <p className="field-help">
                                For a website that does not list these products yet. BookOne offers them to the website; on
                                WooCommerce they arrive as drafts for you to check and publish.
                              </p>
                              <div className="commerce-table-scroll" tabIndex={0} role="region" aria-label="Products to publish">
                                <table className="commerce-table">
                                  <thead>
                                    <tr>
                                      <th>Publish</th>
                                      <th>SKU</th>
                                      <th>BookOne</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {props.products.map((p) => (
                                      <tr key={p.id}>
                                        <td>
                                          <input type="checkbox" name="publishProductId" value={p.id} />
                                        </td>
                                        <td>{p.sku}</td>
                                        <td>{p.name}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                              <FormFooter>
                                <Button type="submit">Preview publish</Button>
                                <Button variant="primary" type="submit" formAction={queueCommercePublishFromForm} disabled={!props.canWrite}>
                                  Queue publish
                                </Button>
                              </FormFooter>
                            </fieldset>
                          </form>
                        ) : null}
                        {publishPreview.length ? (
                          <div className="commerce-card" role="status">
                            <h2 className="commerce-section-title">Publish preview</h2>
                            <ul>
                              {publishPreview.map((row) => (
                                <li key={row.bookoneProductId}>
                                  {row.sku || row.bookoneProductId} · {row.name ?? 'Unknown'} · {row.kind} · {row.reason}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                        {selected.publishClaims?.length ? (
                          <p className="field-help">
                            Sent to the website: {selected.publishClaims.map((c) => `${c.sku} (${c.status === 'acknowledged' ? 'received' : 'waiting for the website'})`).join(', ')}.
                          </p>
                        ) : null}
                      </div>
                    )}
                  </div>
                ) : null}

                {tab === 'activity' ? (
                  <div
                    className="party-tab-panel"
                    role={multiTab ? 'tabpanel' : undefined}
                    id="commerce-panel-activity"
                    aria-labelledby={multiTab ? 'commerce-tab-activity' : undefined}
                  >
                    {!selected ? (
                      <section className="commerce-empty-panel">
                        <p className="field-help">
                          {props.canWrite
                            ? 'Activity lists review items and store events after a connection exists.'
                            : 'No store activity yet. An owner can add a connection first.'}
                        </p>
                        {props.canWrite ? (
                          <Button type="button" variant="primary" onClick={openCreate}>
                            New connection
                          </Button>
                        ) : null}
                      </section>
                    ) : (
                      <div key={`act-${selected.id}`} className="commerce-panel-stack">
                        <section>
                          <h2 className="commerce-section-title">Audit trail</h2>
                          {selected.activity.length > 5 ? (
                            <SearchField
                              id="activity-search"
                              label="Search activity"
                              value={activityQuery}
                              onChange={setActivityQuery}
                              placeholder="Action, record or store"
                              showLabel
                            />
                          ) : null}
                          {filteredActivity.length === 0 ? (
                            <p className="field-help">
                              {activityQuery.trim() && selected.activity.length
                                ? 'No activity matches your search.'
                                : 'No commerce activity yet.'}
                            </p>
                          ) : (
                            <div className="commerce-table-scroll" tabIndex={0} role="region" aria-label="Commerce activity">
                              <table className="commerce-table">
                                <thead>
                                  <tr>
                                    <th>When (Asia/Colombo)</th>
                                    <th>Action</th>
                                    <th>Record</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {filteredActivity.map((row) => (
                                    <tr key={row.id}>
                                      <td>{formatWhen(row.createdAt)}</td>
                                      <td>{ACTION_LABELS[row.action] ?? row.action}</td>
                                      <td>{ENTITY_LABELS[row.entity] ?? row.entity}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </section>
                      </div>
                    )}
                  </div>
                ) : null}
              </>
            )}
          </>
        )}
      </FormShell>

      <ConfirmDialog
        open={confirmPosting}
        title="Change the posting mode?"
        message="When you save this setting, supported paid orders can create BookOne sales invoices and move stock. A posted invoice is not cash settlement until a payment account is configured."
        confirmLabel="Use posting mode"
        tone="warning"
        onCancel={() => setConfirmPosting(false)}
        onConfirm={() => {
          setDraftPosting('posting');
          setConfirmPosting(false);
        }}
      />
      <ConfirmDialog
        open={Boolean(revokeId)}
        title="Revoke this key?"
        message="The store will stop authenticating with this key immediately. Rotate first if you still need an overlap window."
        confirmLabel="Revoke key"
        tone="danger"
        onCancel={() => setRevokeId(null)}
        onConfirm={() => {
          if (!selected || !revokeId) return;
          const data = new FormData();
          data.set('connectionId', selected.id);
          data.set('credentialId', revokeId);
          data.set('tab', 'developer');
          setRevokeId(null);
          void withFormPending(() => revokeCommerceCredentialFromForm(data));
        }}
      />
    </div>
  );
}
