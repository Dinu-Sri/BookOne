'use server';

import { sriLankaToday } from '@/lib/sri-lanka-day';
import { createHash, randomUUID } from 'node:crypto';
import { userMessageForError } from '@/lib/coreguard-errors';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import {
  buildOpeningStockPosting,
  buildStockAdjustmentPosting,
  tracksStockQty,
} from '@bookone/accounting';
import { requireTenantContext } from '@bookone/auth';
import { loadWorkbookMatrix } from '@bookone/statement-import';
import {
  accounts,
  auditLog,
  businessDocumentLines,
  businessDocuments,
  db,
  eq,
  and,
  isNull,
  desc,
  asc,
  sql,
  or,
  inArray,
  inventoryProducts,
  inventoryProductBrands,
  inventoryProductCategories,
  inventoryCostLayers,
  inventoryStockLevels,
  rentalKitComponents,
  rentalSerials,
  inventoryStockDocs,
  inventoryStockDocLines,
  inventoryMovements,
  pgClient,
  brands,
  locations,
  withTenantContext,
} from '@bookone/db';
import { childKey, postOperation, recordMovements } from '@bookone/ledger-core';
import { assertPermission } from '@/lib/access';
import { ledgerLines } from '@/lib/ledger-lines';
import { oncePerForm } from '@/lib/operation';
import { assertModuleWrite, requireModuleWriteOrRedirect } from '@/lib/module-access';
import { assertDimensionScope, columnInScope, currentDimensionScope } from '@/lib/dimension-scope';
import { sanitizeProductHtml } from '@/lib/product-html';
import { catalogColumns, catalogValuesFromForm, type CatalogFieldValues } from '@/lib/product-catalog-fields';
import { notifyCommerce } from '@/lib/commerce-notify';
import { normalizeProductUnit } from '@/lib/product-units';
import {
  consumeCostLayers,
  listOpenLots,
  lockProductStock,
  receiveCostLayer,
  syncFifoMasterCost,
  transferCostLayers,
} from '@/lib/inventory-costing';
import { applyQtyDelta, lockLocationsForUpdate, lockTransferStock } from '@/lib/stock-moves';
import { loadInventorySettings } from '@/lib/tenant-settings';
import { stockLevelValue } from '@/lib/stock-level-value';
import { openingStockDate } from '@/lib/opening-stock-date';
import { IMPORT_FIELDS, IMPORT_MAX_ROWS, findHeaderRow, matchColumns, readRows, type ImportColumns, type ImportField } from '@/lib/product-import';

const productTypeSchema = z.enum(['physical', 'digital', 'service', 'stocked', 'rental']);

const productInputSchema = z.object({
  sku: z.string().min(1).max(80),
  name: z.string().min(1).max(255),
  description: z.string().max(8000).optional(),
  longDescription: z.string().max(200000).optional(),
  productType: productTypeSchema.default('physical'),
  unit: z.string().max(40).default('each'),
  unitCost: z.number().min(0).default(0),
  sellPrice: z.number().min(0).default(0),
  openingQty: z.number().default(0),
  category: z.string().max(120).optional(),
  categoryId: z.string().uuid().optional().nullable(),
  brandId: z.string().uuid().optional().nullable(),
  openingLocationId: z.string().uuid().optional().nullable(),
  openingDate: z.string().max(10).optional(),
  assignLocationId: z.string().uuid().optional().nullable(),
  barcode: z.string().max(80).optional(),
  sellable: z.boolean().default(true),
  purchasable: z.boolean().default(true),
  taxStatus: z.enum(['standard', 'exempt', 'unknown']).default('unknown'),
  reorderLevel: z.number().min(0).optional().nullable(),
  reorderQty: z.number().min(0).optional().nullable(),
  revenueAccountCode: z.string().max(20).default('4000'),
  cogsAccountCode: z.string().max(20).default('5000'),
  inventoryAccountCode: z.string().max(20).default('5100'),
  expenseAccountCode: z.string().max(20).default('6800'),
  notes: z.string().max(2000).optional(),
  isActive: z.boolean().default(true),
  hireUnit: z.enum(['event', 'day', 'hour']).optional().nullable(),
  turnaroundHours: z.number().int().min(0).max(24 * 30).optional().nullable(),
  depositAmount: z.number().min(0).optional().nullable(),
  replacementPrice: z.number().min(0).optional().nullable(),
  tracksSerials: z.boolean().optional().default(false),
  /** A service billed up front and earned over these months. Left out: unchanged. */
  earnOverMonths: z.number().int().min(2, 'Enter 2 to 120 months, or leave it empty.').max(120, 'Enter 2 to 120 months, or leave it empty.').nullable().optional(),
});

export type ProductInput = z.infer<typeof productInputSchema>;

export interface ProductRow {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  longDescription: string | null;
  productType: string;
  unit: string;
  unitCost: number;
  sellPrice: number;
  qtyOnHand: number;
  isActive: string;
  category: string | null;
  categoryId: string | null;
  brandId: string | null;
  brandName: string | null;
  stockByLocation: { locationId: string | null; locationName: string; qty: number }[];
  locationSummary: string;
  barcode: string | null;
  sellable: boolean;
  purchasable: boolean;
  taxStatus: string;
  earnOverMonths: number | null;
  reorderLevel: number | null;
  reorderQty: number | null;
  revenueAccountCode: string;
  cogsAccountCode: string;
  inventoryAccountCode: string;
  expenseAccountCode: string;
  notes: string | null;
  imageKey: string | null;
  /** Browser-ready URL (public path or signed S3 URL) */
  imageUrl: string | null;
  movementCount: number;
  documentLineCount: number;
  canDelete: boolean;
  deleteReasons: string[];
  typeLocked: boolean;
  hireUnit: string | null;
  turnaroundHours: number | null;
  depositAmount: number | null;
  replacementPrice: number | null;
  kitComponents: {
    productId: string;
    sku: string;
    name: string;
    qty: number;
    sellPrice: number;
  }[];
  tracksSerials: boolean;
  serialCodes: string[];
  openLots: { id: string; locationId: string | null; qtyRemaining: number; unitCost: number; receivedOn: string }[];
}

export interface StockLevelRow {
  id: string;
  productId: string;
  sku: string;
  name: string;
  locationId: string | null;
  locationName: string;
  qtyOnHand: number;
  qtyOnRent: number;
  qtyInRepair: number;
  qtyInWash: number;
  qtyAvailable: number;
  productType: string;
  unitCost: number;
  stockValue: number;
  reorderLevel: number | null;
  belowReorder: boolean;
}

export interface StockMovementRow {
  id: string;
  movementDate: string;
  movementType: string;
  productId: string;
  sku: string;
  productName: string;
  quantity: number;
  unitCost: number;
  fromLocationId: string | null;
  toLocationId: string | null;
  referenceType: string | null;
  referenceId: string | null;
  memo: string | null;
}

export interface StockDocRow {
  id: string;
  docType: string;
  documentNumber: string;
  docDate: string;
  status: string;
  reason: string | null;
  lineCount: number;
}

function clean(v?: string | null) {
  const t = v?.trim();
  return t ? t : null;
}

function normalizeType(t: string): 'physical' | 'digital' | 'service' | 'rental' {
  if (t === 'stocked' || t === 'physical') return 'physical';
  if (t === 'digital') return 'digital';
  if (t === 'rental') return 'rental';
  return 'service';
}

/** Parent must be this tenant's listing with variants; brand must be this tenant's product brand. */
async function assertCatalogRefs(tenantId: string, catalog: CatalogFieldValues, selfId: string | null) {
  if (catalog.parentProductId) {
    const [parent] = await db()
      .select({ id: inventoryProducts.id, parentProductId: inventoryProducts.parentProductId, productOptions: inventoryProducts.productOptions })
      .from(inventoryProducts)
      .where(and(eq(inventoryProducts.tenantId, tenantId), eq(inventoryProducts.id, catalog.parentProductId), isNull(inventoryProducts.voidedAt)))
      .limit(1);
    if (!parent) throw new Error('The parent product was not found.');
    if (parent.parentProductId) throw new Error('Choose a parent listing, not another variant.');
    if (!Array.isArray(parent.productOptions) || !(parent.productOptions as unknown[]).length) {
      throw new Error('The parent must be a listing with variants (tick "Listing with variants" on it first).');
    }
  }
  if (catalog.parentProductId && catalog.parentProductId === selfId) throw new Error('A product cannot be a variant of itself.');
  if (catalog.productBrandId) {
    const [brand] = await db()
      .select({ id: inventoryProductBrands.id })
      .from(inventoryProductBrands)
      .where(and(eq(inventoryProductBrands.tenantId, tenantId), eq(inventoryProductBrands.id, catalog.productBrandId), isNull(inventoryProductBrands.voidedAt)))
      .limit(1);
    if (!brand) throw new Error('The product brand was not found.');
  }
}

function revalidateInventory() {
  revalidatePath('/inventory/products');
  revalidatePath('/inventory/categories');
  revalidatePath('/inventory/levels');
  revalidatePath('/inventory/ledger');
  revalidatePath('/inventory/transfers');
  revalidatePath('/inventory/adjustments');
  revalidatePath('/sales/invoices');
  revalidatePath('/purchase/purchases');
}

async function resolveAccount(tenantId: string, code: string) {
  const [account] = await db()
    .select({ id: accounts.id, code: accounts.code, type: accounts.type })
    .from(accounts)
    .where(and(eq(accounts.tenantId, tenantId), eq(accounts.code, code), isNull(accounts.voidedAt)))
    .limit(1);
  if (!account) throw new Error(`Account ${code} not found.`);
  return account;
}

// CoreGuard Step 2: the period check is guard G05 in the database (any posting dated in a locked month is refused).

async function requireTenantLocation(tenantId: string, locationId: string): Promise<void> {
  const [row] = await db()
    .select({ id: locations.id })
    .from(locations)
    .where(and(eq(locations.tenantId, tenantId), eq(locations.id, locationId), isNull(locations.voidedAt)))
    .limit(1);
  if (!row) throw new Error('Location not found.');
}


