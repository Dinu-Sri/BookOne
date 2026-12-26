/**
 * What a BookOne website is made of, as plain rules (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md sections 5.4, 8 and 9; release R2b):
 * the template library and its settings, the pages and policies, the delivery and payment choices, the publish checklist and
 * which status changes are allowed. The ERP's site editor draws its forms from these, and the storefront (R2d) reads the same
 * values, so a new template needs no ERP screen work. Pure: no database, no clock.
 */
import type { DeliveryRule } from './storefront-quote';
import { moneyCents } from './storefront-quote';
import { docToText, validatePageDoc, type RichDoc } from './rich-page';

// ---------------------------------------------------------------------------
// Templates

export type SettingField =
  | { key: string; label: string; kind: 'color'; default: string; help?: string }
  | { key: string; label: string; kind: 'text'; default: string; max: number; placeholder?: string; help?: string }
  | { key: string; label: string; kind: 'textarea'; default: string; max: number; help?: string }
  | { key: string; label: string; kind: 'select'; default: string; options: { value: string; label: string }[]; help?: string }
  | { key: string; label: string; kind: 'toggle'; default: boolean; help?: string }
  | { key: string; label: string; kind: 'number'; default: number; min: number; max: number; help?: string }
  | { key: string; label: string; kind: 'phone'; default: string; help?: string }
  /** A photo uploaded to the website (design section 18): the id of a `storefront_media` row, or empty for none. */
  | { key: string; label: string; kind: 'image'; default: string; help?: string };

export type SiteTemplate = {
  id: string;
  name: string;
  summary: string;
  /** Groups the editor shows as sections, in order. */
  groups: { title: string; fields: SettingField[] }[];
};

/** Fonts a template may use: a fixed safe list served by BookOne, never a free font URL. */
export const SITE_FONTS = ['Inter', 'Poppins', 'Roboto', 'Noto Sans'] as const;

export const SITE_TEMPLATES: readonly SiteTemplate[] = [
  {
    id: 'mobile-shop',
    name: 'Mobile Shop',
    summary: 'Built for selling on phones: a bottom menu, big buttons, a sticky cart and a WhatsApp button.',
    groups: [
      {
        title: 'Logo and browser icon',
        fields: [
          { key: 'logoImage', label: 'Logo', kind: 'image', default: '', help: 'Shown in the top bar instead of the shop name. A PNG with a clear background works best.' },
          { key: 'faviconImage', label: 'Browser icon', kind: 'image', default: '', help: 'The small icon on the browser tab and phone home screen. A square picture, at least 192 pixels; it is cut to a square. Leave empty for the first letter of the shop name on the main colour.' },
        ],
      },
      {
        title: 'Colours and font',
        fields: [
          { key: 'primaryColor', label: 'Main colour', kind: 'color', default: '#1f5fbf', help: 'Buttons, the top bar and links.' },
          { key: 'accentColor', label: 'Highlight colour', kind: 'color', default: '#f59e0b', help: 'Sale badges and the cart count.' },
          {
            key: 'font',
            label: 'Font',
            kind: 'select',
            default: 'Inter',
            options: SITE_FONTS.map((f) => ({ value: f, label: f })),
          },
        ],
      },
      {
        title: 'Top of the home page',
        fields: [
          { key: 'announcement', label: 'Announcement bar', kind: 'text', default: '', max: 120, placeholder: 'e.g. Free delivery in Colombo over LKR 5,000', help: 'One line above everything. Leave empty for none.' },
          { key: 'heroTitle', label: 'Headline', kind: 'text', default: '', max: 80, placeholder: 'e.g. Phones and accessories, delivered', help: 'Leave empty to show the brand name.' },
          { key: 'heroSubtitle', label: 'Line under the headline', kind: 'text', default: '', max: 160, placeholder: 'e.g. Cash on delivery across Sri Lanka' },
          { key: 'heroButton', label: 'Button text', kind: 'text', default: 'Shop now', max: 30 },
          {
            key: 'heroStyle',
            label: 'Look',
            kind: 'select',
            default: 'split',
            options: [
              { value: 'split', label: 'Text beside a photo' },
              { value: 'banner', label: 'Text over a full-width photo' },
              { value: 'simple', label: 'Text on the main colour' },
            ],
            help: 'Without a photo, the first product photos are used.',
          },
          { key: 'heroImage', label: 'Photo', kind: 'image', default: '', help: 'A wide photo of your products or shop, at least 1600 pixels across.' },
        ],
      },
      {
        title: 'Why buy here',
        fields: [
          { key: 'showBenefits', label: 'Benefits row', kind: 'toggle', default: true, help: 'Three short lines under the top of the home page.' },
          { key: 'benefit1', label: 'First benefit', kind: 'text', default: '', max: 40, placeholder: 'e.g. Island-wide delivery', help: 'Leave empty to use your delivery choices.' },
          { key: 'benefit2', label: 'Second benefit', kind: 'text', default: '', max: 40, placeholder: 'e.g. Cash on delivery', help: 'Leave empty to use your ways to pay.' },
          { key: 'benefit3', label: 'Third benefit', kind: 'text', default: '', max: 40, placeholder: 'e.g. Easy 7-day returns', help: 'Leave empty for "Help on WhatsApp" or "Easy returns".' },
          { key: 'showPromise', label: 'Promise band', kind: 'toggle', default: true, help: 'A coloured band between the product rows.' },
          { key: 'promiseText', label: 'Promise', kind: 'text', default: '', max: 120, placeholder: 'e.g. Every order is checked by hand before it leaves our shop.', help: 'Leave empty for a line about delivery and payment.' },
        ],
      },
      {
        title: 'Home page sections',
        fields: [
          { key: 'showCategories', label: 'Categories', kind: 'toggle', default: true },
          { key: 'showFeatured', label: 'Featured products', kind: 'toggle', default: true },
          { key: 'showNewArrivals', label: 'New arrivals', kind: 'toggle', default: true },
          { key: 'productsPerSection', label: 'Products in each section', kind: 'number', default: 8, min: 4, max: 24 },
        ],
      },
      {
        title: 'Contact buttons and footer',
        fields: [
          { key: 'whatsappNumber', label: 'WhatsApp number', kind: 'phone', default: '', help: 'Shows a WhatsApp button with the product filled in. Leave empty for none.' },
          { key: 'footerText', label: 'Footer text', kind: 'textarea', default: '', max: 200, help: 'For example opening hours or a short line about the shop.' },
        ],
      },
    ],
  },
];

