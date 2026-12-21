'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { DEFAULT_CHART_OF_ACCOUNTS, classifiedSeedValues } from '@bookone/accounting';
import { requireTenantContext, seedJobsForTenant } from '@bookone/auth';
import {
  accounts,
  auditLog,
  brands,
  businessDocuments,
  companyProfiles,
  db,
  eq,
  and,
  inventorySettings,
  isNull,
  NEW_COMPANY_INVENTORY_SETTINGS,
  or,
  sql,
  asc,
  financialYears,
  inventoryMovements,
  inventoryStockDocs,
  inventoryStockLevels,
  journalEntries,
  journalLines,
  locations,
  posRegisters,
  rentalBookingLines,
  taxProfiles,
  tenantMemberships,
  tenantRoles,
  tenants,
  transactions,
  users,
  attachExtraCompany,
  platformDb,
  withTenantContext,
} from '@bookone/db';
import { assertPermission, requireWriteOrRedirect } from '@/lib/access';
import { AttachmentRuleError, changeAttachmentRule, loadThirdPartyRules } from '@/lib/third-party';
import { assertModuleWrite } from '@/lib/module-access';
import { modulesForPlan } from '@/lib/platform-modules';
import {
  FLEET_BAY_DEFAULTS,
  FLEET_LOCATION_TYPES,
  LOCATION_TYPE_LABELS,
  isAllowedLocationType,
  isFleetLocationType,
} from '@/lib/rental-locations';

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const companyProfileSchema = z.object({
  legalName: z.string().min(1).max(255),
  tradingName: z.string().max(255).optional(),
  registrationNumber: z.string().max(100).optional(),
  country: z.string().min(1).max(100).default('Sri Lanka'),
  baseCurrency: z.string().min(3).max(5).default('LKR'),
  timezone: z.string().min(1).max(80).default('Asia/Colombo'),
  addressLine1: z.string().max(255).optional(),
  addressLine2: z.string().max(255).optional(),
  city: z.string().max(120).optional(),
  postalCode: z.string().max(40).optional(),
  phone: z.string().max(30).optional(),
  email: z.string().email().or(z.literal('')).optional(),
  website: z.string().max(320).optional(),
  businessSector: z.enum(['general', 'gems_jewellery', 'real_estate', 'other']).or(z.literal('')),
});

const taxProfileSchema = z.object({
  tin: z.string().max(100).optional(),
  vatNumber: z.string().max(100).optional(),
  svatNumber: z.string().max(100).optional(),
  taxOffice: z.string().max(255).optional(),
  defaultTaxRate: z.string().max(20).default('0'),
  taxBasis: z.string().max(50).default('standard'),
  invoicePrefix: z.string().min(1).max(20).default('INV'),
  billPrefix: z.string().min(1).max(20).default('BILL'),
});

const financialYearSchema = z.object({
  label: z.string().min(1).max(80),
  startDate: dateSchema,
  endDate: dateSchema,
  status: z.enum(['open', 'closed']).default('open'),
});

const brandSchema = z.object({
  name: z.string().min(1).max(255),
  code: z.string().max(40).optional(),
  notes: z.string().max(1000).optional(),
  website: z.string().max(320).optional(),
  bankDetails: z.string().max(2000).optional(),
});

const locationSchema = z.object({
  name: z.string().min(1).max(255),
  code: z.string().max(40).optional(),
  brandId: z.string().uuid().or(z.literal('')).optional(),
  locationType: z.string().max(50).default('branch'),
  address: z.string().max(500).optional(),
});

const createCompanySchema = z.object({
  name: z.string().min(1).max(255),
  slug: z.string().min(2).max(100).regex(/^[a-z0-9-]+$/),
  country: z.string().min(1).max(100).default('Sri Lanka'),
  baseCurrency: z.string().min(3).max(5).default('LKR'),
});

export interface CompanyActionState {
  ok: boolean;
  message?: string;
  error?: string;
}

const emptyActionState: CompanyActionState = { ok: false };

export interface CompanySettingsData {
  profile: {
    legalName: string;
    tradingName: string | null;
    registrationNumber: string | null;
    country: string;
    baseCurrency: string;
    timezone: string;
    addressLine1: string | null;
    addressLine2: string | null;
    city: string | null;
    postalCode: string | null;
    phone: string | null;
    email: string | null;
    businessSector: string | null;
    website: string | null;
  } | null;
  tax: {
    tin: string | null;
    vatNumber: string | null;
    svatNumber: string | null;
    taxOffice: string | null;
    defaultTaxRate: string;
    taxBasis: string;
    invoicePrefix: string;
    billPrefix: string;
  } | null;
  financialYears: {
    id: string;
    label: string;
    startDate: string;
    endDate: string;
    status: string;
  }[];
  brands: {
    id: string;
    name: string;
    code: string | null;
    notes: string | null;
    website: string | null;
    bankDetails: string | null;
  }[];
  locations: {
    id: string;
    name: string;
    code: string | null;
    brandId: string | null;
    brandName: string | null;
    locationType: string;
    address: string | null;
  }[];
  companies: {
    id: string;
    name: string;
    slug: string;
    role: string;
    active: boolean;
  }[];
}