function mapProduct(
  row: Record<string, unknown>,
  extras: Partial<
    Pick<
      ProductRow,
      | 'qtyOnHand'
      | 'movementCount'
      | 'documentLineCount'
      | 'canDelete'
      | 'deleteReasons'
      | 'typeLocked'
      | 'imageUrl'
      | 'kitComponents'
      | 'tracksSerials'
      | 'serialCodes'
      | 'brandId'
      | 'brandName'
      | 'stockByLocation'
      | 'locationSummary'
      | 'openLots'
    >
  >,
): ProductRow {
  const type = normalizeType(String(row.productType ?? 'physical'));
  return {
    id: String(row.id),
    sku: String(row.sku),
    name: String(row.name),
    description: (row.description as string | null) ?? null,
    longDescription: (row.longDescription as string | null) ?? null,
    productType: type,
    unit: String(row.unit ?? 'each'),
    unitCost: Number(row.unitCost ?? 0),
    sellPrice: Number(row.sellPrice ?? 0),
    qtyOnHand: extras.qtyOnHand ?? 0,
    isActive: String(row.isActive ?? '1'),
    category: (row.category as string | null) ?? null,
    categoryId: (row.categoryId as string | null) ?? null,
    brandId: extras.brandId ?? (row.brandId as string | null) ?? null,
    brandName: extras.brandName ?? null,
    stockByLocation: extras.stockByLocation ?? [],
    locationSummary: extras.locationSummary ?? 'Unassigned',
    openLots: extras.openLots ?? [],
    barcode: (row.barcode as string | null) ?? null,
    sellable: row.sellable !== '0' && row.sellable !== false,
    purchasable: row.purchasable !== '0' && row.purchasable !== false,
    taxStatus: String(row.taxStatus ?? 'unknown'),
    reorderLevel: row.reorderLevel != null ? Number(row.reorderLevel) : null,
    reorderQty: row.reorderQty != null ? Number(row.reorderQty) : null,
    revenueAccountCode: String(row.revenueAccountCode ?? '4000'),
    cogsAccountCode: String(row.cogsAccountCode ?? '5000'),
    inventoryAccountCode: String(row.inventoryAccountCode ?? '5100'),
    expenseAccountCode: String(row.expenseAccountCode ?? '6800'),
    notes: (row.notes as string | null) ?? null,
    imageKey: (row.imageKey as string | null) ?? null,
    imageUrl: extras.imageUrl ?? null,
    movementCount: extras.movementCount ?? 0,
    documentLineCount: extras.documentLineCount ?? 0,
    canDelete: extras.canDelete ?? false,
    deleteReasons: extras.deleteReasons ?? [],
    typeLocked: extras.typeLocked ?? false,
    kitComponents: extras.kitComponents ?? [],
    tracksSerials: extras.tracksSerials ?? String(row.tracksSerials ?? '') === '1',
    serialCodes: extras.serialCodes ?? [],
    hireUnit: (row.hireUnit as string | null) ?? null,
    turnaroundHours: row.turnaroundHours != null && row.turnaroundHours !== '' ? Number(row.turnaroundHours) : null,
    depositAmount: row.depositAmount != null ? Number(row.depositAmount) : null,
    replacementPrice: row.replacementPrice != null ? Number(row.replacementPrice) : null,
    earnOverMonths: row.earnOverMonths != null ? Number(row.earnOverMonths) : null,
  };
}

export async function listProducts(filter?: {
  q?: string;
  productType?: string;
  status?: 'active' | 'inactive' | 'all';
  sort?: 'name' | 'sku' | 'type' | 'qty' | 'price';
  dir?: 'asc' | 'desc';
  physicalOnly?: boolean;
}): Promise<ProductRow[]> {
  const user = await requireTenantContext();
  const q = filter?.q?.trim() ?? '';
  // Default 'all' so newly seeded demos and archived items remain discoverable via search
  // when explicitly filtered; product list page passes status as needed.
  const status = filter?.status ?? 'active';
  const sort = filter?.sort ?? 'name';
  const dir = filter?.dir ?? 'asc';

  return withTenantContext(user.tenantId, async () => {
    const conditions = [eq(inventoryProducts.tenantId, user.tenantId), isNull(inventoryProducts.voidedAt)];
    if (status === 'active') conditions.push(eq(inventoryProducts.isActive, '1'));
    if (status === 'inactive') conditions.push(eq(inventoryProducts.isActive, '0'));
    if (filter?.productType && filter.productType !== 'all') {
      if (filter.productType === 'physical') {
        conditions.push(or(eq(inventoryProducts.productType, 'physical'), eq(inventoryProducts.productType, 'stocked'))!);
      } else {
        conditions.push(eq(inventoryProducts.productType, filter.productType));
      }
    }
    if (filter?.physicalOnly) {
      conditions.push(or(eq(inventoryProducts.productType, 'physical'), eq(inventoryProducts.productType, 'stocked'))!);
    }
    if (q) {
      const like = `%${q.toLowerCase()}%`;
      conditions.push(
        sql`(
          lower(${inventoryProducts.name}) like ${like}
          or lower(${inventoryProducts.sku}) like ${like}
          or lower(coalesce(${inventoryProducts.category}, '')) like ${like}
          or lower(coalesce(${inventoryProducts.barcode}, '')) like ${like}
          or lower(coalesce(${brands.name}, '')) like ${like}
        )`,
      );
    }

    const orderCol =
      sort === 'sku'
        ? inventoryProducts.sku
        : sort === 'type'
          ? inventoryProducts.productType
          : sort === 'price'
            ? inventoryProducts.sellPrice
            : inventoryProducts.name;

    const scope = await currentDimensionScope();
    if (scope.brandIds?.length) {
      conditions.push(
        or(isNull(inventoryProducts.brandId), inArray(inventoryProducts.brandId, scope.brandIds))!,
      );
    }

    const rows = await db()
      .select({
        product: inventoryProducts,
        brandName: brands.name,
      })
      .from(inventoryProducts)
      .leftJoin(brands, eq(brands.id, inventoryProducts.brandId))
      .where(and(...conditions))
      .orderBy(dir === 'desc' ? desc(orderCol) : asc(orderCol));

    const qtyRows = await db()
      .select({
        productId: inventoryStockLevels.productId,
        locationId: inventoryStockLevels.locationId,
        locationName: locations.name,
        qty: inventoryStockLevels.qtyOnHand,
      })
      .from(inventoryStockLevels)
      .leftJoin(locations, eq(locations.id, inventoryStockLevels.locationId))
      .where(eq(inventoryStockLevels.tenantId, user.tenantId));
    const stockMap = new Map<string, { locationId: string | null; locationName: string; qty: number }[]>();
    for (const r of qtyRows) {
      const list = stockMap.get(r.productId) ?? [];
      const locId = r.locationId ?? null;
      if (scope.locationIds?.length && locId && !scope.locationIds.includes(locId)) continue;
      list.push({
        locationId: locId,
        locationName: r.locationName?.trim() || (locId ? 'Location' : 'Unassigned'),
        qty: Number(r.qty ?? 0),
      });
      stockMap.set(r.productId, list);
    }
    const qtyMap = new Map(
      [...stockMap.entries()].map(([id, list]) => [id, list.reduce((s, x) => s + x.qty, 0)]),
    );

    const movRows = await db()
      .select({
        productId: inventoryMovements.productId,
        total: sql<number>`count(*)`,
      })
      .from(inventoryMovements)
      .where(eq(inventoryMovements.tenantId, user.tenantId))
      .groupBy(inventoryMovements.productId);
    const movMap = new Map(movRows.map((r) => [r.productId, Number(r.total)]));

    const lineRows = await db()
      .select({
        productId: businessDocumentLines.productId,
        total: sql<number>`count(*)`,
      })
      .from(businessDocumentLines)
      .where(and(eq(businessDocumentLines.tenantId, user.tenantId), isNull(businessDocumentLines.voidedAt)))
      .groupBy(businessDocumentLines.productId);
    const lineMap = new Map(
      lineRows.filter((r) => r.productId).map((r) => [r.productId as string, Number(r.total)]),
    );

    const { resolveProductImageUrl } = await import('@/lib/product-image');

    let result = await Promise.all(
      rows.map(async ({ product: row, brandName }) => {
        const mov = movMap.get(row.id) ?? 0;
        const docs = lineMap.get(row.id) ?? 0;
        const stockByLocation = stockMap.get(row.id) ?? [];
        const qty = qtyMap.get(row.id) ?? 0;
        const reasons: string[] = [];
        if (mov > 0) reasons.push(`Has ${mov} stock movement(s).`);
        if (docs > 0) reasons.push(`Used on ${docs} document line(s).`);
        if (Math.abs(qty) > 0.0001) reasons.push(`Qty on hand is ${qty} (adjust to zero first).`);
        const imageUrl = await resolveProductImageUrl(row.imageKey, user.tenantId);
        const locNames = stockByLocation.filter((s) => Math.abs(s.qty) > 0.0001).map((s) => s.locationName);
        return mapProduct(row as unknown as Record<string, unknown>, {
          qtyOnHand: qty,
          movementCount: mov,
          documentLineCount: docs,
          canDelete: reasons.length === 0,
          deleteReasons: reasons,
          typeLocked: mov > 0 || docs > 0,
          imageUrl,
          brandId: row.brandId ?? null,
          brandName: brandName ?? null,
          stockByLocation,
          locationSummary: locNames.length ? locNames.join(', ') : tracksStockQty(normalizeType(row.productType)) ? 'Unassigned' : '—',
        });
      }),
    );

    if (scope.locationIds?.length) {
      result = result.filter((p) => {
        if (!tracksStockQty(p.productType)) return true;
        if (!p.stockByLocation.length) return true;
        return p.stockByLocation.some((s) => !s.locationId || scope.locationIds!.includes(s.locationId));
      });
    }

    if (sort === 'qty') {
      result.sort((a, b) => (dir === 'desc' ? b.qtyOnHand - a.qtyOnHand : a.qtyOnHand - b.qtyOnHand));
    }

    const kitRows = await db()
      .select({
        kitProductId: rentalKitComponents.kitProductId,
        productId: rentalKitComponents.componentProductId,
        qty: rentalKitComponents.qty,
        sku: inventoryProducts.sku,
        name: inventoryProducts.name,
        sellPrice: inventoryProducts.sellPrice,
      })
      .from(rentalKitComponents)
      .innerJoin(inventoryProducts, eq(inventoryProducts.id, rentalKitComponents.componentProductId))
      .where(and(eq(rentalKitComponents.tenantId, user.tenantId), isNull(inventoryProducts.voidedAt)));
    const kitsByParent = new Map<string, ProductRow['kitComponents']>();
    for (const row of kitRows) {
      const list = kitsByParent.get(row.kitProductId) ?? [];
      list.push({
        productId: row.productId,
        sku: row.sku,
        name: row.name,
        qty: Number(row.qty),
        sellPrice: Number(row.sellPrice),
      });
      kitsByParent.set(row.kitProductId, list);
    }
    for (const product of result) {
      product.kitComponents = kitsByParent.get(product.id) ?? [];
    }

    const serialRows = await db()
      .select({
        productId: rentalSerials.productId,
        serialCode: rentalSerials.serialCode,
      })
      .from(rentalSerials)
      .where(eq(rentalSerials.tenantId, user.tenantId));
    const serialsByProduct = new Map<string, string[]>();
    for (const row of serialRows) {
      const list = serialsByProduct.get(row.productId) ?? [];
      list.push(row.serialCode);
      serialsByProduct.set(row.productId, list);
    }
    for (const product of result) {
      product.serialCodes = serialsByProduct.get(product.id) ?? [];
      product.tracksSerials = product.tracksSerials || (product.serialCodes.length > 0);
    }

    return result;
  });
}

