'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireTenantContext } from '@bookone/auth';
import { and, asc, db, eq, isNull, locations, posRegisters, sql, withTenantContext } from '@bookone/db';
import { currentDimensionScope } from '@/lib/dimension-scope';
import { inDimensionScope } from '@bookone/auth';
import { requireWriteOrRedirect } from '@/lib/access';

/** Register master lives on /company/sales with VAT settings. */
const POS_REGISTER_WRITE = 'company.sales_settings.write';

export interface PosRegisterRow {
  id: string;
  code: string;
  name: string;
  locationId: string | null;
  printMode: string;
  thermalDeviceHint: string | null;
  receiptFooter: string | null;
  defaultPaymentAccountCode: string;
  isActive: boolean;
  sortOrder: number;
}

const registerSchema = z.object({
  id: z.string().uuid().optional(),
  code: z.string().min(1).max(40),
  name: z.string().min(1).max(120),
  locationId: z.string().uuid().optional().nullable(),
  printMode: z.enum(['browser', 'thermal', 'both', 'manual']),
  thermalDeviceHint: z.string().max(255).optional(),
  receiptFooter: z.string().max(2000).optional(),
  defaultPaymentAccountCode: z.string().max(20).default('1000'),
  isActive: z.boolean().default(true),
});

export async function listPosRegisters(): Promise<PosRegisterRow[]> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const rows = await db()
      .select()
      .from(posRegisters)
      .where(and(eq(posRegisters.tenantId, user.tenantId), isNull(posRegisters.voidedAt)))
      .orderBy(asc(posRegisters.sortOrder), asc(posRegisters.code));

    // Migration seeds REG-01. Do not insert on this read path.

    const scope = await currentDimensionScope();
    const locRows = await db()
      .select({ id: locations.id, brandId: locations.brandId })
      .from(locations)
      .where(and(eq(locations.tenantId, user.tenantId), isNull(locations.voidedAt)));
    const brandByLoc = new Map(locRows.map((l) => [l.id, l.brandId ?? null]));
    const mapped = rows.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      locationId: r.locationId ?? null,
      printMode: r.printMode,
      thermalDeviceHint: r.thermalDeviceHint,
      receiptFooter: r.receiptFooter,
      defaultPaymentAccountCode: r.defaultPaymentAccountCode,
      isActive: r.isActive === '1',
      sortOrder: r.sortOrder,
    }));
    return mapped.filter((r) =>
      inDimensionScope(scope, {
        locationId: r.locationId,
        brandId: r.locationId ? brandByLoc.get(r.locationId) ?? null : null,
      }),
    );
  });
}

export async function savePosRegisterFromForm(formData: FormData): Promise<void> {
  const locationRaw = String(formData.get('locationId') ?? '').trim();
  const parsed = registerSchema.parse({
    id: String(formData.get('id') ?? '') || undefined,
    code: String(formData.get('code') ?? '').trim().toUpperCase(),
    name: String(formData.get('name') ?? '').trim(),
    locationId: locationRaw || null,
    printMode: String(formData.get('printMode') ?? 'browser'),
    thermalDeviceHint: String(formData.get('thermalDeviceHint') ?? ''),
    receiptFooter: String(formData.get('receiptFooter') ?? ''),
    defaultPaymentAccountCode: String(formData.get('defaultPaymentAccountCode') ?? '1000') || '1000',
    isActive: formData.get('isActive') === 'on' || formData.get('isActive') === '1',
  });

  const user = await requireTenantContext();
  await requireWriteOrRedirect(POS_REGISTER_WRITE, '/company/sales#pos-registers');
  await withTenantContext(user.tenantId, async () => {
    if (parsed.locationId) {
      const [loc] = await db()
        .select({ id: locations.id })
        .from(locations)
        .where(
          and(
            eq(locations.tenantId, user.tenantId),
            eq(locations.id, parsed.locationId),
            isNull(locations.voidedAt),
          ),
        )
        .limit(1);
      if (!loc) throw new Error('Selected location was not found.');
    }

    const [same] = await db()
      .select({ id: posRegisters.id, name: posRegisters.name })
      .from(posRegisters)
      .where(
        and(
          eq(posRegisters.tenantId, user.tenantId),
          eq(posRegisters.code, parsed.code),
          isNull(posRegisters.voidedAt),
          parsed.id ? sql`${posRegisters.id} <> ${parsed.id}` : undefined,
        ),
      )
      .limit(1);
    if (same) throw new Error(`The code ${parsed.code} is already used by the register "${same.name}". Choose another code.`);

    const values = {
      tenantId: user.tenantId,
      code: parsed.code,
      name: parsed.name,
      locationId: parsed.locationId || null,
      printMode: parsed.printMode,
      thermalDeviceHint: parsed.thermalDeviceHint?.trim() || null,
      receiptFooter: parsed.receiptFooter?.trim() || null,
      defaultPaymentAccountCode: parsed.defaultPaymentAccountCode,
      isActive: parsed.isActive ? '1' : '0',
      updatedAt: new Date(),
    };

    if (parsed.id) {
      await db()
        .update(posRegisters)
        .set(values)
        .where(
          and(
            eq(posRegisters.tenantId, user.tenantId),
            eq(posRegisters.id, parsed.id),
            isNull(posRegisters.voidedAt),
          ),
        );
    } else {
      const existing = await db()
        .select({ id: posRegisters.id })
        .from(posRegisters)
        .where(and(eq(posRegisters.tenantId, user.tenantId), isNull(posRegisters.voidedAt)));
      await db().insert(posRegisters).values({
        ...values,
        sortOrder: existing.length,
      });
    }
  });

  revalidatePath('/company/sales');
  revalidatePath('/pos');
  revalidatePath('/sales/pos');
  const { redirect } = await import('next/navigation');
  redirect('/company/sales?flash=saved#pos-registers');
}

export async function archivePosRegisterFromForm(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  if (!id) throw new Error('Register id required.');

  const user = await requireTenantContext();
  await requireWriteOrRedirect(POS_REGISTER_WRITE, '/company/sales#pos-registers');
  await withTenantContext(user.tenantId, async () => {
    const active = await db()
      .select({ id: posRegisters.id })
      .from(posRegisters)
      .where(
        and(
          eq(posRegisters.tenantId, user.tenantId),
          eq(posRegisters.isActive, '1'),
          isNull(posRegisters.voidedAt),
        ),
      );
    if (active.length <= 1 && active[0]?.id === id) {
      throw new Error('Keep at least one active register.');
    }
    await db()
      .update(posRegisters)
      .set({ voidedAt: new Date(), isActive: '0', updatedAt: new Date() })
      .where(and(eq(posRegisters.tenantId, user.tenantId), eq(posRegisters.id, id)));
  });

  revalidatePath('/company/sales');
  const { redirect } = await import('next/navigation');
  redirect('/company/sales?flash=saved#pos-registers');
}