function nullable(value?: string | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function formString(formData: FormData, key: string): string {
  return String(formData.get(key) ?? '');
}

function duplicateText(label: string): CompanyActionState {
  return { ok: false, error: `${label} already exists for this company.` };
}

async function tenantRentalModuleOn(tenantId: string): Promise<boolean> {
  const [row] = await db()
    .select({ modules: tenants.modules })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  return Boolean(row?.modules?.rental);
}

async function currentLocationType(tenantId: string, id: string): Promise<string | null> {
  const [row] = await db()
    .select({ locationType: locations.locationType })
    .from(locations)
    .where(and(eq(locations.tenantId, tenantId), eq(locations.id, id), isNull(locations.voidedAt)))
    .limit(1);
  return row?.locationType ?? null;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
}

export async function getCompanySettingsData(): Promise<CompanySettingsData> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const [profile] = await db()
      .select({
        legalName: companyProfiles.legalName,
        tradingName: companyProfiles.tradingName,
        registrationNumber: companyProfiles.registrationNumber,
        country: companyProfiles.country,
        baseCurrency: companyProfiles.baseCurrency,
        timezone: companyProfiles.timezone,
        addressLine1: companyProfiles.addressLine1,
        addressLine2: companyProfiles.addressLine2,
        city: companyProfiles.city,
        postalCode: companyProfiles.postalCode,
        phone: companyProfiles.phone,
        email: companyProfiles.email,
        businessSector: companyProfiles.businessSector,
        website: companyProfiles.website,
      })
      .from(companyProfiles)
      .where(and(eq(companyProfiles.tenantId, user.tenantId), isNull(companyProfiles.voidedAt)))
      .limit(1);

    const [tax] = await db()
      .select({
        tin: taxProfiles.tin,
        vatNumber: taxProfiles.vatNumber,
        svatNumber: taxProfiles.svatNumber,
        taxOffice: taxProfiles.taxOffice,
        defaultTaxRate: taxProfiles.defaultTaxRate,
        taxBasis: taxProfiles.taxBasis,
        invoicePrefix: taxProfiles.invoicePrefix,
        billPrefix: taxProfiles.billPrefix,
      })
      .from(taxProfiles)
      .where(and(eq(taxProfiles.tenantId, user.tenantId), isNull(taxProfiles.voidedAt)))
      .limit(1);

    const fyRows = await db()
      .select({
        id: financialYears.id,
        label: financialYears.label,
        startDate: financialYears.startDate,
        endDate: financialYears.endDate,
        status: financialYears.status,
      })
      .from(financialYears)
      .where(and(eq(financialYears.tenantId, user.tenantId), isNull(financialYears.voidedAt)))
      .orderBy(asc(financialYears.startDate));

    const brandRows = await db()
      .select({
        id: brands.id,
        name: brands.name,
        code: brands.code,
        notes: brands.notes,
        website: brands.website,
        bankDetails: brands.bankDetails,
      })
      .from(brands)
      .where(and(eq(brands.tenantId, user.tenantId), isNull(brands.voidedAt)))
      .orderBy(asc(brands.name));

    const locationRows = await db()
      .select({
        id: locations.id,
        name: locations.name,
        code: locations.code,
        brandId: locations.brandId,
        brandName: brands.name,
        locationType: locations.locationType,
        address: locations.address,
      })
      .from(locations)
      .leftJoin(brands, eq(brands.id, locations.brandId))
      .where(and(eq(locations.tenantId, user.tenantId), isNull(locations.voidedAt)))
      .orderBy(asc(locations.name));

    const companyRows = await db()
      .select({
        id: tenants.id,
        name: tenants.name,
        slug: tenants.slug,
        role: tenantMemberships.role,
      })
      .from(tenantMemberships)
      .innerJoin(tenants, eq(tenants.id, tenantMemberships.tenantId))
      .where(and(eq(tenantMemberships.userId, user.id), isNull(tenantMemberships.voidedAt), isNull(tenants.voidedAt)))
      .orderBy(asc(tenants.name));

    return {
      profile: profile ?? null,
      tax: tax ?? null,
      financialYears: fyRows,
      brands: brandRows,
      locations: locationRows,
      companies: companyRows.map((company) => ({ ...company, active: company.id === user.tenantId })),
    };
  });
}