function parseKitComponents(formData: FormData): { productId: string; qty: number }[] {
  const ids = formData.getAll('kitComponentId').map((v) => String(v));
  const qtys = formData.getAll('kitComponentQty').map((v) => String(v));
  const out: { productId: string; qty: number }[] = [];
  for (let i = 0; i < ids.length; i++) {
    const productId = ids[i] ?? '';
    const qty = Number(String(qtys[i] ?? '1').replace(/[^0-9.-]/g, '')) || 0;
    if (!productId || qty <= 0) continue;
    out.push({ productId, qty });
  }
  return out;
}

async function replaceKitComponents(
  tenantId: string,
  kitProductId: string,
  items: { productId: string; qty: number }[],
) {
  await db()
    .delete(rentalKitComponents)
    .where(
      and(eq(rentalKitComponents.tenantId, tenantId), eq(rentalKitComponents.kitProductId, kitProductId)),
    );
  const seen = new Set<string>();
  for (const item of items) {
    if (item.productId === kitProductId || seen.has(item.productId)) continue;
    seen.add(item.productId);
    await db().insert(rentalKitComponents).values({
      tenantId,
      kitProductId,
      componentProductId: item.productId,
      qty: item.qty.toFixed(4),
    });
  }
}

function parseSerialCodes(formData: FormData): string[] {
  return String(formData.get('serialCodes') ?? '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

async function replaceSerials(tenantId: string, productId: string, codes: string[]) {
  const existing = await db()
    .select()
    .from(rentalSerials)
    .where(and(eq(rentalSerials.tenantId, tenantId), eq(rentalSerials.productId, productId)));
  const wanted = new Set(codes);
  for (const row of existing) {
    if (!wanted.has(row.serialCode) && row.status === 'available') {
      await db().delete(rentalSerials).where(eq(rentalSerials.id, row.id));
    }
  }
  const have = new Set(existing.map((r) => r.serialCode));
  for (const code of codes) {
    if (have.has(code)) continue;
    await db().insert(rentalSerials).values({
      tenantId,
      productId,
      serialCode: code,
      status: 'available',
    });
  }
}

export async function getProduct(id: string): Promise<ProductRow | null> {
  const rows = await listProducts({ status: 'all' });
  const found = rows.find((r) => r.id === id) ?? null;
  if (!found) return null;
  const user = await requireTenantContext();
  const openLots = await withTenantContext(user.tenantId, () => listOpenLots(user.tenantId, id));
  return { ...found, openLots };
}

export async function listPhysicalProductOptions(): Promise<
  { id: string; sku: string; name: string; unitCost: number; sellPrice: number; qtyOnHand: number }[]
> {
  const rows = await listProducts({ physicalOnly: true, status: 'active' });
  return rows.map((r) => ({
    id: r.id,
    sku: r.sku,
    name: r.name,
    unitCost: r.unitCost,
    sellPrice: r.sellPrice,
    qtyOnHand: r.qtyOnHand,
  }));
}

export async function listProductDimensionOptions(): Promise<{
  brands: { id: string; name: string }[];
  locations: { id: string; name: string; brandId: string | null }[];
}> {
  const user = await requireTenantContext();
  const scope = await currentDimensionScope();
  return withTenantContext(user.tenantId, async () => {
    const brandRows = await db()
      .select({ id: brands.id, name: brands.name })
      .from(brands)
      .where(and(eq(brands.tenantId, user.tenantId), isNull(brands.voidedAt)))
      .orderBy(asc(brands.name));
    const locationRows = await db()
      .select({
        id: locations.id,
        name: locations.name,
        brandId: locations.brandId,
        locationType: locations.locationType,
      })
      .from(locations)
      .where(and(eq(locations.tenantId, user.tenantId), isNull(locations.voidedAt)))
      .orderBy(asc(locations.name));
    return {
      brands: brandRows.filter((b) => !scope.brandIds?.length || scope.brandIds.includes(b.id)),
      locations: locationRows
        .filter((l) => l.locationType !== 'on_rent' && l.locationType !== 'repair' && l.locationType !== 'wash')
        .filter((l) => !scope.locationIds?.length || scope.locationIds.includes(l.id))
        .map((l) => ({ id: l.id, name: l.name, brandId: l.brandId ?? null })),
    };
  });
}

async function assertProductBrandAndLocation(
  tenantId: string,
  brandId: string | null,
  locationId: string | null,
) {
  if (brandId) {
    const [brand] = await db()
      .select({ id: brands.id })
      .from(brands)
      .where(and(eq(brands.id, brandId), eq(brands.tenantId, tenantId), isNull(brands.voidedAt)))
      .limit(1);
    if (!brand) throw new Error('Selected brand was not found.');
  }
  if (locationId) {
    const [loc] = await db()
      .select({ id: locations.id, locationType: locations.locationType })
      .from(locations)
      .where(and(eq(locations.id, locationId), eq(locations.tenantId, tenantId), isNull(locations.voidedAt)))
      .limit(1);
    if (!loc) throw new Error('Selected location was not found.');
    if (loc.locationType === 'on_rent' || loc.locationType === 'repair' || loc.locationType === 'wash') {
      throw new Error('Pick a shop or warehouse, not wash/repair/on-rent.');
    }
  }
  await assertDimensionScope({ brandId, locationId });
}

/** Moves stock that has no location to `locationId`: on hand, its lots, and a transfer movement (CG-I01, CG-I02). */
async function moveUnassignedStock(tenantId: string, userId: string, productId: string, locationId: string) {
  await lockProductStock(tenantId, productId);
  const [unassigned] = await db()
    .select()
    .from(inventoryStockLevels)
    .where(
      and(
        eq(inventoryStockLevels.tenantId, tenantId),
        eq(inventoryStockLevels.productId, productId),
        sql`${inventoryStockLevels.locationId} is null`,
      ),
    )
    .limit(1);
  if (!unassigned) return;
  const [target] = await db()
    .select()
    .from(inventoryStockLevels)
    .where(
      and(
        eq(inventoryStockLevels.tenantId, tenantId),
        eq(inventoryStockLevels.productId, productId),
        eq(inventoryStockLevels.locationId, locationId),
      ),
    )
    .limit(1);
  if (target) {
    await db()
      .update(inventoryStockLevels)
      .set({
        qtyOnHand: (Number(target.qtyOnHand) + Number(unassigned.qtyOnHand)).toFixed(4),
        updatedAt: new Date(),
      })
      .where(eq(inventoryStockLevels.id, target.id));
    await db().delete(inventoryStockLevels).where(eq(inventoryStockLevels.id, unassigned.id));
  } else {
    await db()
      .update(inventoryStockLevels)
      .set({ locationId, updatedAt: new Date() })
      .where(eq(inventoryStockLevels.id, unassigned.id));
  }
  await db()
    .update(inventoryCostLayers)
    .set({ locationId, updatedAt: new Date() })
    .where(
      and(
        eq(inventoryCostLayers.tenantId, tenantId),
        eq(inventoryCostLayers.productId, productId),
        isNull(inventoryCostLayers.locationId),
        isNull(inventoryCostLayers.voidedAt),
      ),
    );
  const qty = Number(unassigned.qtyOnHand);
  if (qty === 0) return;
  // A transfer's quantity is positive: negative unassigned stock is a transfer out of the location.
  await recordMovements([{
    tenantId,
    userId,
    movementType: 'transfer',
    productId,
    quantity: Math.abs(qty).toFixed(4),
    fromLocationId: qty > 0 ? null : locationId,
    toLocationId: qty > 0 ? locationId : null,
    referenceType: 'assign_location',
    referenceId: productId,
    memo: 'Unassigned stock given a location',
    movementDate: sriLankaToday(),
  }]);
}

async function applyCategory(tenantId: string, parsed: ProductInput): Promise<void> {
  if (parsed.categoryId) {
    const [row] = await db()
      .select({ id: inventoryProductCategories.id, name: inventoryProductCategories.name })
      .from(inventoryProductCategories)
      .where(
        and(
          eq(inventoryProductCategories.tenantId, tenantId),
          eq(inventoryProductCategories.id, parsed.categoryId),
          isNull(inventoryProductCategories.voidedAt),
        ),
      )
      .limit(1);
    if (!row) throw new Error('Category was not found.');
    parsed.category = row.name;
    parsed.categoryId = row.id;
    return;
  }
  const name = parsed.category?.trim();
  if (!name) {
    parsed.category = undefined;
    parsed.categoryId = null;
    return;
  }
  const [row] = await db()
    .select({ id: inventoryProductCategories.id, name: inventoryProductCategories.name })
    .from(inventoryProductCategories)
    .where(
      and(
        eq(inventoryProductCategories.tenantId, tenantId),
        sql`lower(${inventoryProductCategories.name}) = lower(${name})`,
        isNull(inventoryProductCategories.voidedAt),
      ),
    )
    .limit(1);
  parsed.category = name;
  parsed.categoryId = row?.id ?? null;
}

function formToProductInput(formData: FormData): ProductInput {
  return {
    sku: String(formData.get('sku') ?? ''),
    name: String(formData.get('name') ?? ''),
    description: String(formData.get('description') ?? ''),
    longDescription: String(formData.get('longDescription') ?? ''),
    productType: (String(formData.get('productType') ?? 'physical') as ProductInput['productType']) || 'physical',
    unit: String(formData.get('unit') ?? 'each'),
    unitCost: Number(String(formData.get('unitCost') ?? '0').replace(/[^0-9.-]/g, '')) || 0,
    sellPrice: Number(String(formData.get('sellPrice') ?? '0').replace(/[^0-9.-]/g, '')) || 0,
    openingQty: Number(String(formData.get('openingQty') ?? '0').replace(/[^0-9.-]/g, '')) || 0,
    category: String(formData.get('category') ?? ''),
    categoryId: String(formData.get('categoryId') ?? '').trim() || null,
    brandId: String(formData.get('brandId') ?? '').trim() || null,
    openingLocationId: String(formData.get('openingLocationId') ?? '').trim() || null,
    openingDate: String(formData.get('openingDate') ?? '').trim() || undefined,
    assignLocationId: String(formData.get('assignLocationId') ?? '').trim() || null,
    barcode: String(formData.get('barcode') ?? ''),
    sellable: formData.get('sellable') === 'on' || formData.get('sellable') === '1' || formData.get('sellable') === 'true',
    purchasable:
      formData.get('purchasable') === 'on' ||
      formData.get('purchasable') === '1' ||
      formData.get('purchasable') === 'true',
    taxStatus: (String(formData.get('taxStatus') ?? 'unknown') as ProductInput['taxStatus']) || 'unknown',
    reorderLevel: String(formData.get('reorderLevel') ?? '')
      ? Number(String(formData.get('reorderLevel')).replace(/[^0-9.-]/g, ''))
      : null,
    reorderQty: String(formData.get('reorderQty') ?? '')
      ? Number(String(formData.get('reorderQty')).replace(/[^0-9.-]/g, ''))
      : null,
    revenueAccountCode: String(formData.get('revenueAccountCode') ?? '4000') || '4000',
    cogsAccountCode: String(formData.get('cogsAccountCode') ?? '5000') || '5000',
    inventoryAccountCode: String(formData.get('inventoryAccountCode') ?? '5100') || '5100',
    expenseAccountCode: String(formData.get('expenseAccountCode') ?? '6800') || '6800',
    notes: String(formData.get('notes') ?? ''),
    isActive: formData.get('isActive') !== '0' && formData.get('status') !== 'inactive',
    hireUnit: (['event', 'day', 'hour'].includes(String(formData.get('hireUnit') ?? ''))
      ? (String(formData.get('hireUnit')) as 'event' | 'day' | 'hour')
      : null),
    turnaroundHours: String(formData.get('turnaroundHours') ?? '')
      ? parseInt(String(formData.get('turnaroundHours')), 10)
      : null,
    depositAmount: String(formData.get('depositAmount') ?? '')
      ? Number(String(formData.get('depositAmount')).replace(/[^0-9.-]/g, ''))
      : null,
    replacementPrice: String(formData.get('replacementPrice') ?? '')
      ? Number(String(formData.get('replacementPrice')).replace(/[^0-9.-]/g, ''))
      : null,
    tracksSerials: formData.get('tracksSerials') === 'on' || formData.get('tracksSerials') === '1',
    earnOverMonths: formData.has('earnOverMonths') ? Math.round(Number(String(formData.get('earnOverMonths')).replace(/[^0-9.]/g, ''))) || null : undefined,
  };
}

function toProductValues(tenantId: string, parsed: ProductInput) {
  const type = normalizeType(parsed.productType);
  return {
    tenantId,
    sku: parsed.sku.trim(),
    name: parsed.name.trim(),
    description: sanitizeProductHtml(parsed.description) || null,
    longDescription: sanitizeProductHtml(parsed.longDescription) || null,
    productType: type,
    unit: normalizeProductUnit(parsed.unit),
    unitCost: parsed.unitCost.toFixed(2),
    sellPrice: parsed.sellPrice.toFixed(2),
    category: clean(parsed.category),
    categoryId: parsed.categoryId || null,
    brandId: parsed.brandId || null,
    barcode: clean(parsed.barcode),
    sellable: parsed.sellable ? '1' : '0',
    purchasable: parsed.purchasable ? '1' : '0',
    taxStatus: parsed.taxStatus,
    reorderLevel:
      tracksStockQty(type) && parsed.reorderLevel != null ? parsed.reorderLevel.toFixed(4) : null,
    reorderQty: tracksStockQty(type) && parsed.reorderQty != null ? parsed.reorderQty.toFixed(4) : null,
    revenueAccountCode:
      type === 'rental' ? parsed.revenueAccountCode || '4400' : parsed.revenueAccountCode || '4000',
    cogsAccountCode: parsed.cogsAccountCode || '5000',
    inventoryAccountCode: parsed.inventoryAccountCode || '5100',
    expenseAccountCode: parsed.expenseAccountCode || '6800',
    notes: clean(parsed.notes),
    isActive: parsed.isActive ? '1' : '0',
    hireUnit: type === 'rental' ? parsed.hireUnit || 'event' : null,
    turnaroundHours:
      type === 'rental' && parsed.turnaroundHours != null ? String(parsed.turnaroundHours) : null,
    depositAmount:
      type === 'rental' && parsed.depositAmount != null ? parsed.depositAmount.toFixed(2) : null,
    replacementPrice:
      type === 'rental' && parsed.replacementPrice != null ? parsed.replacementPrice.toFixed(2) : null,
    tracksSerials: type === 'rental' && parsed.tracksSerials ? '1' : '0',
    earnOverMonths: type === 'physical' ? null : parsed.earnOverMonths,
    updatedAt: new Date(),
  };
}

/**
 * Quick-create product from free-text sales lines (quote/SO/invoice).
 * Default type: service. Returns product pick fields for linking the line.
 */
export async function createQuickProduct(input: {
  name: string;
  productType?: 'physical' | 'digital' | 'service' | 'rental';
  sellPrice?: number;
  unitCost?: number;
}): Promise<{
  ok: boolean;
  error?: string;
  product?: {
    id: string;
    sku: string;
    name: string;
    sellPrice: number;
    unitCost: number;
    productType: string;
    barcode: string | null;
    imageUrl: string | null;
  };
}> {
  try {
    const name = input.name.trim();
    if (!name) return { ok: false, error: 'Name is required.' };
    const type = normalizeType(input.productType ?? 'service');
    const sellPrice = Math.max(0, Number(input.sellPrice) || 0);
    const unitCost = Math.max(0, Number(input.unitCost) || 0);
    await assertModuleWrite('inventory');
    const user = await requireTenantContext();

    const product = await withTenantContext(user.tenantId, async () => {
      const base = name
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 12);
      const stamp = Date.now().toString(36).toUpperCase().slice(-4);
      let sku = `Q-${base || 'ITEM'}-${stamp}`.slice(0, 40);

      for (let i = 0; i < 5; i++) {
        const trySku = i === 0 ? sku : `${sku.slice(0, 36)}-${i}`;
        const [dup] = await db()
          .select({ id: inventoryProducts.id })
          .from(inventoryProducts)
          .where(
            and(
              eq(inventoryProducts.tenantId, user.tenantId),
              sql`lower(${inventoryProducts.sku}) = lower(${trySku})`,
              isNull(inventoryProducts.voidedAt),
            ),
          )
          .limit(1);
        if (!dup) {
          sku = trySku;
          break;
        }
      }

      const [created] = await db()
        .insert(inventoryProducts)
        .values(
          toProductValues(user.tenantId, {
            sku,
            name,
            description: name,
            productType: type,
            unit: 'each',
            unitCost,
            sellPrice,
            openingQty: 0,
            category: type === 'service' ? 'Services' : type === 'digital' ? 'Digital' : 'General',
            categoryId: null,
            barcode: '',
            sellable: true,
            purchasable: type === 'physical' || type === 'rental',
            taxStatus: 'standard',
            reorderLevel: null,
            reorderQty: null,
            revenueAccountCode: type === 'rental' ? '4400' : '4000',
            cogsAccountCode: '5000',
            inventoryAccountCode: '5100',
            expenseAccountCode: '6800',
            notes: 'Quick-created from sales document free-text line',
            isActive: true,
            tracksSerials: false,
          }),
        )
        .returning({
          id: inventoryProducts.id,
          sku: inventoryProducts.sku,
          name: inventoryProducts.name,
          sellPrice: inventoryProducts.sellPrice,
          unitCost: inventoryProducts.unitCost,
          productType: inventoryProducts.productType,
        });

      if (tracksStockQty(type)) {
        await db().insert(inventoryStockLevels).values({
          tenantId: user.tenantId,
          productId: created.id,
          locationId: null,
          qtyOnHand: '0',
        });
      }

      await db().insert(auditLog).values({
        tenantId: user.tenantId,
        userId: user.id,
        action: 'CREATE',
        tableName: 'inventory_products',
        recordId: created.id,
        newValues: { sku: created.sku, name: created.name, productType: type, source: 'quick' },
        notes: 'Quick-created product from free-text line.',
      });

      return created;
    });

    revalidatePath('/inventory/products');
    revalidatePath('/sales/quotations');
    revalidatePath('/sales/orders');
    revalidatePath('/sales/invoices');
    revalidatePath('/pos');

    return {
      ok: true,
      product: {
        id: product.id,
        sku: product.sku,
        name: product.name,
        sellPrice: Number(product.sellPrice),
        unitCost: Number(product.unitCost),
        productType: product.productType,
        barcode: null,
        imageUrl: null,
      },
    };
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Could not create product.') };
  }
}

function isNextRedirect(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      'digest' in error &&
      String((error as { digest: unknown }).digest).startsWith('NEXT_REDIRECT'),
  );
}