export const DEFAULT_TEMPLATE_ID = 'mobile-shop';

export function siteTemplate(id: string): SiteTemplate | null {
  return SITE_TEMPLATES.find((t) => t.id === id) ?? null;
}

export function templateFields(t: SiteTemplate): SettingField[] {
  return t.groups.flatMap((g) => g.fields);
}

export type SiteSettings = Record<string, string | number | boolean>;

export function defaultSettings(t: SiteTemplate): SiteSettings {
  return Object.fromEntries(templateFields(t).map((f) => [f.key, f.default]));
}

const COLOR = /^#[0-9a-f]{6}$/i;
/** Sri Lankan mobile numbers: 07X XXX XXXX, or +94 / 94 followed by 7X XXX XXXX. */
const LK_MOBILE = /^(?:0|\+?94)7\d{8}$/;

export function normalisePhone(raw: string): string {
  return raw.replace(/[\s()-]/g, '');
}

export function isSriLankanMobile(raw: string): boolean {
  return LK_MOBILE.test(normalisePhone(raw));
}

export type FieldErrors = Record<string, string>;

/** Checks settings against the template: unknown keys are dropped, missing keys take the default. */
export function validateSettings(templateId: string, raw: Record<string, unknown>): { ok: true; settings: SiteSettings } | { ok: false; errors: FieldErrors } {
  const t = siteTemplate(templateId);
  if (!t) return { ok: false, errors: { templateId: 'Choose a template from the list.' } };
  const out: SiteSettings = {};
  const errors: FieldErrors = {};
  for (const f of templateFields(t)) {
    const v = raw[f.key];
    if (v === undefined || v === null) {
      out[f.key] = f.default;
      continue;
    }
    switch (f.kind) {
      case 'color':
        if (typeof v !== 'string' || !COLOR.test(v.trim())) errors[f.key] = `${f.label}: use a colour like #1f5fbf.`;
        else out[f.key] = v.trim().toLowerCase();
        break;
      case 'text':
      case 'textarea': {
        const s = typeof v === 'string' ? v.trim() : '';
        if (s.length > f.max) errors[f.key] = `${f.label}: at most ${f.max} characters.`;
        else if (/[<>]/.test(s)) errors[f.key] = `${f.label}: < and > are not allowed.`;
        else out[f.key] = s;
        break;
      }
      case 'select':
        if (typeof v !== 'string' || !f.options.some((o) => o.value === v)) errors[f.key] = `${f.label}: choose one from the list.`;
        else out[f.key] = v;
        break;
      case 'toggle':
        out[f.key] = v === true || v === 'true' || v === '1';
        break;
      case 'number': {
        const n = typeof v === 'number' ? v : Number(v);
        if (!Number.isInteger(n) || n < f.min || n > f.max) errors[f.key] = `${f.label}: a whole number from ${f.min} to ${f.max}.`;
        else out[f.key] = n;
        break;
      }
      case 'image': {
        const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
        if (s && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s)) errors[f.key] = `${f.label}: upload the photo again.`;
        else out[f.key] = s;
        break;
      }
      case 'phone': {
        const s = typeof v === 'string' ? normalisePhone(v) : '';
        if (s && !LK_MOBILE.test(s)) errors[f.key] = `${f.label}: a Sri Lankan mobile number, e.g. 077 123 4567.`;
        else out[f.key] = s;
        break;
      }
    }
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, settings: out };
}