export async function saveCompanyProfile(formData: FormData): Promise<void> {
  const user = await requireTenantContext();
  await requireWriteOrRedirect('company.details.write', '/company/details');
  const parsed = companyProfileSchema.parse({
    legalName: String(formData.get('legalName') ?? ''),
    tradingName: String(formData.get('tradingName') ?? ''),
    registrationNumber: String(formData.get('registrationNumber') ?? ''),
    country: String(formData.get('country') ?? 'Sri Lanka'),
    baseCurrency: String(formData.get('baseCurrency') ?? 'LKR'),
    timezone: String(formData.get('timezone') ?? 'Asia/Colombo'),
    addressLine1: String(formData.get('addressLine1') ?? ''),
    addressLine2: String(formData.get('addressLine2') ?? ''),
    city: String(formData.get('city') ?? ''),
    postalCode: String(formData.get('postalCode') ?? ''),
    phone: String(formData.get('phone') ?? ''),
    email: String(formData.get('email') ?? ''),
    website: String(formData.get('website') ?? ''),
    businessSector: String(formData.get('businessSector') ?? ''),
  });

  const refused = await withTenantContext(user.tenantId, () => db().transaction(async () => {
    const { setting, sector } = await loadThirdPartyRules(user.tenantId);
    // A form without the field keeps what was saved.
    const businessSector = formData.has('businessSector') ? nullable(parsed.businessSector) : sector;
    await changeAttachmentRule({ tenantId: user.tenantId, userId: user.id, next: { setting, sector: businessSector }, confirmed: true });
    const [existing] = await db()
      .select({ id: companyProfiles.id })
      .from(companyProfiles)
      .where(and(eq(companyProfiles.tenantId, user.tenantId), isNull(companyProfiles.voidedAt)))
      .limit(1);

    const values = {
      legalName: parsed.legalName.trim(),
      tradingName: nullable(parsed.tradingName),
      registrationNumber: nullable(parsed.registrationNumber),
      country: parsed.country.trim(),
      baseCurrency: parsed.baseCurrency.trim().toUpperCase(),
      timezone: parsed.timezone.trim(),
      addressLine1: nullable(parsed.addressLine1),
      addressLine2: nullable(parsed.addressLine2),
      city: nullable(parsed.city),
      postalCode: nullable(parsed.postalCode),
      phone: nullable(parsed.phone),
      email: nullable(parsed.email),
      website: nullable(parsed.website),
      businessSector,
      updatedAt: new Date(),
    };

    if (existing) {
      await db().update(companyProfiles).set(values).where(eq(companyProfiles.id, existing.id));
    } else {
      await db().insert(companyProfiles).values({ tenantId: user.tenantId, ...values });
    }

    await db().update(tenants).set({ name: parsed.legalName.trim(), updatedAt: new Date() }).where(eq(tenants.id, user.tenantId));

    const tin = nullable(String(formData.get('tin') ?? ''));
    const [taxRow] = await db()
      .select({ id: taxProfiles.id })
      .from(taxProfiles)
      .where(and(eq(taxProfiles.tenantId, user.tenantId), isNull(taxProfiles.voidedAt)))
      .limit(1);
    if (taxRow) {
      await db().update(taxProfiles).set({ tin, updatedAt: new Date() }).where(eq(taxProfiles.id, taxRow.id));
    } else if (tin) {
      await db().insert(taxProfiles).values({ tenantId: user.tenantId, tin });
    }
    return null;
  })).catch((error) => {
    if (error instanceof AttachmentRuleError) return error.message;
    throw error;
  });
  if (refused) redirect(`/company/details?err=${encodeURIComponent(refused)}`);

  revalidatePath('/settings');
  revalidatePath('/company/details');
  revalidatePath('/tax/registrations');
}