export async function createProductFromForm(
  formData: FormData,
): Promise<{ ok: false; error: string } | void> {
  try {
    await createProductFromFormInner(formData);
  } catch (error) {
    if (isNextRedirect(error)) throw error;
    return { ok: false, error: userMessageForError(error, 'Could not save product.') };
  }
}

/**
 * Saves one new product with its opening stock: stock level, cost lot, journal and movement. The product form and the
 * product import both use it, inside their own transaction and once-per-form key.
 */
async function saveNewProduct(
  user: { id: string; tenantId: string },
  operationKey: string,
  parsed: ProductInput,
  { type, catalog = null, formData }: {
    type: ReturnType<typeof normalizeType>;
    catalog?: ReturnType<typeof catalogValuesFromForm>;
    formData?: FormData;
  },
): Promise<string> {
  await applyCategory(user.tenantId, parsed);
  await assertProductBrandAndLocation(user.tenantId, parsed.brandId ?? null, parsed.openingLocationId ?? null);
  if (catalog) await assertCatalogRefs(user.tenantId, catalog, null);
  const [dup] = await db()
    .select({ id: inventoryProducts.id })
    .from(inventoryProducts)
    .where(
      and(
        eq(inventoryProducts.tenantId, user.tenantId),
        sql`lower(${inventoryProducts.sku}) = lower(${parsed.sku.trim()})`,
        isNull(inventoryProducts.voidedAt),
      ),
    )
    .limit(1);
  if (dup) throw new Error('SKU already exists.');

  const [product] = await db()
    .insert(inventoryProducts)
    .values({ ...toProductValues(user.tenantId, { ...parsed, productType: type }), ...(catalog ? catalogColumns(catalog) : {}) })
    .returning({ id: inventoryProducts.id });
  const audit = {
    tableName: 'inventory_products',
    recordId: product.id,
    newValues: { sku: parsed.sku, name: parsed.name, productType: type },
    notes: 'Created product.',
  };
  let transactionId: string | null = null;

  if (type === 'rental' && formData) {
    await replaceKitComponents(user.tenantId, product.id, parseKitComponents(formData));
    await replaceSerials(user.tenantId, product.id, parsed.tracksSerials ? parseSerialCodes(formData) : []);
  }

  const photo = formData?.get('photo');
  if (photo instanceof File && photo.size > 0) {
    const { saveProductPhoto } = await import('@/lib/product-image');
    const { imageKey } = await saveProductPhoto({
      tenantId: user.tenantId,
      productId: product.id,
      file: photo,
    });
    await db()
      .update(inventoryProducts)
      .set({ imageKey, updatedAt: new Date() })
      .where(eq(inventoryProducts.id, product.id));
  }

  if (tracksStockQty(type)) {
    const openingLocationId = parsed.openingLocationId || null;
    const locRows = await db()
      .select({ id: locations.id, locationType: locations.locationType })
      .from(locations)
      .where(and(eq(locations.tenantId, user.tenantId), isNull(locations.voidedAt)));
    const operational = locRows.filter(
      (l) => l.locationType !== 'on_rent' && l.locationType !== 'repair' && l.locationType !== 'wash',
    );
    if (operational.length > 0 && parsed.openingQty > 0 && !openingLocationId) {
      throw new Error('Pick a location for opening stock.');
    }
    await assertProductBrandAndLocation(user.tenantId, parsed.brandId ?? null, openingLocationId);
    await db().insert(inventoryStockLevels).values({
      tenantId: user.tenantId,
      productId: product.id,
      locationId: openingLocationId,
      qtyOnHand: parsed.openingQty.toFixed(4),
    });
    if (parsed.openingQty > 0) {
      const openDate = openingStockDate(parsed.openingDate);
      await receiveCostLayer({
        tenantId: user.tenantId,
        productId: product.id,
        locationId: openingLocationId,
        qty: parsed.openingQty,
        unitCost: parsed.unitCost,
        date: openDate,
        sourceType: 'opening',
        sourceId: product.id,
      });
      // P0: capitalise opening inventory (Dr 5100 / Cr Owner Equity 3000)
      const glLines = buildOpeningStockPosting({
        quantity: parsed.openingQty,
        unitCost: parsed.unitCost,
        inventoryAccountCode: parsed.inventoryAccountCode || '5100',
        memo: `Opening stock ${parsed.sku}`,
      });
      if (glLines.length > 0) {
        const posted = await postOperation({
          tenantId: user.tenantId,
          userId: user.id,
          operationKey: childKey(operationKey, 'opening'),
          kind: 'opening_balance',
          source: { kind: 'opening_stock', id: product.id },
          date: openDate,
          transaction: {
            accountingType: 'adjustment',
            direction: 'move_money',
            party: 'Opening balance',
            description: `Opening stock ${parsed.sku} ${parsed.name}`.slice(0, 1000),
            paymentMethod: 'Credit',
            paymentAccountId: (await resolveAccount(user.tenantId, '5100')).id,
            categoryCode: '5100',
            categoryName: 'Inventory',
            categoryConfidence: '1.00',
            categorySource: 'document',
            invoiceRef: parsed.sku,
            notes: 'Opening stock capitalisation',
          },
          memo: `Opening stock ${parsed.sku}`,
          lines: await ledgerLines(user.tenantId, glLines),
          audit,
        });
        transactionId = posted.transactionId;
      }
      await recordMovements([{
        tenantId: user.tenantId,
        userId: user.id,
        movementType: 'adjustment',
        productId: product.id,
        quantity: parsed.openingQty.toFixed(4),
        unitCost: parsed.unitCost.toFixed(2),
        toLocationId: openingLocationId,
        referenceType: 'opening',
        referenceId: product.id,
        sourceLineId: product.id,
        transactionId,
        memo: 'Opening stock',
        movementDate: openDate,
      }]);
    }
  }

  // The opening entry already wrote this row.
  if (!transactionId) await db().insert(auditLog).values({ tenantId: user.tenantId, userId: user.id, action: 'CREATE', ...audit });
  return product.id;
}