/** Switching template keeps the settings both templates have; the rest come from the new template's defaults. */
export function switchTemplate(toId: string, current: SiteSettings): SiteSettings {
  const to = siteTemplate(toId);
  if (!to) return current;
  const next = defaultSettings(to);
  for (const f of templateFields(to)) {
    if (f.key in current) {
      const checked = validateSettings(toId, { ...next, [f.key]: current[f.key] });
      if (checked.ok) next[f.key] = checked.settings[f.key]!;
    }
  }
  return next;
}

// ---------------------------------------------------------------------------
// Pages and policies

export const PAGE_KEYS = ['about', 'delivery', 'returns', 'privacy', 'terms'] as const;
export type PageKey = (typeof PAGE_KEYS)[number];
export const PAGE_LABELS: Record<PageKey, string> = {
  about: 'About us',
  delivery: 'Delivery',
  returns: 'Returns and refunds',
  privacy: 'Privacy',
  terms: 'Terms of sale',
};
/** Pages a website must have before it is published (a customer must be able to read them before paying). */
export const REQUIRED_PAGES: readonly PageKey[] = ['delivery', 'returns', 'privacy', 'terms'];
export const PAGE_MAX = 20_000;

/**
 * The policies. Each text is kept as plain text (the publish checklist, order emails and older shops read it) and, once edited
 * in the page editor (design section 18), as a page document in `docs`; the text is then written from the document.
 */
export type SitePages = Record<PageKey, string> & {
  contactPhone: string;
  contactEmail: string;
  contactAddress: string;
  docs?: Partial<Record<PageKey, RichDoc>>;
};

export function emptyPages(): SitePages {
  return { about: '', delivery: '', returns: '', privacy: '', terms: '', contactPhone: '', contactEmail: '', contactAddress: '' };
}

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export function validatePages(
  raw: Partial<Record<string, unknown>>,
  opts: { imageIds?: ReadonlySet<string> | null } = {},
): { ok: true; pages: SitePages } | { ok: false; errors: FieldErrors } {
  const out = emptyPages();
  const errors: FieldErrors = {};
  const rawDocs = raw.docs && typeof raw.docs === 'object' && !Array.isArray(raw.docs) ? (raw.docs as Record<string, unknown>) : {};
  const docs: Partial<Record<PageKey, RichDoc>> = {};
  for (const k of PAGE_KEYS) {
    if (rawDocs[k] !== undefined && rawDocs[k] !== null) {
      const checked = validatePageDoc(rawDocs[k], { imageIds: opts.imageIds ?? null });
      if (!checked.ok) {
        errors[k] = `${PAGE_LABELS[k]}: ${checked.error}`;
        continue;
      }
      if (checked.doc.blocks.length) {
        docs[k] = checked.doc;
        out[k] = docToText(checked.doc);
      }
      continue;
    }
    const s = typeof raw[k] === 'string' ? (raw[k] as string).trim() : '';
    if (s.length > PAGE_MAX) errors[k] = `${PAGE_LABELS[k]}: at most ${PAGE_MAX.toLocaleString('en-US')} characters.`;
    else if (/<\s*\/?\s*script/i.test(s)) errors[k] = `${PAGE_LABELS[k]}: scripts are not allowed.`;
    else out[k] = s;
  }
  const phone = typeof raw.contactPhone === 'string' ? normalisePhone(raw.contactPhone) : '';
  if (phone && !/^\+?\d{9,12}$/.test(phone)) errors.contactPhone = 'Phone: digits only, e.g. 011 234 5678 or 077 123 4567.';
  else out.contactPhone = phone;
  const email = typeof raw.contactEmail === 'string' ? raw.contactEmail.trim() : '';
  if (email && (!EMAIL.test(email) || email.length > 254)) errors.contactEmail = 'Email: e.g. hello@example.lk.';
  else out.contactEmail = email;
  const address = typeof raw.contactAddress === 'string' ? raw.contactAddress.trim() : '';
  if (address.length > 300) errors.contactAddress = 'Address: at most 300 characters.';
  else out.contactAddress = address;
  if (Object.keys(docs).length) out.docs = docs;
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, pages: out };
}