export async function saveTaxProfile(formData: FormData): Promise<void> {
  const user = await requireTenantContext();
  await requireWriteOrRedirect('company.tax.write', '/tax/registrations');
  const parsed = taxProfileSchema.parse({
    tin: String(formData.get('tin') ?? ''),
    vatNumber: String(formData.get('vatNumber') ?? ''),
    svatNumber: String(formData.get('svatNumber') ?? ''),
    taxOffice: String(formData.get('taxOffice') ?? ''),
    defaultTaxRate: String(formData.get('defaultTaxRate') ?? '0'),
    taxBasis: String(formData.get('taxBasis') ?? 'standard'),
    invoicePrefix: String(formData.get('invoicePrefix') ?? 'INV'),
    billPrefix: String(formData.get('billPrefix') ?? 'BILL'),
  });

  await withTenantContext(user.tenantId, async () => {
    const [existing] = await db()
      .select({ id: taxProfiles.id })
      .from(taxProfiles)
      .where(and(eq(taxProfiles.tenantId, user.tenantId), isNull(taxProfiles.voidedAt)))
      .limit(1);

    const values = {
      tin: nullable(parsed.tin),
      vatNumber: nullable(parsed.vatNumber),
      svatNumber: nullable(parsed.svatNumber),
      taxOffice: nullable(parsed.taxOffice),
      defaultTaxRate: parsed.defaultTaxRate.trim() || '0',
      taxBasis: parsed.taxBasis.trim() || 'standard',
      invoicePrefix: parsed.invoicePrefix.trim().toUpperCase(),
      billPrefix: parsed.billPrefix.trim().toUpperCase(),
      updatedAt: new Date(),
    };

    if (existing) {
      await db().update(taxProfiles).set(values).where(eq(taxProfiles.id, existing.id));
    } else {
      await db().insert(taxProfiles).values({ tenantId: user.tenantId, ...values });
    }
  });

  revalidatePath('/settings');
}

export async function createFinancialYear(formData: FormData): Promise<void> {
  const user = await requireTenantContext();
  await requireWriteOrRedirect('company.details.write', '/company/details');
  const parsed = financialYearSchema.parse({
    label: String(formData.get('label') ?? ''),
    startDate: String(formData.get('startDate') ?? ''),
    endDate: String(formData.get('endDate') ?? ''),
    status: String(formData.get('status') ?? 'open'),
  });

  await withTenantContext(user.tenantId, async () => {
    await db().insert(financialYears).values({ tenantId: user.tenantId, ...parsed });
  });
  revalidatePath('/settings');
}

export async function createBrand(formData: FormData): Promise<void> {
  const user = await requireTenantContext();
  await requireWriteOrRedirect('company.brands.write', '/company/brands');
  const parsed = brandSchema.parse({
    name: String(formData.get('name') ?? ''),
    code: String(formData.get('code') ?? ''),
    notes: String(formData.get('notes') ?? ''),
    website: String(formData.get('website') ?? ''),
    bankDetails: String(formData.get('bankDetails') ?? ''),
  });

  await withTenantContext(user.tenantId, async () => {
    await db().insert(brands).values({
      tenantId: user.tenantId,
      name: parsed.name.trim(),
      code: nullable(parsed.code),
      notes: nullable(parsed.notes),
      website: nullable(parsed.website),
      bankDetails: nullable(parsed.bankDetails),
    });
  });
  revalidatePath('/settings');
}

export async function saveBrandForm(_state: CompanyActionState = emptyActionState, formData: FormData): Promise<CompanyActionState> {
  const user = await requireTenantContext();
  try {
    await assertPermission('company.brands.write', 'write');
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'You do not have permission to do that.' };
  }
  const id = formString(formData, 'id').trim();
  const parsed = brandSchema.safeParse({
    name: formString(formData, 'name'),
    code: formString(formData, 'code'),
    notes: formString(formData, 'notes'),
    website: formString(formData, 'website'),
    bankDetails: formString(formData, 'bankDetails'),
  });

  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the brand details.' };
  }

  const name = parsed.data.name.trim();
  const code = nullable(parsed.data.code)?.toUpperCase() ?? null;
  const notes = nullable(parsed.data.notes);
  const website = nullable(parsed.data.website);
  const bankDetails = nullable(parsed.data.bankDetails);

  try {
    await withTenantContext(user.tenantId, async () => {
      const existingRows = await db()
        .select({ id: brands.id, name: brands.name, code: brands.code })
        .from(brands)
        .where(and(eq(brands.tenantId, user.tenantId), isNull(brands.voidedAt)));

      const editing = Boolean(id);
      if (editing && !existingRows.some((brand) => brand.id === id)) {
        throw new Error('Brand was not found.');
      }

      const sameName = existingRows.some((brand) => brand.id !== id && brand.name.trim().toLowerCase() === name.toLowerCase());
      if (sameName) throw new Error('DUPLICATE_NAME');

      const sameCode = code
        ? existingRows.some((brand) => brand.id !== id && brand.code?.trim().toLowerCase() === code.toLowerCase())
        : false;
      if (sameCode) throw new Error('DUPLICATE_CODE');

      if (editing) {
        await db()
          .update(brands)
          .set({ name, code, notes, website, bankDetails, updatedAt: new Date() })
          .where(eq(brands.id, id));
      } else {
        await db().insert(brands).values({ tenantId: user.tenantId, name, code, notes, website, bankDetails });
      }
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'DUPLICATE_NAME') return duplicateText('Brand name');
    if (error instanceof Error && error.message === 'DUPLICATE_CODE') return duplicateText('Brand code');
    return { ok: false, error: error instanceof Error ? error.message : 'Could not save brand.' };
  }

  revalidatePath('/company/brands');
  revalidatePath('/');
  return { ok: true, message: id ? 'Brand updated.' : 'Brand added.' };
}