async function createProductFromFormInner(formData: FormData): Promise<void> {
  await assertModuleWrite('inventory');
  const parsed = productInputSchema.parse(formToProductInput(formData));
  const catalog = catalogValuesFromForm(formData);
  // A parent listing with variants never holds stock itself (WP1).
  const type = catalog?.isParentListing ? 'service' : normalizeType(parsed.productType);
  const user = await requireTenantContext();
  const operationKey = String(formData.get('idempotencyKey') ?? '');

  // One DB transaction for the whole action (CoreGuard §4.2): product, stock, cost layer, movement and the
  // opening-stock journal commit together or not at all, once per form.
  const created = await withTenantContext(user.tenantId, () =>
    oncePerForm({ tenantId: user.tenantId, operationKey, kind: 'product', request: { parsed, catalog } }, async () => {
      const id = await saveNewProduct(user, operationKey, parsed, { type, catalog, formData });
      return { ok: true, id };
    }),
  );

  await notifyCommerce(user.tenantId, [created.id], 'product');
  revalidateInventory();
  const { redirect } = await import('next/navigation');
  redirect('/inventory/products?flash=created');
}

/** What the file would do, read and checked against the company. The preview shows it and the import runs it again. */
async function planProductImport(user: { id: string; tenantId: string }, formData: FormData) {
  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) throw new Error('Choose a CSV or Excel file.');
  if (file.size > 5 * 1024 * 1024) throw new Error('The file is larger than 5 MB. Split it and import the parts.');
  let sheet: ReturnType<typeof loadWorkbookMatrix>;
  try {
    sheet = loadWorkbookMatrix(new Uint8Array(await file.arrayBuffer()), file.name, undefined, { keepBlankRows: true });
  } catch {
    throw new Error('Could not read this file. Save it as .xlsx or .csv without a password, then choose it again.');
  }
  const headerRow = findHeaderRow(sheet.matrix);
  const header = (sheet.matrix[headerRow] ?? []).map((h) => String(h ?? '').trim());
  if (!header.some(Boolean)) throw new Error('The first sheet of this file is empty.');
  const chosen = String(formData.get('columns') ?? '');
  const columns: ImportColumns = chosen
    ? z.partialRecord(z.enum(IMPORT_FIELDS.map((f) => f.key) as [ImportField, ...ImportField[]]), z.number().int().min(0).max(header.length - 1)).parse(JSON.parse(chosen))
    : matchColumns(header);
  const missing = IMPORT_FIELDS.filter((f) => 'required' in f && columns[f.key] == null).map((f) => f.label);
  const rows = missing.length ? [] : readRows(sheet.matrix, headerRow, columns, sheet.firstRow);
  if (rows.length > IMPORT_MAX_ROWS) throw new Error(`The file has ${rows.length} products. Import up to ${IMPORT_MAX_ROWS} at a time.`);

  const existing = new Set((await db().select({ sku: sql<string>`lower(${inventoryProducts.sku})` }).from(inventoryProducts)
    .where(and(eq(inventoryProducts.tenantId, user.tenantId), isNull(inventoryProducts.voidedAt)))).map((r) => r.sku));
  const brandIds = new Map((await db().select({ id: brands.id, name: brands.name }).from(brands)
    .where(and(eq(brands.tenantId, user.tenantId), isNull(brands.voidedAt)))).map((r) => [r.name.trim().toLowerCase(), r.id]));
  const categories = new Set((await db().select({ name: inventoryProductCategories.name }).from(inventoryProductCategories)
    .where(and(eq(inventoryProductCategories.tenantId, user.tenantId), isNull(inventoryProductCategories.voidedAt)))).map((r) => r.name.trim().toLowerCase()));

  const newCategories = new Map<string, string>();
  const planned = rows.map((r) => {
    const exists = existing.has(r.sku.toLowerCase());
    const problems = exists ? [] : [...r.problems];
    if (!exists && r.brand && !brandIds.has(r.brand.toLowerCase())) problems.push(`Brand "${r.brand}" is not in BookOne. Add it under Company, or clear it.`);
    const status = exists ? ('exists' as const) : problems.length ? ('problem' as const) : ('new' as const);
    if (status === 'new' && r.category && !categories.has(r.category.toLowerCase())) newCategories.set(r.category.toLowerCase(), r.category);
    // The same function that posts the value, so the preview and the journal cannot differ.
    const value = r.openingQty > 0
      ? Number(buildOpeningStockPosting({ quantity: r.openingQty, unitCost: r.unitCost, inventoryAccountCode: '5100', memo: '' })[0]?.amount ?? 0)
      : 0;
    return { ...r, problems, status, value, brandId: r.brand ? brandIds.get(r.brand.toLowerCase()) ?? null : null };
  });
  const fresh = planned.filter((r) => r.status === 'new');
  const summary = {
    create: fresh.length,
    skip: planned.filter((r) => r.status === 'exists').length,
    problems: planned.filter((r) => r.status === 'problem').length,
    withStock: fresh.filter((r) => r.openingQty > 0).length,
    noCost: fresh.filter((r) => r.openingQty > 0 && r.value === 0).length,
    stockValue: Number(fresh.reduce((sum, r) => sum + r.value, 0).toFixed(2)),
  };
  return { header, columns, missing, rows: planned, newCategories: [...newCategories.values()], summary };
}

export type ProductImportPreview = Awaited<ReturnType<typeof planProductImport>>;

/** Reads the file and says what it would add. Saves nothing. */
export async function previewProductImport(formData: FormData): Promise<{ ok: true; data: ProductImportPreview } | { ok: false; error: string }> {
  try {
    await assertModuleWrite('inventory');
    const user = await requireTenantContext();
    return { ok: true, data: await withTenantContext(user.tenantId, () => planProductImport(user, formData)) };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not read the file.') };
  }
}

/** Adds every new product of the file with its opening stock, or none of them. */
export async function importProducts(formData: FormData): Promise<{ ok: true; created: number; skipped: number; stockValue: number } | { ok: false; error: string }> {
  try {
    await assertModuleWrite('inventory');
    const user = await requireTenantContext();
    const operationKey = String(formData.get('idempotencyKey') ?? '');
    const file = formData.get('file');
    const request = {
      file: file instanceof File ? createHash('sha256').update(new Uint8Array(await file.arrayBuffer())).digest('hex') : null,
      columns: String(formData.get('columns') ?? ''),
      openingDate: String(formData.get('openingDate') ?? ''),
      openingLocationId: String(formData.get('openingLocationId') ?? ''),
      expected: String(formData.get('expected') ?? ''),
    };
    const done = await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey, kind: 'product_import', request }, async () => {
        const plan = await planProductImport(user, formData);
        if (plan.missing.length) throw new Error(`Choose the column for: ${plan.missing.join(', ')}.`);
        if (plan.summary.problems) throw new Error('Some rows have a problem. Correct the file and choose it again.');
        if (!plan.summary.create) throw new Error('Every product in this file is already in BookOne.');
        if (request.expected !== JSON.stringify(plan.summary)) throw new Error('Something changed since the check. Check the file again.');
        if (plan.summary.withStock && !request.openingDate) throw new Error('Choose the opening stock date.');
        const openingDate = plan.summary.withStock ? openingStockDate(request.openingDate) : undefined;

        for (const name of plan.newCategories) {
          const [row] = await db().insert(inventoryProductCategories)
            .values({ tenantId: user.tenantId, name, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'category' })
            .returning({ id: inventoryProductCategories.id });
          await db().insert(auditLog).values({
            tenantId: user.tenantId, userId: user.id, action: 'CREATE', tableName: 'inventory_product_categories', recordId: row.id,
            newValues: { name }, notes: 'Created product category from a product import.',
          });
        }
        const ids: string[] = [];
        for (const r of plan.rows.filter((x) => x.status === 'new')) {
          const parsed = productInputSchema.parse({
            sku: r.sku, name: r.name, description: r.description, productType: r.productType, unit: r.unit, unitCost: r.unitCost, sellPrice: r.sellPrice,
            openingQty: r.openingQty, category: r.category, brandId: r.brandId, barcode: r.barcode, reorderLevel: r.reorderLevel,
            openingLocationId: r.openingQty > 0 ? request.openingLocationId || null : null, openingDate,
          });
          ids.push(await saveNewProduct(user, childKey(operationKey, `product ${r.sku.toLowerCase()}`), parsed, { type: r.productType }));
        }
        return { ok: true, ids, created: ids.length, skipped: plan.summary.skip, stockValue: plan.summary.stockValue };
      }),
    );
    await notifyCommerce(user.tenantId, done.ids, 'product');
    revalidateInventory();
    return { ok: true, created: done.created, skipped: done.skipped, stockValue: done.stockValue };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not import the products.') };
  }
}