/**
 * Starting text for each page, so a shop owner edits rather than writes from nothing. It is a starting point, not legal advice:
 * the editor says to read and change it.
 */
export function starterPages(brand: string, opts: { cod: boolean; bankTransfer: boolean }): Record<PageKey, string> {
  const pay = [opts.cod ? 'cash on delivery' : '', opts.bankTransfer ? 'bank transfer' : ''].filter(Boolean).join(' or ') || 'the payment methods shown at checkout';
  return {
    about: `${brand} sells quality products with delivery across Sri Lanka. Tell your customers who you are, where you are and what makes your shop different.`,
    delivery: `We deliver across Sri Lanka. The delivery fee and the expected delivery time are shown at checkout before you place your order. You can pay by ${pay}. We will call or message you to confirm your order before we send it.`,
    returns: `If an item arrives damaged or is not what you ordered, contact us within 7 days of delivery with your order number. We will replace it or refund you after we receive the item back. Items must be unused and in their original packaging.`,
    privacy: `We use your name, phone number, address and email only to deliver your order and to contact you about it. We do not sell or share your details with anyone except the courier who delivers your order. Ask us at any time to see or delete your details.`,
    terms: `Prices are in Sri Lankan rupees and include VAT where it applies. An order is accepted when we confirm it. If an item is out of stock after you order, we will tell you and refund anything you paid. These terms follow the laws of Sri Lanka.`,
  };
}

// ---------------------------------------------------------------------------
// Delivery and payment

export const SRI_LANKA_DISTRICTS = [
  'Ampara', 'Anuradhapura', 'Badulla', 'Batticaloa', 'Colombo', 'Galle', 'Gampaha', 'Hambantota', 'Jaffna', 'Kalutara', 'Kandy',
  'Kegalle', 'Kilinochchi', 'Kurunegala', 'Mannar', 'Matale', 'Matara', 'Monaragala', 'Mullaitivu', 'Nuwara Eliya', 'Polonnaruwa',
  'Puttalam', 'Ratnapura', 'Trincomalee', 'Vavuniya',
] as const;

export const MAX_DELIVERY_RULES = 10;
export const DELIVERY_KIND_LABELS: Record<DeliveryRule['kind'], string> = {
  flat: 'One fee everywhere',
  free_above: 'Free above an amount',
  by_district: 'Fee by district',
  pickup: 'Pick up at a shop',
};

/** What a website stores in `storefront_sites.delivery_rules` (migration 089): the rules the quote uses and the payment choices. */
/** When a website order posts its invoice (design 5.5 step 4, Q4): when staff confirm it (default) or when it is placed. */
export const SITE_POST_ON = ['confirm', 'placement'] as const;
export type SitePostOn = (typeof SITE_POST_ON)[number];
export const DEFAULT_SITE_POST_ON: SitePostOn = 'confirm';
export const SITE_POST_ON_LABELS: Record<SitePostOn, string> = {
  confirm: 'When staff confirm the order (recommended)',
  placement: 'As soon as the customer places it',
};

/** Hours an order waiting for confirmation keeps its stock held; two days by default. */
export const SITE_HOLD_HOURS = [24, 48, 72, 168] as const;
export const DEFAULT_SITE_HOLD_HOURS = 48;

export type SiteDelivery = {
  rules: DeliveryRule[];
  cod: boolean;
  bankTransfer: boolean;
  /** Card payments are on (R4): read from the website's gateway, never stored with the delivery choices. */
  card?: boolean;
  /** R2c settings; older websites have none and take the defaults. */
  postOn: SitePostOn;
  holdHours: number;
};