export async function createLocation(formData: FormData): Promise<void> {
  const user = await requireTenantContext();
  await requireWriteOrRedirect('company.locations.write', '/company/locations');
  const parsed = locationSchema.parse({
    name: String(formData.get('name') ?? ''),
    code: String(formData.get('code') ?? ''),
    brandId: String(formData.get('brandId') ?? ''),
    locationType: String(formData.get('locationType') ?? 'branch'),
    address: String(formData.get('address') ?? ''),
  });

  await withTenantContext(user.tenantId, async () => {
    const rentalOn = await tenantRentalModuleOn(user.tenantId);
    const locationType = parsed.locationType.trim() || 'branch';
    if (!isAllowedLocationType(locationType, rentalOn)) {
      throw new Error(
        isFleetLocationType(locationType)
          ? 'On rent, Wash and Repair locations need the Rental module. Enable it in Control Room, then add the bay under Company → Locations.'
          : 'Choose Branch, Warehouse, POS counter or Office.',
      );
    }
    await db().insert(locations).values({
      tenantId: user.tenantId,
      brandId: parsed.brandId || null,
      name: parsed.name.trim(),
      code: nullable(parsed.code),
      locationType,
      address: nullable(parsed.address),
    });
  });
  revalidatePath('/settings');
}

export async function saveLocationForm(_state: CompanyActionState = emptyActionState, formData: FormData): Promise<CompanyActionState> {
  const user = await requireTenantContext();
  try {
    await assertPermission('company.locations.write', 'write');
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'You do not have permission to do that.' };
  }
  const id = formString(formData, 'id').trim();
  const parsed = locationSchema.safeParse({
    name: formString(formData, 'name'),
    code: formString(formData, 'code'),
    brandId: formString(formData, 'brandId'),
    locationType: formString(formData, 'locationType') || 'branch',
    address: formString(formData, 'address'),
  });

  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the location details.' };
  }

  const name = parsed.data.name.trim();
  const code = nullable(parsed.data.code)?.toUpperCase() ?? null;
  const brandId = parsed.data.brandId || null;
  const locationType = parsed.data.locationType.trim() || 'branch';
  const address = nullable(parsed.data.address);

  try {
    await withTenantContext(user.tenantId, async () => {
      const rentalOn = await tenantRentalModuleOn(user.tenantId);
      const existingType = id ? await currentLocationType(user.tenantId, id) : null;
      if (!isAllowedLocationType(locationType, rentalOn, existingType)) {
        throw new Error(
          isFleetLocationType(locationType)
            ? 'On rent, Wash and Repair locations need the Rental module. Enable it in Control Room, then add the bay under Company → Locations.'
            : 'Choose Branch, Warehouse, POS counter, Office, or a hire bay when Rental is on.',
        );
      }
      const [brand] = brandId
        ? await db()
            .select({ id: brands.id })
            .from(brands)
            .where(and(eq(brands.tenantId, user.tenantId), eq(brands.id, brandId), isNull(brands.voidedAt)))
            .limit(1)
        : [];
      if (brandId && !brand) throw new Error('Selected brand was not found.');

      const existingRows = await db()
        .select({ id: locations.id, name: locations.name, code: locations.code })
        .from(locations)
        .where(and(eq(locations.tenantId, user.tenantId), isNull(locations.voidedAt)));

      const editing = Boolean(id);
      if (editing && !existingRows.some((location) => location.id === id)) {
        throw new Error('Location was not found.');
      }

      const sameName = existingRows.some((location) => location.id !== id && location.name.trim().toLowerCase() === name.toLowerCase());
      if (sameName) throw new Error('DUPLICATE_NAME');

      const sameCode = code
        ? existingRows.some((location) => location.id !== id && location.code?.trim().toLowerCase() === code.toLowerCase())
        : false;
      if (sameCode) throw new Error('DUPLICATE_CODE');

      const values = { brandId, name, code, locationType, address, updatedAt: new Date() };
      if (editing) {
        await db().update(locations).set(values).where(eq(locations.id, id));
      } else {
        await db().insert(locations).values({ tenantId: user.tenantId, ...values });
      }
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'DUPLICATE_NAME') return duplicateText('Location name');
    if (error instanceof Error && error.message === 'DUPLICATE_CODE') return duplicateText('Location code');
    return { ok: false, error: error instanceof Error ? error.message : 'Could not save location.' };
  }

  revalidatePath('/company/locations');
  revalidatePath('/');
  return { ok: true, message: id ? 'Location updated.' : 'Location added.' };
}