export async function updateProductFromForm(
  formData: FormData,
): Promise<{ ok: false; error: string } | void> {
  try {
    await updateProductFromFormInner(formData);
  } catch (error) {
    if (isNextRedirect(error)) throw error;
    return { ok: false, error: userMessageForError(error, 'Could not save product.') };
  }
}

async function updateProductFromFormInner(formData: FormData): Promise<void> {
  await assertModuleWrite('inventory');
  const id = String(formData.get('id') ?? '');
  if (!id) throw new Error('Missing product id.');
  const parsed = productInputSchema.parse(formToProductInput(formData));
  const catalog = catalogValuesFromForm(formData, id);
  const type = catalog?.isParentListing ? 'service' : normalizeType(parsed.productType);
  const user = await requireTenantContext();

  await withTenantContext(user.tenantId, async () => {
    await applyCategory(user.tenantId, parsed);
    if (catalog) await assertCatalogRefs(user.tenantId, catalog, id);
    const [existing] = await db()
      .select()
      .from(inventoryProducts)
      .where(and(eq(inventoryProducts.tenantId, user.tenantId), eq(inventoryProducts.id, id), isNull(inventoryProducts.voidedAt)))
      .limit(1);
    if (!existing) throw new Error('Product not found.');

    const [mov] = await db()
      .select({ total: sql<number>`count(*)` })
      .from(inventoryMovements)
      .where(and(eq(inventoryMovements.tenantId, user.tenantId), eq(inventoryMovements.productId, id)));
    const movementCount = Number(mov?.total ?? 0);
    const prevType = normalizeType(existing.productType);
    if (movementCount > 0 && prevType !== type && (prevType === 'physical' || type === 'physical')) {
      throw new Error('Cannot change product type after stock movements exist.');
    }

    const values = { ...toProductValues(user.tenantId, { ...parsed, productType: type }), ...(catalog ? catalogColumns(catalog) : {}) };
    const photo = formData.get('photo');
    if (photo instanceof File && photo.size > 0) {
      const { saveProductPhoto } = await import('@/lib/product-image');
      const { imageKey } = await saveProductPhoto({
        tenantId: user.tenantId,
        productId: id,
        file: photo,
      });
      Object.assign(values, { imageKey });
    }

    await db().update(inventoryProducts).set(values).where(eq(inventoryProducts.id, id));
    await assertProductBrandAndLocation(user.tenantId, parsed.brandId ?? null, parsed.assignLocationId ?? null);
    const assignLocationId = parsed.assignLocationId;
    if (assignLocationId) {
      await db().transaction(() => moveUnassignedStock(user.tenantId, user.id, id, assignLocationId));
    }

    if (type === 'rental') {
      await replaceKitComponents(user.tenantId, id, parseKitComponents(formData));
      await replaceSerials(user.tenantId, id, parsed.tracksSerials ? parseSerialCodes(formData) : []);
    } else {
      await replaceKitComponents(user.tenantId, id, []);
    }

    await db().insert(auditLog).values({
      tenantId: user.tenantId,
      userId: user.id,
      action: 'UPDATE',
      tableName: 'inventory_products',
      recordId: id,
      oldValues: { sku: existing.sku, productType: existing.productType },
      newValues: { sku: parsed.sku, productType: type },
      notes: 'Updated product.',
    });
  });

  await notifyCommerce(user.tenantId, [id], 'product');
  // The sell price is the channel price unless a price list overrides it (WP2).
  await notifyCommerce(user.tenantId, [id], 'price');
  revalidateInventory();
  const { redirect } = await import('next/navigation');
  redirect('/inventory/products?flash=updated');
}

export async function archiveProductFromForm(formData: FormData): Promise<void> {
  await requireModuleWriteOrRedirect('inventory', '/inventory/products');
  const id = String(formData.get('id') ?? '');
  const user = await requireTenantContext();
  await withTenantContext(user.tenantId, async () => {
    await db()
      .update(inventoryProducts)
      .set({ isActive: '0', updatedAt: new Date() })
      .where(and(eq(inventoryProducts.tenantId, user.tenantId), eq(inventoryProducts.id, id)));
  });
  await notifyCommerce(user.tenantId, [id], 'product');
  revalidateInventory();
}

export async function restoreProductFromForm(formData: FormData): Promise<void> {
  await requireModuleWriteOrRedirect('inventory', '/inventory/products');
  const id = String(formData.get('id') ?? '');
  const user = await requireTenantContext();
  await withTenantContext(user.tenantId, async () => {
    await db()
      .update(inventoryProducts)
      .set({ isActive: '1', updatedAt: new Date() })
      .where(and(eq(inventoryProducts.tenantId, user.tenantId), eq(inventoryProducts.id, id)));
  });
  await notifyCommerce(user.tenantId, [id], 'product');
  revalidateInventory();
}

export async function getProductDeleteBlockers(id: string): Promise<{ ok: boolean; reasons: string[] }> {
  const product = await getProduct(id);
  if (!product) return { ok: false, reasons: ['Product not found.'] };
  return { ok: product.canDelete, reasons: product.deleteReasons };
}

export async function deleteProductFromForm(formData: FormData): Promise<void> {
  await requireModuleWriteOrRedirect('inventory', '/inventory/products');
  const id = String(formData.get('id') ?? '');
  const user = await requireTenantContext();
  await withTenantContext(user.tenantId, async () => {
    const blockers = await getProductDeleteBlockers(id);
    if (!blockers.ok) throw new Error(`Cannot delete: ${blockers.reasons.join(' ')}`);
    await db()
      .update(inventoryProducts)
      .set({ voidedAt: new Date(), isActive: '0', updatedAt: new Date() })
      .where(and(eq(inventoryProducts.tenantId, user.tenantId), eq(inventoryProducts.id, id)));
    await db().insert(auditLog).values({
      tenantId: user.tenantId,
      userId: user.id,
      action: 'DELETE',
      tableName: 'inventory_products',
      recordId: id,
      notes: 'Soft-voided product.',
    });
  });
  await notifyCommerce(user.tenantId, [id], 'product');
  revalidateInventory();
}

export async function listStockLevels(filter?: { q?: string }): Promise<StockLevelRow[]> {
  const user = await requireTenantContext();
  const q = filter?.q?.trim().toLowerCase() ?? '';
  const today = sriLankaToday();
  const { costingMethod } = await loadInventorySettings(user.tenantId);
  return withTenantContext(user.tenantId, async () => {
    const scope = await currentDimensionScope();
    const locScope = columnInScope(inventoryStockLevels.locationId, scope.locationIds);
    const rows = await db()
      .select({
        id: inventoryStockLevels.id,
        productId: inventoryStockLevels.productId,
        sku: inventoryProducts.sku,
        name: inventoryProducts.name,
        locationId: inventoryStockLevels.locationId,
        locationName: locations.name,
        locationType: locations.locationType,
        qtyOnHand: inventoryStockLevels.qtyOnHand,
        unitCost: inventoryProducts.unitCost,
        reorderLevel: inventoryProducts.reorderLevel,
        productType: inventoryProducts.productType,
      })
      .from(inventoryStockLevels)
      .innerJoin(inventoryProducts, eq(inventoryProducts.id, inventoryStockLevels.productId))
      .leftJoin(locations, eq(locations.id, inventoryStockLevels.locationId))
      .where(
        and(
          eq(inventoryStockLevels.tenantId, user.tenantId),
          isNull(inventoryProducts.voidedAt),
          or(
            eq(inventoryProducts.productType, 'physical'),
            eq(inventoryProducts.productType, 'stocked'),
            eq(inventoryProducts.productType, 'rental'),
          ),
          locScope ?? sql`true`,
        ),
      )
      .orderBy(asc(inventoryProducts.name));

    const lotByPlace = new Map<string, { qty: number; value: number }>();
    if (costingMethod === 'fifo') {
      const lots = await db()
        .select({
          productId: inventoryCostLayers.productId,
          locationId: inventoryCostLayers.locationId,
          qty: sql<string>`coalesce(sum(${inventoryCostLayers.qtyRemaining}::numeric), 0)`,
          value: sql<string>`coalesce(sum(${inventoryCostLayers.qtyRemaining}::numeric * ${inventoryCostLayers.unitCost}::numeric), 0)`,
        })
        .from(inventoryCostLayers)
        .where(
          and(
            eq(inventoryCostLayers.tenantId, user.tenantId),
            isNull(inventoryCostLayers.voidedAt),
            sql`${inventoryCostLayers.qtyRemaining}::numeric > 0`,
          ),
        )
        .groupBy(inventoryCostLayers.productId, inventoryCostLayers.locationId);
      for (const l of lots) {
        lotByPlace.set(`${l.productId}|${l.locationId ?? ''}`, { qty: Number(l.qty), value: Number(l.value) });
      }
    }

    const { currentlyOnRentQty } = await import('@/app/actions/rental-bookings');
    const rentalIds = [...new Set(rows.filter((r) => r.productType === 'rental').map((r) => r.productId))];
    const onRentMap = new Map<string, number>();
    for (const id of rentalIds) {
      onRentMap.set(id, await currentlyOnRentQty(user.tenantId, id, today));
    }
    const repairByProduct = new Map<string, number>();
    const washByProduct = new Map<string, number>();
    for (const r of rows) {
      if (r.locationType === 'repair') {
        repairByProduct.set(r.productId, (repairByProduct.get(r.productId) ?? 0) + Number(r.qtyOnHand));
      }
      if (r.locationType === 'wash') {
        washByProduct.set(r.productId, (washByProduct.get(r.productId) ?? 0) + Number(r.qtyOnHand));
      }
    }

    return rows
      .filter((r) => r.locationType !== 'on_rent' && r.locationType !== 'repair' && r.locationType !== 'wash')
      .filter((r) => {
        if (!q) return true;
        return (
          r.sku.toLowerCase().includes(q) ||
          r.name.toLowerCase().includes(q) ||
          (r.locationName ?? '').toLowerCase().includes(q)
        );
      })
      .map((r) => {
        const qty = Number(r.qtyOnHand);
        const lot = lotByPlace.get(`${r.productId}|${r.locationId ?? ''}`);
        const valued = stockLevelValue({
          method: costingMethod,
          qty,
          masterCost: Number(r.unitCost),
          lotQty: lot?.qty ?? 0,
          lotValue: lot?.value ?? 0,
        });
        const reorder = r.reorderLevel != null ? Number(r.reorderLevel) : null;
        const onRent = r.productType === 'rental' ? onRentMap.get(r.productId) ?? 0 : 0;
        const inRepair = r.productType === 'rental' ? repairByProduct.get(r.productId) ?? 0 : 0;
        const inWash = r.productType === 'rental' ? washByProduct.get(r.productId) ?? 0 : 0;
        const available = Math.round((qty - onRent - inRepair - inWash) * 10000) / 10000;
        return {
          id: r.id,
          productId: r.productId,
          sku: r.sku,
          name: r.name,
          locationId: r.locationId,
          locationName: r.locationName ?? 'Default',
          qtyOnHand: qty,
          qtyOnRent: onRent,
          qtyInRepair: inRepair,
          qtyInWash: inWash,
          qtyAvailable: available,
          productType: r.productType,
          unitCost: valued.unitCost,
          stockValue: valued.value,
          reorderLevel: reorder,
          belowReorder: reorder != null && qty <= reorder,
        };
      });
  });
}

