export const COMMERCE_API_VERSION = 'v1';
export const COMMERCE_PLUGIN_VERSION = '1.2.0';
export const COMMERCE_SCOPES = ['catalog', 'inventory', 'order', 'lifecycle'] as const;
export type CommerceScope = (typeof COMMERCE_SCOPES)[number];

export const CONNECTION_KINDS = ['woocommerce', 'custom_website', 'bookone_site'] as const;
/** Channels a person connects in E-commerce → Channels. A BookOne website (`bookone_site`, migration 089) is made in E-commerce → Websites. */
export const CONNECTABLE_KINDS = ['woocommerce', 'custom_website'] as const;
export type ConnectionKind = (typeof CONNECTION_KINDS)[number];

export const ENVIRONMENTS = ['sandbox', 'live'] as const;
export type CommerceEnvironment = (typeof ENVIRONMENTS)[number];

export type PostingMode = 'preview' | 'posting';
export type OversellPolicy = 'review';
export type ReservationMode = 'disabled';

export type OrderStatus =
  | 'received'
  | 'needs_review'
  | 'accepted'
  | 'posted'
  | 'paid'
  | 'cancelled'
  | 'fulfilled'
  | 'refunded'
  | 'partially_refunded'
  | 'failed';

export type PaymentStatus = 'pending' | 'paid' | 'failed';

export type OrderEventKind =
  | 'paid'
  | 'cancelled'
  | 'fulfilled'
  | 'refunded'
  | 'payment_pending_verification'
  | 'payment_failed'
  | 'address_updated';

/** WP5: postal address on an order or customer. */
export type Address = {
  name?: string;
  phone?: string;
  line1?: string;
  line2?: string;
  city?: string;
  district?: string;
  province?: string;
  postalCode?: string;
  country?: string;
};

export type CommerceActor = {
  tenantId: string;
  connectionId: string;
  credentialId: string;
  userId: string;
  locationId: string | null;
  /** The channel's brand (migration 089): its invoices carry it (CG-C02). */
  brandId?: string | null;
  currency: string;
  environment: CommerceEnvironment;
  kind: ConnectionKind;
  scopes: CommerceScope[];
  postingMode: PostingMode;
  inboundPaused: boolean;
  outboundPaused: boolean;
  oversellPolicy: OversellPolicy;
  reservationMode: ReservationMode;
  prefix: string;
  /** Set by the HTTP layer for X-RateLimit-Remaining. */
  rateLimitRemaining?: number;
};

export type OperatorActor = {
  tenantId: string;
  userId: string;
  canWrite: boolean;
};

export type OrderLineInput = {
  externalLineId: string;
  sku: string;
  quantity: string;
  unitPrice: string;
  taxAmount?: string;
  discountAmount?: string;
  description?: string;
  listPrice?: string;
  bundleParentLineId?: string | null;
  /** Code of a department in use (or its name when it has no code). Empty: the location's usual one. */
  department?: string | null;
};

export type OrderInput = {
  externalId: string;
  currency: string;
  placedAt: string;
  sourceTimezone?: string;
  sourceVersion?: string;
  customer: { name: string; email?: string; phone?: string };
  lines: OrderLineInput[];
  shippingAmount?: string;
  discountAmount?: string;
  taxAmount?: string;
  total: string;
  payment?: { status: PaymentStatus; method?: string; amount?: string; externalRef?: string; gatewayFee?: string; /** Set by BookOne when a website's own gateway confirms the money. */ paidAt?: string };
  status?: 'pending' | 'paid' | 'cancelled';
  // ---- WP5 (all optional) ----
  displayNumber?: string;
  channelCustomerId?: string;
  customerId?: string;
  customerGroup?: string;
  shippingAddress?: Address | null;
  billingAddress?: Address | null;
  delivery?: { method?: string; carrier?: string; fee?: string; weightGrams?: number; notes?: string } | null;
  reservationId?: string;
  discounts?: Array<{ code?: string; type?: string; amount: string; description?: string }>;
  fees?: Array<{ kind: string; amount: string }>;
  attachments?: Array<{ kind?: string; url: string; fileName?: string }>;
  customerNote?: string;
  marketing?: Record<string, string>;
};

export type OrderEventInput = {
  externalEventId: string;
  kind: OrderEventKind;
  sourceVersion?: string;
  effectiveAt: string;
  amount?: string;
  restock?: boolean;
  externalRefundId?: string;
  lines?: Array<{ externalLineId: string; quantity?: string; amount?: string }>;
  // ---- WP5 ----
  attachment?: { kind?: string; url: string; fileName?: string };
  externalRef?: string;
  reason?: string;
  shippingAddress?: Address;
};

export type MappingInput = {
  bookoneProductId: string;
  sku: string;
  externalProductId: string;
  externalVariantId?: string;
  optedInFields?: string[];
};