export type HireBayPresence = {
  type: (typeof FLEET_LOCATION_TYPES)[number];
  label: string;
  present: boolean;
};

export async function listHireBayPresence(): Promise<HireBayPresence[]> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const rows = await db()
      .select({ locationType: locations.locationType })
      .from(locations)
      .where(and(eq(locations.tenantId, user.tenantId), isNull(locations.voidedAt)));
    return FLEET_LOCATION_TYPES.map((type) => ({
      type,
      label: LOCATION_TYPE_LABELS[type] ?? type,
      present: rows.some((r) => r.locationType === type),
    }));
  });
}

export async function ensureFleetBays(): Promise<CompanyActionState> {
  const user = await requireTenantContext();
  try {
    await assertPermission('company.locations.write', 'write');
    await assertModuleWrite('rental');
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'You do not have permission to do that.' };
  }

  try {
    const created = await withTenantContext(user.tenantId, async () => {
      const existing = await db()
        .select({ locationType: locations.locationType, code: locations.code })
        .from(locations)
        .where(and(eq(locations.tenantId, user.tenantId), isNull(locations.voidedAt)));
      const names: string[] = [];
      for (const type of FLEET_LOCATION_TYPES) {
        if (existing.some((row) => row.locationType === type)) continue;
        const def = FLEET_BAY_DEFAULTS[type];
        const codeTaken = existing.some(
          (row) => row.code?.trim().toLowerCase() === def.code.toLowerCase(),
        );
        await db().insert(locations).values({
          tenantId: user.tenantId,
          name: def.name,
          code: codeTaken ? `${def.code}-${type}` : def.code,
          locationType: type,
        });
        names.push(def.name);
      }
      return names;
    });
    revalidatePath('/company/locations');
    revalidatePath('/company/rental');
    revalidatePath('/inventory/on-rent');
    revalidatePath('/');
    if (created.length === 0) {
      return { ok: true, message: 'On rent, Wash and Repair locations already exist.' };
    }
    return { ok: true, message: `Added ${created.join(', ')}.` };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not create hire bays.' };
  }
}

export async function ensureFleetBaysFromForm(
  _state: CompanyActionState = emptyActionState,
  _formData: FormData,
): Promise<CompanyActionState> {
  return ensureFleetBays();
}

function usageReason(label: string, total: number, sample?: string | null): string | null {
  const n = Number(total);
  if (n <= 0) return null;
  return `${label}: ${n}` + (sample ? ` (e.g. ${sample})` : '') + '.';
}