export async function listStockMovements(filter?: {
  q?: string;
  from?: string;
  to?: string;
  productId?: string;
}): Promise<StockMovementRow[]> {
  const user = await requireTenantContext();
  const q = filter?.q?.trim().toLowerCase() ?? '';
  return withTenantContext(user.tenantId, async () => {
    const conditions = [eq(inventoryMovements.tenantId, user.tenantId)];
    if (filter?.from) conditions.push(sql`${inventoryMovements.movementDate} >= ${filter.from}`);
    if (filter?.to) conditions.push(sql`${inventoryMovements.movementDate} <= ${filter.to}`);
    if (filter?.productId) conditions.push(eq(inventoryMovements.productId, filter.productId));

    const rows = await db()
      .select({
        id: inventoryMovements.id,
        movementDate: inventoryMovements.movementDate,
        movementType: inventoryMovements.movementType,
        productId: inventoryMovements.productId,
        sku: inventoryProducts.sku,
        productName: inventoryProducts.name,
        quantity: inventoryMovements.quantity,
        unitCost: inventoryMovements.unitCost,
        fromLocationId: inventoryMovements.fromLocationId,
        toLocationId: inventoryMovements.toLocationId,
        referenceType: inventoryMovements.referenceType,
        referenceId: inventoryMovements.referenceId,
        memo: inventoryMovements.memo,
      })
      .from(inventoryMovements)
      .innerJoin(inventoryProducts, eq(inventoryProducts.id, inventoryMovements.productId))
      .where(and(...conditions))
      .orderBy(desc(inventoryMovements.movementDate), desc(inventoryMovements.createdAt))
      .limit(500);

    return rows
      .filter((r) => {
        if (!q) return true;
        return (
          r.sku.toLowerCase().includes(q) ||
          r.productName.toLowerCase().includes(q) ||
          (r.memo ?? '').toLowerCase().includes(q) ||
          r.movementType.toLowerCase().includes(q)
        );
      })
      .map((r) => ({
        id: r.id,
        movementDate: r.movementDate,
        movementType: r.movementType,
        productId: r.productId,
        sku: r.sku,
        productName: r.productName,
        quantity: Number(r.quantity),
        unitCost: Number(r.unitCost),
        fromLocationId: r.fromLocationId,
        toLocationId: r.toLocationId,
        referenceType: r.referenceType,
        referenceId: r.referenceId,
        memo: r.memo,
      }));
  });
}

export async function listStockDocs(docType: 'transfer' | 'adjustment'): Promise<StockDocRow[]> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const rows = await db()
      .select({
        id: inventoryStockDocs.id,
        docType: inventoryStockDocs.docType,
        documentNumber: inventoryStockDocs.documentNumber,
        docDate: inventoryStockDocs.docDate,
        status: inventoryStockDocs.status,
        reason: inventoryStockDocs.reason,
        lineCount: sql<number>`(select count(*) from inventory_stock_doc_lines l where l.stock_doc_id = ${inventoryStockDocs.id})`,
      })
      .from(inventoryStockDocs)
      .where(
        and(
          eq(inventoryStockDocs.tenantId, user.tenantId),
          eq(inventoryStockDocs.docType, docType),
          isNull(inventoryStockDocs.voidedAt),
        ),
      )
      .orderBy(desc(inventoryStockDocs.docDate), desc(inventoryStockDocs.createdAt));

    return rows.map((r) => ({
      id: r.id,
      docType: r.docType,
      documentNumber: r.documentNumber,
      docDate: r.docDate,
      status: r.status,
      reason: r.reason,
      lineCount: Number(r.lineCount ?? 0),
    }));
  });
}

/** Form state wrapper: a refusal comes back as a message for the form (redirect on success is passed through). */
export async function saveStockDocForm(_prev: { error?: string }, formData: FormData): Promise<{ error?: string }> {
  try {
    await createStockDocFromForm(formData);
    return {};
  } catch (error) {
    const { unstable_rethrow } = await import('next/navigation');
    unstable_rethrow(error);
    return { error: userMessageForError(error, 'Nothing was saved. Please try again.') };
  }
}

