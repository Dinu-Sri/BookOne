'use server';

import { revalidatePath } from 'next/cache';
import { requireTenantContext } from '@bookone/auth';
import { db, sql, withTenantContext } from '@bookone/db';
import { assertPermission } from '@/lib/access';
import { userMessageForError } from '@/lib/coreguard-errors';
import { assertModuleWrite } from '@/lib/module-access';
import { DEFAULT_PLACE, locationIdOf, NO_LOCATION } from '@/lib/stocktake';
import { advanceDue, dueState, type DueState, type RepeatEvery } from '@/lib/stocktake-schedule';

/**
 * Inventory → Stocktakes, Release C2 (docs/STOCKTAKE_DESIGN.md section 13): schedules (when to count what, and where) and
 * campaigns (several places counted together). Planning only: a count started here opens through lib/stocktake-start, the
 * same held, guarded path as Start stocktake. inventory.stocktakes.write manages them.
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
type Row = Record<string, string | number | boolean | null>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const REPEATS: RepeatEvery[] = ['once', 'week', 'month', 'quarter', 'year'];

async function rows<T = Row>(query: ReturnType<typeof sql>): Promise<T[]> {
  return (await db().execute(query)) as unknown as T[];
}

function need(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

async function manager() {
  await assertModuleWrite('inventory');
  await assertPermission('inventory.stocktakes.write', 'write');
  return requireTenantContext();
}

async function reader() {
  await assertPermission('inventory.stocktakes.read', 'read');
  return requireTenantContext();
}

/** The company's calendar date (Sri Lanka). */
function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo' }).format(new Date());
}

export type StocktakeScheduleRow = {
  id: string;
  name: string;
  locationIds: string[];
  places: string[];
  countType: 'full' | 'category';
  categoryId: string | null;
  categoryName: string | null;
  repeatEvery: RepeatEvery;
  nextDue: string | null;
  remindDays: number;
  active: boolean;
  note: string | null;
  version: number;
  due: DueState | null;
  lastStartedAt: string | null;
  lastCampaign: { id: string; reference: string } | null;
};

function idsOf(value: unknown): string[] {
  const v = typeof value === 'string' ? (JSON.parse(value) as unknown) : value;
  return Array.isArray(v) ? v.map(String) : [];
}

export async function listStocktakeSchedules(): Promise<StocktakeScheduleRow[]> {
  const user = await reader();
  return withTenantContext(user.tenantId, async () => {
    const list = await rows<Row>(sql`
      SELECT s.*, s.last_started_at::text AS last_started, c.name AS category_name, k.reference AS campaign_reference
        FROM stocktake_schedules s
        LEFT JOIN inventory_product_categories c ON c.id = s.category_id
        LEFT JOIN stocktake_campaigns k ON k.id = s.last_campaign_id
       WHERE s.tenant_id = ${user.tenantId}::uuid
       ORDER BY s.active DESC, s.next_due NULLS LAST, s.name`);
    const places = await rows<Row>(sql`SELECT id, name FROM locations WHERE tenant_id = ${user.tenantId}::uuid`);
    const nameOf = new Map(places.map((p) => [String(p.id), String(p.name)]));
    const now = today();
    return list.map((s) => {
      const locationIds = idsOf(s.location_ids);
      const nextDue = s.next_due ? String(s.next_due) : null;
      return {
        id: String(s.id),
        name: String(s.name),
        locationIds,
        places: locationIds.map((id) => (id === NO_LOCATION ? DEFAULT_PLACE : (nameOf.get(id) ?? 'Removed location'))),
        countType: s.count_type === 'category' ? 'category' : 'full',
        categoryId: s.category_id ? String(s.category_id) : null,
        categoryName: s.category_name ? String(s.category_name) : null,
        repeatEvery: (REPEATS.includes(s.repeat_every as RepeatEvery) ? s.repeat_every : 'month') as RepeatEvery,
        nextDue,
        remindDays: Number(s.remind_days),
        active: Boolean(s.active),
        note: s.note ? String(s.note) : null,
        version: Number(s.version),
        due: s.active && nextDue ? dueState(nextDue, Number(s.remind_days), now) : null,
        lastStartedAt: s.last_started ? String(s.last_started) : null,
        lastCampaign: s.last_campaign_id && s.campaign_reference ? { id: String(s.last_campaign_id), reference: String(s.campaign_reference) } : null,
      };
    });
  });
}