/** Block delete when any live operational record still points at this location. */
async function assertLocationDeletable(tenantId: string, locationId: string): Promise<{ ok: boolean; reasons: string[] }> {
  const reasons: string[] = [];

  const [docs] = await db()
    .select({
      total: sql<number>`count(*)`,
      sample: sql<string | null>`min(${businessDocuments.documentNumber})`,
    })
    .from(businessDocuments)
    .where(
      and(
        eq(businessDocuments.tenantId, tenantId),
        eq(businessDocuments.locationId, locationId),
        isNull(businessDocuments.voidedAt),
      ),
    );
  const docReason = usageReason('Used on commercial document(s)', Number(docs?.total ?? 0), docs?.sample);
  if (docReason) reasons.push(docReason);

  const [txs] = await db()
    .select({
      total: sql<number>`count(*)`,
      sample: sql<string | null>`min(${transactions.description})`,
    })
    .from(transactions)
    .where(
      and(eq(transactions.tenantId, tenantId), eq(transactions.locationId, locationId), isNull(transactions.voidedAt)),
    );
  const txReason = usageReason('Used on simple-entry / journal transaction(s)', Number(txs?.total ?? 0), txs?.sample);
  if (txReason) reasons.push(txReason);

  const [journals] = await db()
    .select({ total: sql<number>`count(*)` })
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.tenantId, tenantId),
        eq(journalEntries.locationId, locationId),
        isNull(journalEntries.voidedAt),
      ),
    );
  const journalReason = usageReason('Used on journal entries', Number(journals?.total ?? 0));
  if (journalReason) reasons.push(journalReason);

  const [lines] = await db()
    .select({ total: sql<number>`count(*)` })
    .from(journalLines)
    .where(
      and(eq(journalLines.tenantId, tenantId), eq(journalLines.locationId, locationId), isNull(journalLines.voidedAt)),
    );
  const lineReason = usageReason('Used on journal lines', Number(lines?.total ?? 0));
  if (lineReason) reasons.push(lineReason);

  const [stock] = await db()
    .select({
      qty: sql<string>`coalesce(sum(abs(${inventoryStockLevels.qtyOnHand}::numeric)), 0)`,
    })
    .from(inventoryStockLevels)
    .where(and(eq(inventoryStockLevels.tenantId, tenantId), eq(inventoryStockLevels.locationId, locationId)));
  const qtyOnHand = Number(stock?.qty ?? 0);
  if (Math.abs(qtyOnHand) > 0.0001) {
    reasons.push(`Stock on hand is ${qtyOnHand}. Transfer or adjust to zero first.`);
  }

  const [movements] = await db()
    .select({ total: sql<number>`count(*)` })
    .from(inventoryMovements)
    .where(
      and(
        eq(inventoryMovements.tenantId, tenantId),
        or(eq(inventoryMovements.fromLocationId, locationId), eq(inventoryMovements.toLocationId, locationId)),
      ),
    );
  const movReason = usageReason('Used on stock movement(s)', Number(movements?.total ?? 0));
  if (movReason) reasons.push(movReason);

  const [stockDocs] = await db()
    .select({
      total: sql<number>`count(*)`,
      sample: sql<string | null>`min(${inventoryStockDocs.documentNumber})`,
    })
    .from(inventoryStockDocs)
    .where(
      and(
        eq(inventoryStockDocs.tenantId, tenantId),
        or(eq(inventoryStockDocs.fromLocationId, locationId), eq(inventoryStockDocs.toLocationId, locationId)),
        isNull(inventoryStockDocs.voidedAt),
      ),
    );
  const stockDocReason = usageReason(
    'Used on stock transfer/adjustment document(s)',
    Number(stockDocs?.total ?? 0),
    stockDocs?.sample,
  );
  if (stockDocReason) reasons.push(stockDocReason);

  const [registers] = await db()
    .select({
      total: sql<number>`count(*)`,
      sample: sql<string | null>`min(${posRegisters.name})`,
    })
    .from(posRegisters)
    .where(
      and(eq(posRegisters.tenantId, tenantId), eq(posRegisters.locationId, locationId), isNull(posRegisters.voidedAt)),
    );
  const registerReason = usageReason('Linked to POS register(s)', Number(registers?.total ?? 0), registers?.sample);
  if (registerReason) reasons.push(registerReason);

  const [bookings] = await db()
    .select({ total: sql<number>`count(*)` })
    .from(rentalBookingLines)
    .where(
      and(
        eq(rentalBookingLines.tenantId, tenantId),
        eq(rentalBookingLines.locationId, locationId),
        isNull(rentalBookingLines.voidedAt),
        sql`${rentalBookingLines.status} <> 'cancelled'`,
      ),
    );
  const bookingReason = usageReason('Used on hire booking line(s)', Number(bookings?.total ?? 0));
  if (bookingReason) reasons.push(bookingReason);

  return { ok: reasons.length === 0, reasons };
}

export async function getLocationDeleteBlockers(id: string): Promise<{ ok: boolean; reasons: string[] }> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const [existing] = await db()
      .select({ id: locations.id })
      .from(locations)
      .where(and(eq(locations.tenantId, user.tenantId), eq(locations.id, id), isNull(locations.voidedAt)))
      .limit(1);
    if (!existing) return { ok: false, reasons: ['Location not found.'] };
    return assertLocationDeletable(user.tenantId, id);
  });
}

export async function deleteLocationFromForm(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '').trim();
  if (!id) throw new Error('Location not found.');

  const user = await requireTenantContext();
  await requireWriteOrRedirect('company.locations.write', '/company/locations');
  await withTenantContext(user.tenantId, async () => {
    const [existing] = await db()
      .select({ id: locations.id, name: locations.name })
      .from(locations)
      .where(and(eq(locations.tenantId, user.tenantId), eq(locations.id, id), isNull(locations.voidedAt)))
      .limit(1);
    if (!existing) throw new Error('Location not found.');

    const check = await assertLocationDeletable(user.tenantId, id);
    if (!check.ok) {
      throw new Error(`Cannot delete: ${check.reasons.join(' ')}`);
    }

    await db()
      .update(locations)
      .set({ voidedAt: new Date(), status: 'inactive', updatedAt: new Date() })
      .where(eq(locations.id, id));

    await db().insert(auditLog).values({
      tenantId: user.tenantId,
      userId: user.id,
      action: 'DELETE',
      tableName: 'locations',
      recordId: id,
      oldValues: { name: existing.name },
      notes: 'Soft-voided location (not in use).',
    });
  });

  revalidatePath('/company/locations');
  revalidatePath('/');
}