export async function createStockDocFromForm(formData: FormData): Promise<void> {
  await assertModuleWrite('inventory');
  const docType = String(formData.get('docType') ?? 'adjustment') as 'transfer' | 'adjustment';
  await assertPermission(
    docType === 'transfer' ? 'inventory.transfers.write' : 'inventory.adjustments.write',
    'write',
  );
  const docDate = String(formData.get('docDate') ?? sriLankaToday());
  const reason = String(formData.get('reason') ?? '');
  const notes = String(formData.get('notes') ?? '');
  const fromLocationId = String(formData.get('fromLocationId') ?? '') || null;
  const toLocationId = String(formData.get('toLocationId') ?? '') || null;
  const expenseAccountCode = String(formData.get('accountCode') ?? '') || '6800';
  const lineCount = Number(formData.get('lineCount') ?? 1);

  const lines: { productId: string; quantity: number }[] = [];
  for (let i = 0; i < lineCount; i++) {
    const productId = String(formData.get(`line_${i}_productId`) ?? '');
    const quantity = Number(String(formData.get(`line_${i}_quantity`) ?? '0').replace(/[^0-9.-]/g, ''));
    if (productId && quantity) lines.push({ productId, quantity });
  }
  if (lines.length === 0) throw new Error('Add at least one physical product line.');

  const user = await requireTenantContext();
  const operationKey = String(formData.get('idempotencyKey') ?? '');
  const request = { docType, docDate, reason, notes, fromLocationId, toLocationId, expenseAccountCode, lines };
  await withTenantContext(user.tenantId, async () => {
    if (docType === 'adjustment' && (await resolveAccount(user.tenantId, expenseAccountCode)).type !== 'expense') throw new Error('Choose an expense account for the stock difference.');
    await oncePerForm({ tenantId: user.tenantId, operationKey, kind: 'stock_document', request }, async () => {
    await assertDimensionScope({ locationId: fromLocationId ?? toLocationId });
    if (fromLocationId) {
      await requireTenantLocation(user.tenantId, fromLocationId);
      await assertDimensionScope({ locationId: fromLocationId });
    }
    if (toLocationId) {
      await requireTenantLocation(user.tenantId, toLocationId);
      await assertDimensionScope({ locationId: toLocationId });
    }
    const lockLocs = [fromLocationId, toLocationId].filter((id): id is string => Boolean(id));
    if (lockLocs.length) {
      await lockLocationsForUpdate(user.tenantId, lockLocs);
      await lockTransferStock(
        user.tenantId,
        lines.map((l) => l.productId),
        lockLocs,
      );
    }

    for (const line of lines) {
      const [product] = await db()
        .select()
        .from(inventoryProducts)
        .where(eq(inventoryProducts.id, line.productId))
        .limit(1);
      if (!product || !tracksStockQty(product.productType)) {
        throw new Error('Only physical or rental products can be transferred or adjusted.');
      }
    }

    const prefix = docType === 'transfer' ? 'TRF' : 'ADJ';
    const compact = docDate.replace(/-/g, '');
    const [{ total }] = await db()
      .select({ total: sql<number>`count(*)` })
      .from(inventoryStockDocs)
      .where(
        and(
          eq(inventoryStockDocs.tenantId, user.tenantId),
          eq(inventoryStockDocs.docType, docType),
          isNull(inventoryStockDocs.voidedAt),
        ),
      );
    const documentNumber = `${prefix}-${compact}-${String(Number(total ?? 0) + 1).padStart(4, '0')}`;

    const { getInventorySettings } = await import('@/app/actions/inventory-settings');
    // No fallback: a guessed costing method would post a wrong amount.
    const invCfg = await getInventorySettings();
    const blockNeg = invCfg.negativeStockPolicy === 'block';
    const fifo = invCfg.costingMethod === 'fifo';

    const docId = randomUUID();
    let transactionId: string | null = null;
    const audit = {
      tableName: 'inventory_stock_docs',
      recordId: docId,
      newValues: { documentNumber, docType },
      notes: docType === 'transfer' ? 'Stock transfer (no GL).' : 'Stock adjustment posted.',
    };
    /** Unit cost per line of an adjustment, in line order. */
    const adjustmentCosts: number[] = [];

    if (docType === 'adjustment') {
      const adjLoc = fromLocationId || toLocationId || null;
      const postingLines = [];
      // Lots and on-hand move together, line by line, before the journal: the lots used decide a FIFO write-off's amount.
      for (const line of lines) {
        const [product] = await db()
          .select()
          .from(inventoryProducts)
          .where(eq(inventoryProducts.id, line.productId))
          .limit(1);
        let unitCost = Number(product?.unitCost ?? 0);
        let totalCost: number | undefined;
        if (line.quantity > 0) {
          await receiveCostLayer({
            tenantId: user.tenantId,
            productId: line.productId,
            locationId: adjLoc,
            qty: line.quantity,
            unitCost,
            date: docDate,
            sourceType: 'adjustment',
            sourceId: docId,
          });
        } else {
          const used = await consumeCostLayers({
            tenantId: user.tenantId,
            productId: line.productId,
            locationId: adjLoc,
            qty: Math.abs(line.quantity),
            date: docDate,
            sourceType: 'adjustment',
            sourceId: docId,
            fallbackUnitCost: unitCost,
            blockNegative: blockNeg,
          });
          if (fifo) ({ unitCost, totalCost } = used);
        }
        await applyQtyDelta(user.tenantId, line.productId, line.quantity, adjLoc, {
          blockNegative: blockNeg,
        });
        // The product cost follows the lots left, as after a sale.
        if (fifo && line.quantity < 0) await syncFifoMasterCost(user.tenantId, line.productId);
        adjustmentCosts.push(unitCost);
        postingLines.push(
          ...buildStockAdjustmentPosting({
            quantityDelta: line.quantity,
            unitCost,
            totalCost,
            expenseAccountCode,
            inventoryAccountCode: product?.inventoryAccountCode || '5100',
            memo: `${documentNumber} ${product?.name ?? ''}`.trim(),
          }),
        );
      }

      if (postingLines.length > 0) {
        const posted = await postOperation({
          tenantId: user.tenantId,
          userId: user.id,
          operationKey: childKey(operationKey, 'entry'),
          kind: 'stock_adjustment',
          source: { kind: 'stock_doc', id: docId },
          date: docDate,
          transaction: {
            accountingType: 'adjustment',
            direction: 'move_money',
            party: 'Inventory',
            description: documentNumber,
            paymentMethod: 'Other',
            paymentAccountId: (await resolveAccount(user.tenantId, '5100')).id,
            categoryCode: '5100',
            categoryName: 'Inventory',
            categoryConfidence: '1.00',
            categorySource: 'inventory',
            notes: reason || notes || undefined,
          },
          memo: documentNumber,
          lines: await ledgerLines(user.tenantId, postingLines),
          audit,
        });
        transactionId = posted.transactionId;
      }
    }

    const [doc] = await db()
      .insert(inventoryStockDocs)
      .values({
        id: docId,
        tenantId: user.tenantId,
        userId: user.id,
        docType,
        documentNumber,
        docDate,
        status: 'posted',
        fromLocationId,
        toLocationId,
        reason: reason || null,
        notes: notes || null,
        transactionId,
      })
      .returning({ id: inventoryStockDocs.id });

    for (const [index, line] of lines.entries()) {
      const [product] = await db()
        .select()
        .from(inventoryProducts)
        .where(eq(inventoryProducts.id, line.productId))
        .limit(1);
      const unitCost = adjustmentCosts[index] ?? Number(product?.unitCost ?? 0);

      const [docLine] = await db().insert(inventoryStockDocLines).values({
        tenantId: user.tenantId,
        stockDocId: doc.id,
        productId: line.productId,
        quantity: line.quantity.toFixed(4),
        unitCost: unitCost.toFixed(2),
      }).returning({ id: inventoryStockDocLines.id });

      if (docType === 'transfer') {
        await transferCostLayers({
          tenantId: user.tenantId,
          productId: line.productId,
          fromLocationId,
          toLocationId,
          qty: Math.abs(line.quantity),
          date: docDate,
          sourceId: doc.id,
          fallbackUnitCost: unitCost,
          blockNegative: blockNeg,
        });
        await applyQtyDelta(user.tenantId, line.productId, -Math.abs(line.quantity), fromLocationId, {
          blockNegative: blockNeg,
        });
        await applyQtyDelta(user.tenantId, line.productId, Math.abs(line.quantity), toLocationId);
        await recordMovements([{
          tenantId: user.tenantId,
          userId: user.id,
          movementType: 'transfer',
          productId: line.productId,
          quantity: Math.abs(line.quantity).toFixed(4),
          unitCost: unitCost.toFixed(2),
          fromLocationId,
          toLocationId,
          referenceType: 'stock_doc',
          referenceId: doc.id,
          sourceLineId: docLine!.id,
          memo: documentNumber,
          movementDate: docDate,
        }]);
      } else {
        const adjLoc = fromLocationId || toLocationId || null;
        await recordMovements([{
          tenantId: user.tenantId,
          userId: user.id,
          movementType: 'adjustment',
          productId: line.productId,
          quantity: line.quantity.toFixed(4),
          unitCost: unitCost.toFixed(2),
          fromLocationId: line.quantity < 0 ? adjLoc : null,
          toLocationId: line.quantity > 0 ? adjLoc : null,
          referenceType: 'stock_doc',
          referenceId: doc.id,
          sourceLineId: docLine!.id,
          transactionId,
          memo: documentNumber,
          movementDate: docDate,
        }]);
      }
    }

    // The adjustment entry already wrote this row.
    if (!transactionId) await db().insert(auditLog).values({ tenantId: user.tenantId, userId: user.id, action: 'CREATE', ...audit });
    return { ok: true };
    });
  });

  await notifyCommerce(user.tenantId, lines.map((l) => l.productId), 'inventory');
  revalidateInventory();
  revalidatePath('/journal');
  const { redirect } = await import('next/navigation');
  redirect(docType === 'transfer' ? '/inventory/transfers?flash=created' : '/inventory/adjustments?flash=created');
}

/**
 * Programmatic warehouse transfer (no GL) — used by ERP Health Check and API callers.
 * Moves qty from one location to another and records stock doc + movements.
 */
export async function createStockTransfer(input: {
  docDate?: string;
  fromLocationId: string;
  toLocationId: string;
  reason?: string;
  notes?: string;
  lines: { productId: string; quantity: number }[];
  operationKey: string;
}): Promise<{ ok: boolean; error?: string; id?: string; documentNumber?: string }> {
  try {
    const docDate = input.docDate && /^\d{4}-\d{2}-\d{2}$/.test(input.docDate)
      ? input.docDate
      : sriLankaToday();
    const fromLocationId = input.fromLocationId?.trim();
    const toLocationId = input.toLocationId?.trim();
    if (!fromLocationId || !toLocationId) {
      return { ok: false, error: 'From and to locations are required.' };
    }
    if (fromLocationId === toLocationId) {
      return { ok: false, error: 'From and to locations must differ.' };
    }
    const lines = (input.lines ?? [])
      .map((l) => ({
        productId: l.productId,
        quantity: Math.abs(Number(l.quantity) || 0),
      }))
      .filter((l) => l.productId && l.quantity > 0);
    if (lines.length === 0) return { ok: false, error: 'Add at least one transfer line.' };

    const user = await requireTenantContext();
    await assertModuleWrite('inventory');
    await assertPermission('inventory.transfers.write', 'write');
    await assertDimensionScope({ locationId: fromLocationId });
    await assertDimensionScope({ locationId: toLocationId });
    const result = await withTenantContext(user.tenantId, async () => {
      const { operationKey, ...request } = input;
      return oncePerForm({ tenantId: user.tenantId, operationKey, kind: 'stock_transfer', request }, async () => {
      await requireTenantLocation(user.tenantId, fromLocationId);
      await requireTenantLocation(user.tenantId, toLocationId);
      await lockLocationsForUpdate(user.tenantId, [fromLocationId, toLocationId]);
      for (const line of lines) {
        const [product] = await db()
          .select()
          .from(inventoryProducts)
          .where(eq(inventoryProducts.id, line.productId))
          .limit(1);
        if (!product || !tracksStockQty(product.productType)) {
          throw new Error('Only physical or rental products can be transferred.');
        }
      }
      await lockTransferStock(
        user.tenantId,
        lines.map((l) => l.productId),
        [fromLocationId, toLocationId],
      );

      const compact = docDate.replace(/-/g, '');
      const [{ total }] = await db()
        .select({ total: sql<number>`count(*)` })
        .from(inventoryStockDocs)
        .where(
          and(
            eq(inventoryStockDocs.tenantId, user.tenantId),
            eq(inventoryStockDocs.docType, 'transfer'),
            isNull(inventoryStockDocs.voidedAt),
          ),
        );
      const documentNumber = `TRF-${compact}-${String(Number(total ?? 0) + 1).padStart(4, '0')}`;

      const [doc] = await db()
        .insert(inventoryStockDocs)
        .values({
          tenantId: user.tenantId,
          userId: user.id,
          docType: 'transfer',
          documentNumber,
          docDate,
          status: 'posted',
          fromLocationId,
          toLocationId,
          reason: input.reason?.trim() || 'Transfer',
          notes: input.notes?.trim() || null,
          transactionId: null,
        })
        .returning({ id: inventoryStockDocs.id });

      const { getInventorySettings } = await import('@/app/actions/inventory-settings');
      const invCfg = await getInventorySettings().catch(() => ({
        negativeStockPolicy: 'allow' as const,
      }));
      const blockNeg = invCfg.negativeStockPolicy === 'block';

      for (const line of lines) {
        const [product] = await db()
          .select()
          .from(inventoryProducts)
          .where(eq(inventoryProducts.id, line.productId))
          .limit(1);
        const unitCost = Number(product?.unitCost ?? 0);

        const [docLine] = await db().insert(inventoryStockDocLines).values({
          tenantId: user.tenantId,
          stockDocId: doc.id,
          productId: line.productId,
          quantity: line.quantity.toFixed(4),
          unitCost: unitCost.toFixed(2),
        }).returning({ id: inventoryStockDocLines.id });

        await transferCostLayers({
          tenantId: user.tenantId,
          productId: line.productId,
          fromLocationId,
          toLocationId,
          qty: line.quantity,
          date: docDate,
          sourceId: doc.id,
          fallbackUnitCost: unitCost,
          blockNegative: blockNeg,
        });
        await applyQtyDelta(user.tenantId, line.productId, -line.quantity, fromLocationId, {
          blockNegative: blockNeg,
        });
        await applyQtyDelta(user.tenantId, line.productId, line.quantity, toLocationId);
        await recordMovements([{
          tenantId: user.tenantId,
          userId: user.id,
          movementType: 'transfer',
          productId: line.productId,
          quantity: line.quantity.toFixed(4),
          unitCost: unitCost.toFixed(2),
          fromLocationId,
          toLocationId,
          referenceType: 'stock_doc',
          referenceId: doc.id,
          sourceLineId: docLine!.id,
          memo: documentNumber,
          movementDate: docDate,
        }]);
      }

      await db().insert(auditLog).values({
        tenantId: user.tenantId,
        userId: user.id,
        action: 'CREATE',
        tableName: 'inventory_stock_docs',
        recordId: doc.id,
        newValues: { documentNumber, docType: 'transfer' },
        notes: 'Stock transfer (no GL).',
      });

      return { ok: true, id: doc.id, documentNumber };
      });
    });

    revalidateInventory();
    return { ok: true, id: result.id, documentNumber: result.documentNumber };
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Transfer failed.') };
  }
}