/** Reminders: active schedules due within their reminder days, due today or overdue (dashboard and the Stocktakes list). */
export async function stocktakeReminders(): Promise<{ overdue: number; due: number; soon: number }> {
  const list = await listStocktakeSchedules();
  return {
    overdue: list.filter((s) => s.due === 'overdue').length,
    due: list.filter((s) => s.due === 'due').length,
    soon: list.filter((s) => s.due === 'soon').length,
  };
}

export type ScheduleInput = {
  id?: string;
  expectedVersion?: number;
  name: string;
  locationIds: string[];
  countType: 'full' | 'category';
  categoryId?: string;
  repeatEvery: RepeatEvery;
  nextDue: string;
  remindDays: number;
  note?: string;
};

export async function saveStocktakeSchedule(input: ScheduleInput): Promise<Result<{ id: string }>> {
  try {
    const user = await manager();
    const name = String(input.name ?? '').trim();
    need(name.length >= 2, 'Give the schedule a name, for example "Month-end count".');
    const locationIds = [...new Set((input.locationIds ?? []).filter((id) => id === NO_LOCATION || UUID.test(id)))];
    need(locationIds.length > 0, 'Choose at least one location.');
    need(locationIds.length <= 50, 'A schedule counts at most 50 locations.');
    need(['full', 'category'].includes(input.countType), 'Choose what to count.');
    if (input.countType === 'category') need(UUID.test(String(input.categoryId ?? '')), 'Choose the category to count.');
    need(REPEATS.includes(input.repeatEvery), 'Choose how often.');
    need(DATE.test(String(input.nextDue ?? '')), 'Enter the date of the next count.');
    const remind = Math.round(Number(input.remindDays));
    need(Number.isFinite(remind) && remind >= 0 && remind <= 60, 'Remind between 0 and 60 days before.');
    const note = input.note?.trim().slice(0, 500) || null;
    const categoryId = input.countType === 'category' ? input.categoryId! : null;
    const id = await withTenantContext(user.tenantId, async () => {
      const places = locationIds.filter((l) => l !== NO_LOCATION);
      if (places.length) {
        const found = await rows<Row>(sql`
          SELECT id FROM locations WHERE tenant_id = ${user.tenantId}::uuid AND voided_at IS NULL
             AND location_type NOT IN ('on_rent', 'repair', 'wash', 'quarantine') AND id IN (${sql.join(places.map((p) => sql`${p}::uuid`), sql`, `)})`);
        need(found.length === places.length, 'A chosen location was not found or is not counted (rental fleet and damaged-stock places).');
      }
      if (categoryId) {
        const [cat] = await rows<Row>(sql`SELECT id FROM inventory_product_categories WHERE id = ${categoryId}::uuid AND tenant_id = ${user.tenantId}::uuid AND voided_at IS NULL`);
        need(Boolean(cat), 'This category was not found.');
      }
      if (input.id) {
        need(UUID.test(input.id), 'This schedule was not found.');
        const [done] = await rows<Row>(sql`
          UPDATE stocktake_schedules SET name = ${name}, location_ids = ${JSON.stringify(locationIds)}::jsonb, count_type = ${input.countType},
                 category_id = ${categoryId}::uuid, repeat_every = ${input.repeatEvery}, next_due = ${input.nextDue}, remind_days = ${remind},
                 note = ${note}, active = true, version = version + 1, updated_at = now()
           WHERE id = ${input.id}::uuid AND tenant_id = ${user.tenantId}::uuid AND version = ${Number(input.expectedVersion ?? 0)}
          RETURNING id`);
        need(Boolean(done), 'Someone changed this schedule after you opened it. Reload and try again.');
        return String(done!.id);
      }
      const [made] = await rows<Row>(sql`
        INSERT INTO stocktake_schedules(tenant_id, name, location_ids, count_type, category_id, repeat_every, next_due, remind_days, note, created_by)
        VALUES (${user.tenantId}::uuid, ${name}, ${JSON.stringify(locationIds)}::jsonb, ${input.countType}, ${categoryId}::uuid, ${input.repeatEvery},
                ${input.nextDue}, ${remind}, ${note}, ${user.id}::uuid)
        RETURNING id`);
      return String(made!.id);
    });
    revalidatePath('/inventory/stocktakes');
    return { ok: true, id };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not save the schedule.') };
  }
}