export async function createCompany(formData: FormData): Promise<void> {
  const user = await requireTenantContext();
  await requireWriteOrRedirect('company.lifecycle.write', '/');
  const name = String(formData.get('name') ?? '');
  const parsed = createCompanySchema.parse({
    name,
    slug: slugify(String(formData.get('slug') ?? '') || name),
    country: String(formData.get('country') ?? 'Sri Lanka'),
    baseCurrency: String(formData.get('baseCurrency') ?? 'LKR'),
  });

  const [slugExists] = await platformDb().select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, parsed.slug)).limit(1);
  if (slugExists) throw new Error('Company slug already exists.');

  let createdId: string | null = null;
  await platformDb().transaction(async (tx) => {
    const [createdTenant] = await tx
      .insert(tenants)
      .values({
        name: parsed.name.trim(),
        slug: parsed.slug,
        plan: 'starter',
        entityKind: 'company',
        rbacEnforced: true,
        modules: modulesForPlan('starter'),
      })
      .returning({ id: tenants.id });

    if (!createdTenant) throw new Error('Could not create company.');
    createdId = createdTenant.id;

    await tx.insert(tenantMemberships).values({
      tenantId: createdTenant.id,
      userId: user.id,
      role: 'owner',
      status: 'active',
    });

    await tx.insert(companyProfiles).values({
      tenantId: createdTenant.id,
      legalName: parsed.name.trim(),
      country: parsed.country.trim(),
      baseCurrency: parsed.baseCurrency.trim().toUpperCase(),
      timezone: 'Asia/Colombo',
    });

    await tx.insert(taxProfiles).values({ tenantId: createdTenant.id });
    // D1 (2026-12-21): a new company values stock by FIFO, an LKAS 2 method.
    await tx.insert(inventorySettings).values({ tenantId: createdTenant.id, ...NEW_COMPANY_INVENTORY_SETTINGS });

    await tx.insert(accounts).values(
      DEFAULT_CHART_OF_ACCOUNTS.map((account) => ({
        tenantId: createdTenant.id,
        ...classifiedSeedValues(account),
      })),
    );

    await tx.insert(auditLog).values({
      tenantId: createdTenant.id,
      userId: user.id,
      action: 'CREATE',
      tableName: 'tenants',
      recordId: createdTenant.id,
      newValues: { name: parsed.name, slug: parsed.slug },
      notes: 'Created additional company and seeded chart of accounts.',
    });

    // P0b: the new company is an extra company on the subscription of the company it was made from (design 6.6).
    await attachExtraCompany(tx, user.tenantId, createdTenant.id, user.id);
  });

  if (createdId) {
    const newTenantId = createdId;
    await withTenantContext(newTenantId, async () => {
      await seedJobsForTenant(newTenantId);
      const [owner] = await db()
        .select({ id: tenantRoles.id })
        .from(tenantRoles)
        .where(and(eq(tenantRoles.tenantId, newTenantId), eq(tenantRoles.slug, 'owner'), isNull(tenantRoles.voidedAt)))
        .limit(1);
      if (owner) {
        await db()
          .update(tenantMemberships)
          .set({ primaryRoleId: owner.id, role: 'owner' })
          .where(
            and(
              eq(tenantMemberships.tenantId, newTenantId),
              eq(tenantMemberships.userId, user.id),
              isNull(tenantMemberships.voidedAt),
            ),
          );
      }
    });
  }

  revalidatePath('/settings');
}

export async function switchActiveCompany(formData: FormData): Promise<void> {
  const user = await requireTenantContext();
  const tenantId = String(formData.get('tenantId') ?? '');
  if (!tenantId) return;

  const [membership] = await platformDb()
    .select({ id: tenantMemberships.id })
    .from(tenantMemberships)
    .where(
      and(
        eq(tenantMemberships.userId, user.id),
        eq(tenantMemberships.tenantId, tenantId),
        eq(tenantMemberships.status, 'active'),
        isNull(tenantMemberships.voidedAt),
      ),
    )
    .limit(1);

  if (!membership) throw new Error('You do not have access to this company.');

  await platformDb().update(users).set({ tenantId, activeTenantId: tenantId, updatedAt: new Date() }).where(eq(users.id, user.id));
  redirect('/login?switched=1');
}