export function emptyDelivery(): SiteDelivery {
  return { rules: [], cod: true, bankTransfer: false, postOn: DEFAULT_SITE_POST_ON, holdHours: DEFAULT_SITE_HOLD_HOURS };
}

/** A stored delivery setting with the R2c defaults filled in. */
export function withDeliveryDefaults(raw: Partial<SiteDelivery> | null | undefined): SiteDelivery {
  const d = raw ?? {};
  return {
    rules: Array.isArray(d.rules) ? d.rules : [],
    cod: d.cod !== false,
    bankTransfer: d.bankTransfer === true,
    ...(d.card === true ? { card: true } : {}),
    postOn: (SITE_POST_ON as readonly string[]).includes(d.postOn as string) ? (d.postOn as SitePostOn) : DEFAULT_SITE_POST_ON,
    holdHours: (SITE_HOLD_HOURS as readonly number[]).includes(Number(d.holdHours)) ? Number(d.holdHours) : DEFAULT_SITE_HOLD_HOURS,
  };
}

function money(v: unknown): string | null {
  const s = typeof v === 'number' ? v.toFixed(2) : typeof v === 'string' ? v.replace(/,/g, '').trim() : '';
  const c = moneyCents(s);
  return c === null || c > 100_000_000 ? null : (c / 100).toFixed(2);
}

/** Checks the delivery rules and payment choices; `pickupLocations` are the brand's locations a customer may collect from. */
export function validateDelivery(
  raw: { rules?: unknown; cod?: unknown; bankTransfer?: unknown; postOn?: unknown; holdHours?: unknown },
  pickupLocations: readonly string[],
): { ok: true; delivery: SiteDelivery } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const list = Array.isArray(raw.rules) ? raw.rules : [];
  if (list.length > MAX_DELIVERY_RULES) errors.push(`At most ${MAX_DELIVERY_RULES} delivery choices.`);
  const rules: DeliveryRule[] = [];
  const ids = new Set<string>();
  list.slice(0, MAX_DELIVERY_RULES).forEach((r, i) => {
    const row = (r ?? {}) as Record<string, unknown>;
    const n = i + 1;
    const id = typeof row.id === 'string' && /^[a-z0-9-]{1,40}$/.test(row.id) ? row.id : '';
    const label = typeof row.label === 'string' ? row.label.trim() : '';
    if (!id || ids.has(id)) return void errors.push(`Delivery choice ${n}: it has no id; remove it and add it again.`);
    ids.add(id);
    if (!label || label.length > 60 || /[<>]/.test(label)) return void errors.push(`Delivery choice ${n}: a name of 1 to 60 characters, e.g. Courier.`);
    switch (row.kind) {
      case 'flat': {
        const fee = money(row.fee);
        if (fee === null) return void errors.push(`${label}: the fee is an amount, e.g. 350.`);
        rules.push({ id, kind: 'flat', label, fee });
        return;
      }
      case 'free_above': {
        const fee = money(row.fee);
        const freeFrom = money(row.freeFrom);
        if (fee === null) return void errors.push(`${label}: the fee is an amount, e.g. 400.`);
        if (freeFrom === null || Number(freeFrom) <= 0) return void errors.push(`${label}: free from an amount above 0, e.g. 5000.`);
        rules.push({ id, kind: 'free_above', label, fee, freeFrom });
        return;
      }
      case 'by_district': {
        const fees: Record<string, string> = {};
        const given = (row.fees ?? {}) as Record<string, unknown>;
        for (const [d, f] of Object.entries(given)) {
          if (!(SRI_LANKA_DISTRICTS as readonly string[]).includes(d)) return void errors.push(`${label}: ${d} is not a district.`);
          if (f === '' || f === null || f === undefined) continue;
          const fee = money(f);
          if (fee === null) return void errors.push(`${label}: the fee for ${d} is an amount, e.g. 300.`);
          fees[d] = fee;
        }
        const otherRaw = row.otherFee;
        const otherFee = otherRaw === '' || otherRaw === null || otherRaw === undefined ? null : money(otherRaw);
        if (otherRaw !== '' && otherRaw !== null && otherRaw !== undefined && otherFee === null) return void errors.push(`${label}: the fee for other districts is an amount, or empty for no delivery there.`);
        if (Object.keys(fees).length === 0 && otherFee === null) return void errors.push(`${label}: give a fee for at least one district.`);
        rules.push({ id, kind: 'by_district', label, fees, otherFee });
        return;
      }
      case 'pickup': {
        const loc = typeof row.locationId === 'string' ? row.locationId : '';
        if (!pickupLocations.includes(loc)) return void errors.push(`${label}: choose one of this brand's locations to collect from.`);
        rules.push({ id, kind: 'pickup', label, locationId: loc });
        return;
      }
      default:
        errors.push(`Delivery choice ${n}: choose how it works.`);
    }
  });
  const cod = raw.cod === true || raw.cod === '1' || raw.cod === 'true';
  const bankTransfer = raw.bankTransfer === true || raw.bankTransfer === '1' || raw.bankTransfer === 'true';
  const postOn = raw.postOn === undefined || raw.postOn === '' ? DEFAULT_SITE_POST_ON : (raw.postOn as SitePostOn);
  if (!(SITE_POST_ON as readonly string[]).includes(postOn)) errors.push('Choose when orders post.');
  const holdHours = raw.holdHours === undefined || raw.holdHours === '' ? DEFAULT_SITE_HOLD_HOURS : Number(raw.holdHours);
  if (!(SITE_HOLD_HOURS as readonly number[]).includes(holdHours)) errors.push('Choose how long stock stays held for an order waiting for confirmation.');
  return errors.length ? { ok: false, errors } : { ok: true, delivery: { rules, cod, bankTransfer, postOn, holdHours } };
}