/** Stop a schedule (kept on record; Edit and save starts it again). */
export async function stopStocktakeSchedule(input: { id: string; expectedVersion: number }): Promise<Result> {
  try {
    const user = await manager();
    need(UUID.test(input.id), 'This schedule was not found.');
    await withTenantContext(user.tenantId, async () => {
      const [done] = await rows<Row>(sql`
        UPDATE stocktake_schedules SET active = false, version = version + 1, updated_at = now()
         WHERE id = ${input.id}::uuid AND tenant_id = ${user.tenantId}::uuid AND version = ${input.expectedVersion} RETURNING id`);
      need(Boolean(done), 'Someone changed this schedule after you opened it. Reload and try again.');
    });
    revalidatePath('/inventory/stocktakes');
    return { ok: true };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not stop the schedule.') };
  }
}

/**
 * Start several places at once (a campaign), all or none: one transaction, so a place that is already being counted or has
 * nothing to count stops the whole start and names the place. One place: a plain count, no campaign.
 */
export async function startStocktakeCampaign(input: {
  name?: string;
  locationIds: string[];
  countType: 'full' | 'selected' | 'spot' | 'category';
  productIds?: string[];
  categoryId?: string;
  accountingDate: string;
  note?: string;
  scheduleId?: string;
  scheduleVersion?: number;
}): Promise<Result<{ campaignId: string | null; reference: string | null; sessionIds: string[] }>> {
  try {
    const user = await manager();
    const locationIds = [...new Set((input.locationIds ?? []).filter((id) => id === NO_LOCATION || UUID.test(id)))];
    need(locationIds.length > 0, 'Choose at least one location.');
    need(locationIds.length <= 50, 'Count at most 50 locations at once.');
    need(['full', 'selected', 'spot', 'category'].includes(input.countType), 'Choose what to count.');
    if (input.countType === 'category') need(UUID.test(String(input.categoryId ?? '')), 'Choose the category to count.');
    need(DATE.test(input.accountingDate), 'Enter the count date.');
    const chosen = [...new Set((input.productIds ?? []).filter((id) => UUID.test(id)))];
    if (input.countType === 'selected' || input.countType === 'spot') need(chosen.length > 0, 'Choose at least one product to count.');
    if (input.countType === 'spot') need(chosen.length <= 20, 'A spot check counts at most 20 products. Use Selected products for more.');
    if (input.scheduleId) need(UUID.test(input.scheduleId), 'This schedule was not found.');
    const { getInventorySettings } = await import('@/app/actions/inventory-settings');
    const cfg = await getInventorySettings();
    const { openCampaign, openCount } = await import('@/lib/stocktake-start');
    const out = await withTenantContext(user.tenantId, () =>
      db().transaction(async () => {
        let schedule: Row | undefined;
        if (input.scheduleId) {
          [schedule] = await rows<Row>(sql`
            SELECT * FROM stocktake_schedules WHERE id = ${input.scheduleId}::uuid AND tenant_id = ${user.tenantId}::uuid FOR UPDATE`);
          need(Boolean(schedule?.active), 'This schedule was not found or is stopped.');
          need(Number(schedule!.version) === Number(input.scheduleVersion), 'Someone changed this schedule after you opened it. Reload and try again.');
        }
        // Started from a schedule: what and where come from the saved schedule, not from the screen.
        const places = schedule ? idsOf(schedule.location_ids) : locationIds;
        const countType = schedule ? (schedule.count_type === 'category' ? 'category' : 'full') : input.countType;
        const categoryId = schedule ? (schedule.category_id ? String(schedule.category_id) : undefined) : input.categoryId;
        const campaign =
          places.length > 1 ? await openCampaign(user, { name: input.name ?? String(schedule?.name ?? ''), accountingDate: input.accountingDate, scheduleId: input.scheduleId ?? null }) : null;
        const sessionIds: string[] = [];
        for (const loc of places) {
          sessionIds.push(
            await openCount(user, cfg.costingMethod, {
              locationId: locationIdOf(loc),
              countType,
              productIds: chosen,
              categoryId,
              accountingDate: input.accountingDate,
              note: input.note,
              campaignId: campaign?.id ?? null,
            }),
          );
        }
        if (schedule) {
          const every = String(schedule.repeat_every) as RepeatEvery;
          const next = advanceDue(String(schedule.next_due), every, today());
          await db().execute(sql`
            UPDATE stocktake_schedules SET next_due = ${next}, active = ${next !== null}, last_started_at = now(), last_campaign_id = ${campaign?.id ?? null}::uuid,
                   version = version + 1, updated_at = now()
             WHERE id = ${schedule.id as string}::uuid`);
        }
        return { campaignId: campaign?.id ?? null, reference: campaign?.reference ?? null, sessionIds };
      }),
    );
    revalidatePath('/inventory/stocktakes');
    return { ok: true, ...out };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not start the stocktakes.') };
  }
}
