/** What the Storefront API returns (docs/STOREFRONT_API.md). Only the fields the shop uses. */

export type DeliveryChoice =
  | { id: string; kind: 'flat'; label: string; fee: string }
  | { id: string; kind: 'free_above'; label: string; fee: string; freeFrom: string }
  | { id: string; kind: 'by_district'; label: string; fees: Record<string, string>; otherFee: string | null }
  | { id: string; kind: 'pickup'; label: string; locationId: string; locationName: string | null };

export type Shop = {
  apiVersion: string;
  name: string;
  displayName: string;
  status: 'open' | 'closed_for_now';
  preview?: boolean;
  templateId: string;
  settings: Record<string, string | number | boolean>;
  /** The home page photo (design section 18), when one is uploaded. */
  heroImageUrl?: string | null;
  /** The logo for the top bar, and the browser icon, when uploaded. */
  logoUrl?: string | null;
  faviconUrl?: string | null;
  pages: Record<string, string>;
  /** The website's own pages to link in the menu or footer (design section 18). */
  pageLinks?: PageLink[];
  contact: { phone: string | null; email: string | null; address: string | null };
  brand: { name: string };
  primaryHost: string | null;
  currency: string;
  vat: { registered: boolean; ratePercent: number; onDelivery?: boolean };
  delivery: DeliveryChoice[];
  payments: { method: 'cod' | 'bank_transfer' | 'payhere'; label: string }[];
};

export type Price = { price: string; priceWithVat: string; compareAtPrice?: string | null; compareAtPriceWithVat?: string | null; currency?: string };
export type Inventory = { trackInventory: boolean; available: string | null; allowBackorder: boolean };
export type Image = { id: string; url: string; width: number; height: number; alt: string | null };

export type Variant = {
  id: string;
  sku: string;
  options: { name: string; value: string }[];
  status: string;
  isDefault?: boolean;
  images?: Image[];
  price?: Price;
  inventory?: Inventory;
};

export type Product = {
  id: string;
  sku: string;
  type: 'simple' | 'variable' | 'service';
  status: string;
  name: string;
  shortName: string | null;
  descriptionHtml: string | null;
  descriptionText: string | null;
  brand: { id: string; name: string } | null;
  categories: { id: string; name: string; path: string[] }[];
  minOrderQty: string;
  maxOrderQty: string | null;
  options: { name: string; values: string[] }[];
  images?: Image[];
  price?: Price;
  inventory?: Inventory;
  variants?: Variant[];
  createdAt?: string;
  updatedAt: string;
};

export type Category = { id: string; name: string; parentId: string | null; path?: string[] };

export type QuoteLine = { productId: string; sku: string; name: string; quantity: string; unitPrice: string; discount: string; lineTotal: string };

export type Quote = {
  currency: string;
  lines: QuoteLine[];
  subtotal: string;
  discount: string;
  deliveryRuleId: string;
  district: string | null;
  deliveryFee: string;
  vatRatePercent: string;
  vat: string;
  total: string;
  vatOnDelivery?: boolean;
};

export type Receipt = {
  orderNumber: string;
  placedAt: string;
  status: string;
  payment: { method: 'cod' | 'bank_transfer' | 'payhere'; label: string };
  /** A card order: the form for PayHere's page, signed by BookOne. */
  pay?: { url: string; fields: Record<string, string> } | null;
  quote: Quote;
  bankDetails: string | null;
  replayed?: boolean;
};

export type TrackedOrder = {
  orderNumber: string;
  placedAt: string;
  stage: string;
  status: string;
  total: string;
  currency: string;
  payment: string | null;
  paid?: boolean;
  delivery: string | null;
  shipments: { carrier: string | null; trackingNumber: string | null; trackingUrl: string | null; shippedAt: string | null; deliveredAt: string | null }[];
};

export type ApiError = { ok: false; code: string; error: string; status: number; fields?: Record<string, string>; details?: Record<string, unknown> };

export type PageLink = { title: string; slug: string; placement: 'menu' | 'footer' | 'both' | 'none'; draft?: boolean };

/** A page document (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md section 18; packages/commerce/src/rich-page.ts). Never HTML. */
export type RichRun = { text: string; b?: true; i?: true; u?: true; href?: string };
export type RichBlock =
  | { type: 'p' | 'h2' | 'h3' | 'quote'; runs: RichRun[] }
  | { type: 'ul' | 'ol'; items: RichRun[][] }
  | { type: 'table'; head: boolean; rows: RichRun[][][] }
  | { type: 'img'; id: string; w: number; h: number; alt: string; url?: string }
  | { type: 'hr' };
export type RichDoc = { v: 1; blocks: RichBlock[] };

export type ShopPage = { kind: 'policy' | 'own'; slug: string; title: string; doc: RichDoc; draft: boolean; updatedAt?: string };