// ---------------------------------------------------------------------------
// Status and publishing

export type SiteStatus = 'draft' | 'live' | 'paused' | 'closed';
export type SiteAction = 'publish' | 'pause' | 'resume' | 'close';

/** Status changes the editor offers; the database (G25) keeps a closed website closed. */
export function nextStatus(status: SiteStatus, action: SiteAction): SiteStatus | null {
  if (status === 'closed') return null;
  if (action === 'close') return 'closed';
  if (action === 'publish' && status === 'draft') return 'live';
  if (action === 'pause' && status === 'live') return 'paused';
  if (action === 'resume' && status === 'paused') return 'live';
  return null;
}

export type ChecklistItem = { key: string; label: string; done: boolean; fix: string; tab: string };

/** What a website needs before it can go live (design section 8). Shops open to the public only when BookOne turns them on. */
export function publishChecklist(input: {
  productCount: number;
  hasLocation: boolean;
  pages: SitePages;
  delivery: SiteDelivery;
  brandBankDetails: string | null;
  shopsOpen: boolean;
}): { items: ChecklistItem[]; ready: boolean } {
  const missingPages = REQUIRED_PAGES.filter((k) => !input.pages[k].trim()).map((k) => PAGE_LABELS[k]);
  const items: ChecklistItem[] = [
    { key: 'products', label: 'At least one product is on sale', done: input.productCount > 0, fix: 'Add products in Online catalogue.', tab: 'products' },
    { key: 'location', label: 'Orders take stock from a location of the brand', done: input.hasLocation, fix: 'Choose a location in Delivery and payment.', tab: 'delivery' },
    {
      key: 'pages',
      label: 'Delivery, returns, privacy and terms pages are written',
      done: missingPages.length === 0,
      fix: missingPages.length ? `Write: ${missingPages.join(', ')}.` : '',
      tab: 'pages',
    },
    { key: 'contact', label: 'A contact phone number is given', done: Boolean(input.pages.contactPhone), fix: 'Add a phone number in Pages.', tab: 'pages' },
    { key: 'delivery', label: 'At least one way to receive the order', done: input.delivery.rules.length > 0, fix: 'Add a delivery choice.', tab: 'delivery' },
    { key: 'payment', label: 'At least one way to pay', done: input.delivery.cod || input.delivery.bankTransfer || input.delivery.card === true, fix: 'Turn on cash on delivery, bank transfer or card payments.', tab: 'delivery' },
  ];
  if (input.delivery.bankTransfer) {
    items.push({
      key: 'bank',
      label: "The brand's bank details are filled in for bank transfers",
      done: Boolean(input.brandBankDetails?.trim()),
      fix: 'Add bank details on the brand in Company → Brands.',
      tab: 'delivery',
    });
  }
  items.push({
    key: 'open',
    label: 'BookOne shops are open',
    done: input.shopsOpen,
    fix: 'BookOne opens shops on this server once the shop service and its addresses are set up. Everything else can be ready now.',
    tab: 'publish',
  });
  return { items, ready: items.every((i) => i.done) };
}