export type MappingObservationOrigin = 'agent' | 'verified_store';
export type MappingMatchKind =
  | 'suggested'
  | 'unchanged'
  | 'ambiguous'
  | 'missing'
  | 'conflicting'
  | 'unsupported';

export type MappingObservation = {
  sku?: string;
  name?: string;
  externalProductId: string;
  externalVariantId?: string;
  origin: MappingObservationOrigin;
};

export type MappingPreviewRow = {
  sku: string;
  bookoneProductId: string | null;
  bookoneName: string | null;
  externalProductId: string;
  externalVariantId: string;
  kind: MappingMatchKind;
  reason: string;
  origin: MappingObservationOrigin;
  before?: { bookoneProductId: string; externalProductId: string; externalVariantId: string } | null;
};

export type MappingProposalStatus = 'proposed' | 'approved' | 'applied' | 'rejected' | 'stale';

export type MappingProposalRow = {
  id: string;
  tenantId: string;
  connectionId: string;
  createdByUserId: string;
  origin: MappingObservationOrigin;
  status: MappingProposalStatus;
  expectedRevision: number;
  items: MappingPreviewRow[];
  receipt: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
};

export type PublishClaimStatus = 'claimed' | 'created' | 'acknowledged' | 'conflict' | 'failed';

export type PublishClaimRow = {
  id: string;
  tenantId: string;
  connectionId: string;
  bookoneProductId: string;
  sku: string;
  claimKey: string;
  status: PublishClaimStatus;
  externalProductId: string;
  externalVariantId: string;
  issue: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CatalogCandidate = {
  claimId: string;
  bookoneProductId: string;
  sku: string;
  name: string;
  unit: string;
  sellPrice: string;
  status: PublishClaimStatus;
  alreadyLinked: boolean;
};

export type AcknowledgementItem = {
  bookoneProductId: string;
  claimId?: string;
  externalProductId: string;
  externalVariantId?: string;
};

export type ProductRecord = {
  id: string;
  sku: string;
  name: string;
  unit: string;
  productType: string;
  isActive: boolean;
  archived: boolean;
  sellPrice: string;
  revision: number;
  /** WP1: set when this SKU is a variant of a variable product. */
  parentProductId?: string | null;
};

export type StockRecord = {
  productId: string;
  sku: string;
  locationId: string | null;
  quantity: string;
  revision: number;
  asOf: string;
  stale: boolean;
};

export type PostedDocument = {
  documentId: string;
  documentNumber: string;
  settled?: boolean;
};

export type InvoicePostLine = {
  /** Absent for a line that is not a product: a website's delivery fee when the company charges VAT on delivery. */
  productId?: string;
  sku: string;
  description: string;
  quantity: number;
  unitPrice: number;
  discountAmount?: number;
  /** Income account of a line without a product (4050 Delivery charges). */
  accountCode?: string;
  departmentId?: string;
};

export type ReturnPostLine = {
  productId: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
};

export type PostingPort = {
  /**
   * When true the port posts store tax itself (tax invoice when it matches the
   * company VAT rate, review otherwise) instead of the service holding every
   * taxed order (QA-1126-20).
   */
  handlesStoreTax?: boolean;
  postSalesInvoice(input: {
    actor: CommerceActor;
    order: OrderInput;
    lines: InvoicePostLine[];
    headerDiscount?: number;
    freightAmount?: number;
    invoiceKind?: 'commercial' | 'tax_invoice';
    paymentAccountCode?: string;
    idempotencyKey: string;
    locationId: string | null;
    issueDate: string;
  }): Promise<PostedDocument>;
  postSalesReturn(input: {
    actor: CommerceActor;
    sourceDocumentId: string;
    idempotencyKey: string;
    issueDate: string;
    restock: boolean;
    amount: number;
    lines: ReturnPostLine[];
  }): Promise<PostedDocument>;
  /**
   * WP6: find or create the BookOne customer (party) for a website customer.
   * Matches on email, then phone, then name, so POS customers are not duplicated.
   */
  upsertCustomerParty?(input: {
    actor: CommerceActor;
    partyId: string | null;
    name: string;
    email: string | null;
    phone: string | null;
    address: string | null;
  }): Promise<{ partyId: string; matchedExisting: boolean }>;
  /** WP6: invoices for a party from every channel (POS, BookOne, web). */
  partyInvoices?(tenantId: string, partyId: string): Promise<
    Array<{ documentId: string; documentNumber: string; issueDate: string; total: string; channel: string; status: string }>
  >;
  /** WP6: a public link to the invoice (printable / save as PDF). */
  invoiceLink?(tenantId: string, documentId: string): Promise<{ documentNumber: string; issuedAt: string; total: string; url: string } | null>;
};

/**
 * Where paid web orders are settled. Keys of `methods` are the payment method
 * names the store sends (any gateway, bank transfer, COD…), lower-cased. A value
 * is a BookOne cash/bank/clearing account code, or 'unpaid' to leave the
 * invoice open in receivables.
 */
export type PaymentSettings = {
  defaultAccountCode: string | null;
  methods: Record<string, string>;
  seenMethods: string[];
  /**
   * Payment methods whose orders hold stock on receipt while payment is
   * pending (WP0). Defaults to cod and bank_transfer when not set.
   */
  commitStockMethods?: string[];
  /** Couriers offered when dispatching; `{tracking}` in the template is replaced. */
  couriers?: Courier[];
};

export type Courier = { name: string; trackingUrlTemplate: string | null };

export const DEFAULT_COMMIT_STOCK_METHODS = ['cod', 'bank_transfer'];

export type FulfilmentStatus =
  | 'unfulfilled'
  | 'confirmed'
  | 'picking'
  | 'packed'
  | 'shipped'
  | 'out_for_delivery'
  | 'delivered'
  | 'returned'
  | 'cancelled';

export type Shipment = {
  id: string;
  carrier: string;
  trackingNumber: string;
  trackingUrl: string | null;
  shippedAt: string;
  deliveredAt: string | null;
  /** WP5: lines in this shipment (all lines when omitted). */
  lines?: Array<{ externalLineId: string; quantity: string }>;
};

export type Fulfilment = {
  status: FulfilmentStatus;
  confirmedAt?: string | null;
  shipments: Shipment[];
  /** Stock held for this order before it posts. */
  stock?: 'none' | 'committed' | 'released' | 'consumed';
};

export type CommitmentLine = { productId: string; quantity: number };

export const UNPAID_METHOD = 'unpaid';

export type ConnectionRow = {
  id: string;
  tenantId: string;
  createdByUserId: string;
  name: string;
  kind: ConnectionKind;
  environment: CommerceEnvironment;
  locationId: string | null;
  /** The brand this channel sells for (migration 089; G25 keeps its location that brand's). */
  brandId?: string | null;
  currency: string;
  postingMode: PostingMode;
  inboundPaused: boolean;
  outboundPaused: boolean;
  oversellPolicy: OversellPolicy;
  reservationMode: ReservationMode;
  matchingPolicy: string;
  taxMode: string;
  paymentSettings?: PaymentSettings;
  /** WP1 channel settings: safetyBuffer, allowBackorder, timezone. */
  channelSettings?: { safetyBuffer?: number; allowBackorder?: boolean; timezone?: string; priceListId?: string | null; priceTickAt?: string };
  status: 'active' | 'disconnected';
  lastCatalogSyncAt: string | null;
  lastStockSyncAt: string | null;
  lastOrderSyncAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CredentialRow = {
  id: string;
  tenantId: string;
  connectionId: string;
  createdByUserId: string;
  prefix: string;
  secretHash: string;
  scopes: CommerceScope[];
  status: 'active' | 'rotated' | 'revoked';
  expiresAt: string | null;
  lastUsedAt: string | null;
  rotatedFromId: string | null;
  createdAt: string;
};

export type MappingRow = {
  id: string;
  tenantId: string;
  connectionId: string;
  bookoneProductId: string;
  sku: string;
  externalProductId: string;
  externalVariantId: string;
  status: string;
  optedInFields: string[];
};

export type OrderRow = {
  id: string;
  tenantId: string;
  connectionId: string;
  externalId: string;
  status: OrderStatus;
  reviewReason: string | null;
  currency: string;
  total: string;
  payloadHash: string;
  snapshot: OrderInput;
  sourceVersion: string | null;
  sourceTimezone: string | null;
  placedAt: string;
  documentId: string | null;
  documentNumber: string | null;
  /** Account the paid order settled into (null: open in receivables). */
  settlementAccountCode?: string | null;
  /** BookOne's price quote of a website order (migration 089, `quote_json`); written once (G25), checked by CG-C01. */
  quote?: Record<string, unknown> | null;
  fulfilment?: Fulfilment;
  lastAppliedVersion: string | null;
  createdAt: string;
  updatedAt: string;
  lines: Array<{
    id: string;
    externalLineId: string;
    sku: string;
    bookoneProductId: string | null;
    quantity: string;
    unitPrice: string;
    taxAmount: string;
    discountAmount: string;
    restockedQty: string;
    refundedAmount: string;
  }>;
};

export type IdempotencyRow = {
  payloadHash: string;
  orderId: string | null;
  receipt: Record<string, unknown>;
};

export type OutboxRow = {
  id: string;
  revision: number;
  kind: string;
  productId: string | null;
  sku: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
};

export type ActivityRow = {
  id: string;
  connectionId: string | null;
  actorUserId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  detail: Record<string, unknown> | null;
  createdAt: string;
};
