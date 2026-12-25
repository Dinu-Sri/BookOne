'use server';

/**
 * Fixed assets, phase C (docs/ASSETS_MODULE_DESIGN.md sections 7 and 13): verification rounds. A round freezes the assets in its
 * scope; counters record what they found (with photos); a reviewer decides each difference; an approver closes it with a signature,
 * which posts write-offs and moves through the same code as Disposals and Move (lib/asset-writes.ts) in one transaction.
 * Guard G19 keeps rounds as recorded; CG-F07 watches the register against them.
 */
import { sriLankaToday } from '@/lib/sri-lanka-day';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireTenantContext } from '@bookone/auth';
import { db, sql, withTenantContext } from '@bookone/db';
import { childKey } from '@bookone/ledger-core';
import { assertPermission, getMyAccess } from '@/lib/access';
import { MAX_ASSET_FILE_BYTES, PHOTO_TYPES, photoBytes, signatureFromDataUrl, storeAssetBytes } from '@/lib/asset-files';
import { qrCodeFromScan } from '@/lib/asset-tracking';
import {
  MAX_ROUND_PHOTOS,
  closeProblem,
  decisionsFor,
  handOverProblem,
  mayApprove,
  nextVerificationDue,
  roundNumber,
  roundSummary,
  verifiedOnClose,
  type RoundStatus,
  type RoundSummary,
  type VerificationDecision,
  type VerificationResult,
} from '@/lib/asset-verification';
import { assetRows, assetSettings, rows } from '@/lib/assets-db';
import { disposeAssetNow, moveAssetNow, placesOf } from '@/lib/asset-writes';
import { userMessageForError } from '@/lib/coreguard-errors';
import { assertModuleWrite } from '@/lib/module-access';
import { oncePerForm } from '@/lib/operation';
import { isPrimaryCompanyOwner } from '@/lib/tenant-archive';

type Result<T> = ({ ok: true } & T) | { ok: false; error: string };
const fail = (error: unknown): { ok: false; error: string } => ({
  ok: false,
  error: error instanceof z.ZodError ? (error.issues[0]?.message ?? 'Check the form.') : userMessageForError(error, 'Could not save the round.'),
});
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.');
const key = z.string().min(16).max(80);
const uuid = z.string().uuid();
const today = sriLankaToday;
const str = (v: unknown) => (v == null ? null : String(v));
const lock = (tenantId: string) => db().execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`asset-run:${tenantId}`}))`);
const uuidArray = (ids: readonly string[]) => sql`${`{${ids.join(',')}}`}::uuid[]`;

/** Start, review, cancel: the register's write access. */
async function manager() {
  await assertPermission('assets.register.write', 'write');
  await assertModuleWrite('assets');
  return requireTenantContext();
}
async function counter() {
  await assertPermission('assets.verification.count', 'write');
  await assertModuleWrite('assets');
  return requireTenantContext();
}
async function approver() {
  await assertPermission('assets.verification.approve', 'write');
  await assertModuleWrite('assets');
  return requireTenantContext();
}
async function reader() {
  await assertPermission('assets.register.read', 'read');
  return requireTenantContext();
}

function refresh(roundId?: string) {
  revalidatePath('/assets');
  revalidatePath('/assets/verification');
  if (roundId) revalidatePath(`/assets/verification/${roundId}`);
}

type RoundRow = {
  id: string;
  number: string;
  name: string;
  status: RoundStatus;
  counterIds: string[];
  startedOn: string;
  deadline: string | null;
};

async function roundFor(tenantId: string, roundId: string, forUpdate = false): Promise<RoundRow> {
  const [r] = await rows(sql`
    SELECT id, number, name, status, counter_ids, started_on, deadline FROM asset_verification_rounds
     WHERE id = ${roundId}::uuid AND tenant_id = ${tenantId}::uuid ${forUpdate ? sql`FOR UPDATE` : sql``}`);
  if (!r) throw new Error('That verification round was not found.');
  return {
    id: String(r.id),
    number: String(r.number),
    name: String(r.name),
    status: r.status as RoundStatus,
    counterIds: (r.counter_ids as string[] | null) ?? [],
    startedOn: String(r.started_on),
    deadline: str(r.deadline),
  };
}

function needStatus(round: RoundRow, status: RoundStatus, words: string) {
  if (round.status !== status) {
    const now = { counting: 'is being counted', review: 'is in review', closed: 'is closed', cancelled: 'was cancelled' }[round.status];
    throw new Error(`Round ${round.number} ${now}; ${words}`);
  }
}

/** Named counters only count their round; anyone who manages the register may count too. */
async function assertMayCount(round: RoundRow, userId: string) {
  if (round.counterIds.length === 0 || round.counterIds.includes(userId)) return;
  const access = await getMyAccess();
  if (access?.allows('assets.register.write', 'write')) return;
  throw new Error(`You are not one of the counters of round ${round.number}.`);
}

// ── Scope and start ──

const scopeSchema = z.object({
  brandId: uuid.nullable().optional(),
  locationIds: z.array(uuid).max(200).default([]),
  categoryIds: z.array(uuid).max(200).default([]),
});

function scopeFilter(tenantId: string, s: z.output<typeof scopeSchema>) {
  return sql`a.tenant_id = ${tenantId}::uuid AND a.status = 'active'
    ${s.brandId ? sql`AND a.brand_id = ${s.brandId}::uuid` : sql``}
    ${s.locationIds.length ? sql`AND a.location_id = ANY(${uuidArray(s.locationIds)})` : sql``}
    ${s.categoryIds.length ? sql`AND a.category_id = ANY(${uuidArray(s.categoryIds)})` : sql``}`;
}

/** How many assets a round with this scope would count. */
export async function previewVerificationScope(input: z.input<typeof scopeSchema>): Promise<Result<{ assets: number }>> {
  try {
    const user = await reader();
    const s = scopeSchema.parse(input);
    return await withTenantContext(user.tenantId, async () => {
      const [r] = await rows(sql`SELECT count(*)::int AS n FROM assets a WHERE ${scopeFilter(user.tenantId, s)}`);
      return { ok: true as const, assets: Number(r?.n ?? 0) };
    });
  } catch (e) {
    return fail(e);
  }
}

const startSchema = scopeSchema.extend({
  name: z.string().trim().min(1, 'Name the round.').max(120),
  deadline: date.nullable().optional(),
  counterIds: z.array(uuid).max(100).default([]),
  note: z.string().trim().max(500).optional(),
  operationKey: key,
});

/** Start a round: the active assets in its scope are frozen with where they were expected to be. */
export async function startVerificationRound(input: z.input<typeof startSchema>): Promise<Result<{ id: string; number: string; assets: number }>> {
  try {
    const user = await manager();
    const s = startSchema.parse(input);
    const on = today();
    if (s.deadline && s.deadline < on) throw new Error('The deadline is in the past.');
    return await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey: s.operationKey, kind: 'asset_verification_start', request: { ...s, operationKey: undefined } }, async () => {
        await lock(user.tenantId);
        if (s.counterIds.length) {
          const [known] = await rows(sql`
            SELECT count(DISTINCT m.user_id)::int AS n FROM tenant_memberships m
             WHERE m.voided_at IS NULL AND m.tenant_id = ${user.tenantId}::uuid AND m.user_id = ANY(${uuidArray(s.counterIds)})`);
          if (Number(known?.n ?? 0) !== new Set(s.counterIds).size) throw new Error('Choose counters from the people of this company.');
        }
        const [count] = await rows(sql`SELECT count(*)::int AS n FROM assets a WHERE ${scopeFilter(user.tenantId, s)}`);
        if (!Number(count?.n)) throw new Error('No assets in use match this scope. Choose other locations or categories.');
        const year = Number(on.slice(0, 4));
        const [last] = await rows(sql`
          SELECT count(*)::int AS n FROM asset_verification_rounds WHERE tenant_id = ${user.tenantId}::uuid AND number LIKE ${`AVR-${year}-%`}`);
        const number = roundNumber(year, Number(last?.n ?? 0) + 1);
        const [made] = await rows(sql`
          INSERT INTO asset_verification_rounds(tenant_id, number, name, brand_id, location_ids, category_ids, deadline, counter_ids, started_on, started_by, note)
          VALUES (${user.tenantId}::uuid, ${number}, ${s.name}, ${s.brandId ?? null}::uuid, ${uuidArray(s.locationIds)}, ${uuidArray(s.categoryIds)},
                  ${s.deadline ?? null}, ${uuidArray(s.counterIds)}, ${on}, ${user.id}::uuid, ${s.note || null})
          RETURNING id`);
        const roundId = String(made!.id);
        await db().execute(sql`
          INSERT INTO asset_verification_items(tenant_id, round_id, asset_id, tag, name, expected_brand_id, expected_location_id, expected_area_id,
                                               expected_party_id, expected_department_id)
          SELECT a.tenant_id, ${roundId}::uuid, a.id, a.tag, a.name, a.brand_id, a.location_id, a.area_id, a.custodian_party_id, a.custodian_department_id
            FROM assets a WHERE ${scopeFilter(user.tenantId, s)} ORDER BY a.tag`);
        refresh();
        return { ok: true as const, id: roundId, number, assets: Number(count!.n) };
      }),
    );
  } catch (e) {
    return fail(e);
  }
}

// ── Counting ──

const resultSchema = z
  .object({
    itemId: uuid,
    result: z.enum(['found', 'elsewhere', 'damaged', 'not_found']).nullable(),
    foundLocationId: uuid.nullable().optional(),
    foundAreaId: uuid.nullable().optional(),
    note: z.string().trim().max(500).optional(),
  })
  .superRefine((r, ctx) => {
    if (r.result === 'elsewhere' && !r.foundLocationId) ctx.addIssue({ code: 'custom', message: 'Choose where the asset was found.', path: ['foundLocationId'] });
  });

/** Record (or clear, with result null) what a counter found. Only while the round is counted. */
export async function recordVerificationResult(input: z.input<typeof resultSchema>): Promise<Result<object>> {
  try {
    const user = await counter();
    const r = resultSchema.parse(input);
    return await withTenantContext(user.tenantId, async () => {
      const [item] = await rows(sql`
        SELECT i.round_id, i.asset_id FROM asset_verification_items i WHERE i.id = ${r.itemId}::uuid AND i.tenant_id = ${user.tenantId}::uuid`);
      if (!item) throw new Error('That asset is not in the round.');
      if (!item.asset_id) throw new Error('A tag that is not in the register has no result; the reviewer notes it.');
      const round = await roundFor(user.tenantId, String(item.round_id), true);
      needStatus(round, 'counting', 'counts are entered while it is counted.');
      await assertMayCount(round, user.id);
      const elsewhere = r.result === 'elsewhere';
      if (elsewhere) {
        const places = await placesOf(user.tenantId);
        if (!places.locations.some((l) => l.id === r.foundLocationId)) throw new Error('Choose where the asset was found.');
        if (r.foundAreaId && !places.areas.some((a) => a.id === r.foundAreaId && a.locationId === r.foundLocationId)) throw new Error('Choose an area of that location.');
      }
      await db().execute(sql`
        UPDATE asset_verification_items
           SET result = ${r.result}, found_location_id = ${elsewhere ? r.foundLocationId! : null}::uuid, found_area_id = ${elsewhere ? (r.foundAreaId ?? null) : null}::uuid,
               note = ${r.note || null}, counted_by = ${r.result ? user.id : null}::uuid, counted_at = ${r.result ? sql`now()` : sql`NULL`}
         WHERE id = ${r.itemId}::uuid`);
      refresh(round.id);
      return { ok: true as const };
    });
  } catch (e) {
    return fail(e);
  }
}

const scanSchema = z.object({ roundId: uuid, text: z.string().trim().min(1, 'Scan or type a tag.').max(200) });

/**
 * A scan in a round: an asset on the list is marked found (unless already counted) and returned; a tag or code not on the list
 * is kept once as an unknown tag for the reviewer.
 */
export async function recordVerificationScan(
  input: z.input<typeof scanSchema>,
): Promise<Result<{ itemId: string; tag: string; name: string; unknown: boolean; already: boolean; notInRound: boolean }>> {
  try {
    const user = await counter();
    const s = scanSchema.parse(input);
    return await withTenantContext(user.tenantId, async () => {
      const round = await roundFor(user.tenantId, s.roundId, true);
      needStatus(round, 'counting', 'scans are taken while it is counted.');
      await assertMayCount(round, user.id);
      const code = qrCodeFromScan(s.text);
      const [asset] = code
        ? await rows(sql`SELECT a.id, a.tag, a.name FROM asset_codes c JOIN assets a ON a.id = c.asset_id WHERE c.code = ${code.toLowerCase()} AND c.tenant_id = ${user.tenantId}::uuid`)
        : await rows(sql`SELECT id, tag, name FROM assets WHERE tenant_id = ${user.tenantId}::uuid AND upper(tag) = ${s.text.toUpperCase()} LIMIT 1`);
      if (asset) {
        const [item] = await rows(sql`SELECT id, result FROM asset_verification_items WHERE round_id = ${round.id}::uuid AND asset_id = ${String(asset.id)}::uuid`);
        if (item) {
          if (!item.result) {
            await db().execute(sql`UPDATE asset_verification_items SET result = 'found', counted_by = ${user.id}::uuid, counted_at = now() WHERE id = ${String(item.id)}::uuid`);
          }
          refresh(round.id);
          return { ok: true as const, itemId: String(item.id), tag: String(asset.tag), name: String(asset.name), unknown: false, already: Boolean(item.result), notInRound: false };
        }
      }
      // Not on the frozen list (another place, or not in the register): kept once for the reviewer.
      const text = asset ? `${String(asset.tag)} (not in this round)` : s.text;
      const [seen] = await rows(sql`SELECT id FROM asset_verification_items WHERE round_id = ${round.id}::uuid AND asset_id IS NULL AND scanned_text = ${text}`);
      const id = seen
        ? String(seen.id)
        : String(
            (
              await rows(sql`
                INSERT INTO asset_verification_items(tenant_id, round_id, scanned_text, counted_by, counted_at)
                VALUES (${user.tenantId}::uuid, ${round.id}::uuid, ${text}, ${user.id}::uuid, now()) RETURNING id`)
            )[0]!.id,
          );
      refresh(round.id);
      return {
        ok: true as const, itemId: id, tag: asset ? String(asset.tag) : s.text, name: asset ? String(asset.name) : 'Not in the register',
        unknown: true, already: Boolean(seen), notInRound: Boolean(asset),
      };
    });
  } catch (e) {
    return fail(e);
  }
}

/** Photos of an asset in a round (at most 5 per asset per round), kept on the asset and its history. */
export async function addVerificationPhotos(form: FormData): Promise<Result<{ added: number }>> {
  try {
    const user = await counter();
    const itemId = uuid.parse(form.get('itemId'));
    const files = form.getAll('files').filter((f): f is File => typeof f === 'object' && f !== null && 'arrayBuffer' in f && (f as File).size > 0);
    if (files.length === 0) throw new Error('Take or choose a photo first.');
    for (const f of files) {
      if (!PHOTO_TYPES.has(f.type)) throw new Error(`${f.name} is not a photo.`);
      if (f.size > MAX_ASSET_FILE_BYTES) throw new Error(`${f.name} is larger than ${Math.round(MAX_ASSET_FILE_BYTES / 1024 / 1024) || 1} MB.`);
    }
    return await withTenantContext(user.tenantId, async () => {
      const [item] = await rows(sql`SELECT round_id, asset_id FROM asset_verification_items WHERE id = ${itemId}::uuid AND tenant_id = ${user.tenantId}::uuid`);
      if (!item?.asset_id) throw new Error('Photos are taken of an asset in the round.');
      const round = await roundFor(user.tenantId, String(item.round_id), true);
      if (round.status !== 'counting' && round.status !== 'review') throw new Error(`Round ${round.number} is finished; it is kept as it was.`);
      await assertMayCount(round, user.id);
      const [had] = await rows(sql`SELECT count(*)::int AS n FROM asset_files WHERE removed_at IS NULL AND round_id = ${round.id}::uuid AND asset_id = ${String(item.asset_id)}::uuid`);
      if (Number(had?.n ?? 0) + files.length > MAX_ROUND_PHOTOS) throw new Error(`Keep at most ${MAX_ROUND_PHOTOS} photos of an asset in a round.`);
      for (const f of files) {
        const bytes = await photoBytes(f);
        const storageKey = await storeAssetBytes({ tenantId: user.tenantId, folder: 'photos', ext: 'webp', bytes, contentType: 'image/webp' });
        const name = f.name.replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 200) || 'photo';
        const [row] = await rows(sql`
          INSERT INTO asset_files(tenant_id, asset_id, kind, storage_key, file_name, content_type, size_bytes, note, created_by, round_id)
          VALUES (${user.tenantId}::uuid, ${String(item.asset_id)}::uuid, 'photo', ${storageKey}, ${name}, 'image/webp', ${bytes.length},
                  ${`Verification ${round.number}`}, ${user.id}::uuid, ${round.id}::uuid)
          RETURNING id`);
        await db().execute(sql`
          INSERT INTO asset_events(tenant_id, asset_id, kind, happened_on, file_id, note, created_by)
          VALUES (${user.tenantId}::uuid, ${String(item.asset_id)}::uuid, 'photo', ${today()}, ${String(row!.id)}::uuid, ${`Verification ${round.number}`}, ${user.id}::uuid)`);
      }
      refresh(round.id);
      return { ok: true as const, added: files.length };
    });
  } catch (e) {
    return fail(e);
  }
}

const roundOnly = z.object({ roundId: uuid });

/** Every asset not counted yet is marked not found, in one step. */
export async function markRestNotFound(input: z.input<typeof roundOnly>): Promise<Result<{ marked: number }>> {
  try {
    const user = await counter();
    const { roundId } = roundOnly.parse(input);
    return await withTenantContext(user.tenantId, async () => {
      const round = await roundFor(user.tenantId, roundId, true);
      needStatus(round, 'counting', 'counts are entered while it is counted.');
      await assertMayCount(round, user.id);
      const marked = await rows(sql`
        UPDATE asset_verification_items SET result = 'not_found', counted_by = ${user.id}::uuid, counted_at = now()
         WHERE round_id = ${round.id}::uuid AND asset_id IS NOT NULL AND result IS NULL RETURNING id`);
      refresh(round.id);
      return { ok: true as const, marked: marked.length };
    });
  } catch (e) {
    return fail(e);
  }
}

async function itemsOf(roundId: string) {
  const found = await rows(sql`SELECT asset_id, result, decision FROM asset_verification_items WHERE round_id = ${roundId}::uuid`);
  return found.map((i) => ({ assetId: str(i.asset_id), result: (i.result as VerificationResult | null) ?? null, decision: (i.decision as VerificationDecision | null) ?? null }));
}

/** Counting is done: the round goes to review when every asset has a result. */
export async function handOverRound(input: z.input<typeof roundOnly>): Promise<Result<object>> {
  try {
    const user = await counter();
    const { roundId } = roundOnly.parse(input);
    return await withTenantContext(user.tenantId, async () => {
      const round = await roundFor(user.tenantId, roundId, true);
      needStatus(round, 'counting', 'it can be handed over once.');
      await assertMayCount(round, user.id);
      const problem = handOverProblem(await itemsOf(round.id));
      if (problem) throw new Error(problem);
      await db().execute(sql`
        UPDATE asset_verification_rounds SET status = 'review', handed_over_at = now(), handed_over_by = ${user.id}::uuid WHERE id = ${round.id}::uuid`);
      refresh(round.id);
      return { ok: true as const };
    });
  } catch (e) {
    return fail(e);
  }
}

/** More counting is needed: decisions taken so far are cleared, results stay. */
export async function backToCounting(input: z.input<typeof roundOnly>): Promise<Result<object>> {
  try {
    const user = await manager();
    const { roundId } = roundOnly.parse(input);
    return await withTenantContext(user.tenantId, async () => {
      const round = await roundFor(user.tenantId, roundId, true);
      needStatus(round, 'review', 'only a round in review goes back to counting.');
      await db().execute(sql`
        UPDATE asset_verification_items SET decision = NULL, decided_by = NULL, decided_at = NULL WHERE round_id = ${round.id}::uuid AND decision IS NOT NULL`);
      await db().execute(sql`UPDATE asset_verification_rounds SET status = 'counting' WHERE id = ${round.id}::uuid`);
      refresh(round.id);
      return { ok: true as const };
    });
  } catch (e) {
    return fail(e);
  }
}

// ── Review ──

const decideSchema = z.object({
  itemId: uuid,
  decision: z.enum(['confirmed', 'update_location', 'leave', 'under_repair', 'keep_using', 'write_off', 'keep_looking', 'noted']).nullable(),
});

/** The reviewer's decision on one difference (null clears it). Only decisions its result allows. */
export async function decideVerificationItem(input: z.input<typeof decideSchema>): Promise<Result<object>> {
  try {
    const user = await manager();
    const d = decideSchema.parse(input);
    return await withTenantContext(user.tenantId, async () => {
      const [item] = await rows(sql`SELECT round_id, asset_id, result FROM asset_verification_items WHERE id = ${d.itemId}::uuid AND tenant_id = ${user.tenantId}::uuid`);
      if (!item) throw new Error('That asset is not in the round.');
      const round = await roundFor(user.tenantId, String(item.round_id), true);
      needStatus(round, 'review', 'decisions are taken in review.');
      if (d.decision && !decisionsFor((item.result as VerificationResult | null) ?? null, item.asset_id == null).includes(d.decision)) {
        throw new Error('That decision does not fit what was found. Choose again.');
      }
      await db().execute(sql`
        UPDATE asset_verification_items SET decision = ${d.decision}, decided_by = ${d.decision ? user.id : null}::uuid,
               decided_at = ${d.decision ? sql`now()` : sql`NULL`}
         WHERE id = ${d.itemId}::uuid`);
      refresh(round.id);
      return { ok: true as const };
    });
  } catch (e) {
    return fail(e);
  }
}

const closeSchema = z.object({
  roundId: uuid,
  approverName: z.string().trim().min(2, 'Type your name as you sign.').max(120),
  signature: z.string().min(1, 'Sign in the box first.'),
  operationKey: key,
});

/**
 * Approve and close (design 13.3), all in one transaction: found assets are confirmed; each write-off posts the disposal entry
 * (kind write_off, all units, dated today) exactly as Disposals does; each asset found elsewhere is moved (between brands the brand
 * transfer entry posts); conditions are set; counted assets are verified today. If any of it is refused, nothing posts.
 */
export async function closeVerificationRound(input: z.input<typeof closeSchema>): Promise<Result<{ writeOffs: number; moves: number; verified: number }>> {
  try {
    const user = await approver();
    const c = closeSchema.parse(input);
    const png = await signatureFromDataUrl(c.signature);
    const on = today();
    return await withTenantContext(user.tenantId, () =>
      oncePerForm(
        { tenantId: user.tenantId, operationKey: c.operationKey, kind: 'asset_verification_close', request: { roundId: c.roundId, approverName: c.approverName } },
        async () => {
          await lock(user.tenantId);
          const round = await roundFor(user.tenantId, c.roundId, true);
          needStatus(round, 'review', 'it is approved from review.');
          const problem = closeProblem(await itemsOf(round.id));
          if (problem) throw new Error(problem);
          const [who] = await rows(sql`SELECT array_agg(DISTINCT counted_by) FILTER (WHERE counted_by IS NOT NULL) AS ids FROM asset_verification_items WHERE round_id = ${round.id}::uuid`);
          const countedBy = new Set(((who?.ids as string[] | null) ?? []).map(String));
          const isOwner = isPrimaryCompanyOwner(user);
          if (!mayApprove({ userId: user.id, countedBy, isOwner })) {
            throw new Error('You counted in this round, so someone else approves it. The company owner may approve their own count.');
          }
          await db().execute(sql`
            UPDATE asset_verification_items SET decision = 'confirmed', decided_by = ${user.id}::uuid, decided_at = now()
             WHERE round_id = ${round.id}::uuid AND asset_id IS NOT NULL AND result = 'found' AND decision IS NULL`);
          const items = await rows(sql`
            SELECT id, asset_id, tag, result, decision, found_location_id, found_area_id, note, expected_brand_id, expected_location_id, expected_area_id
              FROM asset_verification_items WHERE round_id = ${round.id}::uuid AND asset_id IS NOT NULL ORDER BY tag`);
          let writeOffs = 0;
          let moves = 0;
          let verified = 0;
          for (const i of items) {
            const itemId = String(i.id);
            const assetId = String(i.asset_id);
            const decision = i.decision as VerificationDecision;
            const [a] = await assetRows(user.tenantId, { id: assetId });
            if (!a) throw new Error(`Asset ${String(i.tag)} was not found.`);
            if (decision === 'write_off') {
              if (a.status !== 'active') throw new Error(`Asset ${a.tag} was already disposed on ${a.disposedOn}; choose another decision or cancel the round.`);
              if (a.locationId !== str(i.expected_location_id) || a.areaId !== str(i.expected_area_id) || a.brandId !== str(i.expected_brand_id)) {
                throw new Error(`Asset ${a.tag} was moved after the round started; check it and count it again.`);
              }
              const words = i.result === 'not_found' ? 'not found' : 'damaged';
              const done = await disposeAssetNow(user, {
                assetId, kind: 'write_off', units: a.now.units, date: on, proceeds: 0,
                reason: `Verification ${round.number}: ${words}${i.note ? ` (${String(i.note)})` : ''}`.slice(0, 300),
                operationKey: childKey(c.operationKey, `write-off:${itemId}`),
              });
              await db().execute(sql`UPDATE asset_verification_items SET transaction_id = ${done.transactionId}::uuid WHERE id = ${itemId}::uuid`);
              writeOffs += 1;
              continue;
            }
            if (a.status !== 'active') throw new Error(`Asset ${a.tag} was disposed on ${a.disposedOn}; choose another decision or cancel the round.`);
            if (decision === 'update_location') {
              const to = { locationId: str(i.found_location_id), areaId: str(i.found_area_id) };
              if (a.locationId !== to.locationId || a.areaId !== to.areaId) {
                const done = await moveAssetNow(user, {
                  assetId, date: on, locationId: to.locationId, areaId: to.areaId, note: `Found here in verification ${round.number}`,
                  operationKey: childKey(c.operationKey, `move:${itemId}`),
                });
                if (done.transactionId) {
                  await db().execute(sql`UPDATE asset_verification_items SET transaction_id = ${done.transactionId}::uuid WHERE id = ${itemId}::uuid`);
                }
              }
              moves += 1;
            }
            const condition = decision === 'under_repair' ? 'under_repair' : decision === 'keep_using' ? 'damaged' : null;
            if (condition && condition !== a.condition) {
              await db().execute(sql`UPDATE assets SET condition = ${condition}, updated_at = now() WHERE id = ${assetId}::uuid`);
              await db().execute(sql`
                INSERT INTO asset_events(tenant_id, asset_id, kind, happened_on, note, created_by)
                VALUES (${user.tenantId}::uuid, ${assetId}::uuid, 'condition', ${on},
                        ${`${condition === 'under_repair' ? 'Under repair' : 'Damaged, kept in use'}: verification ${round.number}${i.note ? `. ${String(i.note)}` : ''}`.slice(0, 500)},
                        ${user.id}::uuid)`);
            } else if (decision === 'confirmed' && a.condition !== 'good' && i.result === 'found') {
              // Counted as found in good order: it is good again.
              await db().execute(sql`UPDATE assets SET condition = 'good', updated_at = now() WHERE id = ${assetId}::uuid`);
              await db().execute(sql`
                INSERT INTO asset_events(tenant_id, asset_id, kind, happened_on, note, created_by)
                VALUES (${user.tenantId}::uuid, ${assetId}::uuid, 'condition', ${on}, ${`Good: verification ${round.number}`}, ${user.id}::uuid)`);
            }
            if (verifiedOnClose(decision)) {
              await db().execute(sql`UPDATE assets SET last_verified_on = ${on}, updated_at = now() WHERE id = ${assetId}::uuid`);
              await db().execute(sql`
                INSERT INTO asset_events(tenant_id, asset_id, kind, happened_on, note, created_by)
                VALUES (${user.tenantId}::uuid, ${assetId}::uuid, 'verified', ${on}, ${`Verification ${round.number}`}, ${user.id}::uuid)`);
              verified += 1;
            }
          }
          const signatureKey = await storeAssetBytes({ tenantId: user.tenantId, folder: 'signatures', ext: 'png', bytes: png, contentType: 'image/png' });
          await db().execute(sql`
            UPDATE asset_verification_rounds
               SET status = 'closed', closed_on = ${on}, closed_at = now(), closed_by = ${user.id}::uuid, approver_name = ${c.approverName},
                   signature_key = ${signatureKey}, owner_override = ${isOwner && countedBy.has(user.id)}
             WHERE id = ${round.id}::uuid`);
          refresh(round.id);
          revalidatePath('/assets/disposals');
          revalidatePath('/journal');
          return { ok: true as const, writeOffs, moves, verified };
        },
      ),
    );
  } catch (e) {
    return fail(e);
  }
}

const cancelSchema = z.object({ roundId: uuid, reason: z.string().trim().min(3, 'Give a reason for cancelling.').max(300) });

/** Cancel a round that is counted or in review. Nothing was posted; the round and its counts are kept. */
export async function cancelVerificationRound(input: z.input<typeof cancelSchema>): Promise<Result<object>> {
  try {
    const user = await manager();
    const c = cancelSchema.parse(input);
    return await withTenantContext(user.tenantId, async () => {
      const round = await roundFor(user.tenantId, c.roundId, true);
      if (round.status !== 'counting' && round.status !== 'review') throw new Error(`Round ${round.number} is finished; it is kept as it was.`);
      await db().execute(sql`
        UPDATE asset_verification_rounds SET status = 'cancelled', cancelled_at = now(), cancelled_by = ${user.id}::uuid, cancel_reason = ${c.reason}
         WHERE id = ${round.id}::uuid`);
      refresh(round.id);
      return { ok: true as const };
    });
  } catch (e) {
    return fail(e);
  }
}

// ── Reads ──

export type VerificationRoundListRow = {
  id: string;
  number: string;
  name: string;
  status: RoundStatus;
  startedOn: string;
  deadline: string | null;
  closedOn: string | null;
  scope: string;
  total: number;
  counted: number;
  differences: number;
  overdue: boolean;
};

export type VerificationDueAsset = {
  id: string;
  tag: string;
  name: string;
  category: string;
  place: string | null;
  lastVerifiedOn: string | null;
  nextDue: string | null;
  due: boolean;
  inRound: string | null;
};

export type VerificationAccess = { canStart: boolean; canCount: boolean; canApprove: boolean };

async function accessFlags(): Promise<VerificationAccess> {
  const access = await getMyAccess();
  return {
    canStart: Boolean(access?.allows('assets.register.write', 'write')),
    canCount: Boolean(access?.allows('assets.verification.count', 'write')),
    canApprove: Boolean(access?.allows('assets.verification.approve', 'write')),
  };
}

async function scopeWords(tenantId: string, r: Record<string, unknown>): Promise<string> {
  const ids = (k: string) => ((r[k] as string[] | null) ?? []).map(String);
  const [names] = await rows(sql`
    SELECT (SELECT name FROM brands WHERE id = ${str(r.brand_id)}::uuid) AS brand,
           (SELECT string_agg(name, ', ' ORDER BY name) FROM locations WHERE id = ANY(${uuidArray(ids('location_ids'))})) AS locations,
           (SELECT string_agg(name, ', ' ORDER BY name) FROM asset_categories WHERE id = ANY(${uuidArray(ids('category_ids'))})) AS categories`);
  const parts = [names?.brand, names?.locations, names?.categories].filter(Boolean).map(String);
  void tenantId;
  return parts.length ? parts.join(' · ') : 'Whole company';
}

/** Rounds (newest first) and every asset in use with its next verification date, for the Verification screen. */
export async function getVerificationOverview(): Promise<{
  rounds: VerificationRoundListRow[];
  assets: VerificationDueAsset[];
  everyMonths: number;
  access: VerificationAccess;
}> {
  const user = await reader();
  return withTenantContext(user.tenantId, async () => {
    const on = today();
    const settings = await assetSettings(user.tenantId);
    const found = await rows(sql`
      SELECT r.*, (SELECT count(*) FROM asset_verification_items i WHERE i.round_id = r.id AND i.asset_id IS NOT NULL)::int AS total,
             (SELECT count(*) FROM asset_verification_items i WHERE i.round_id = r.id AND i.asset_id IS NOT NULL AND i.result IS NOT NULL)::int AS counted,
             (SELECT count(*) FROM asset_verification_items i WHERE i.round_id = r.id AND (i.asset_id IS NULL OR i.result IN ('elsewhere', 'damaged', 'not_found')))::int AS differences
        FROM asset_verification_rounds r WHERE r.tenant_id = ${user.tenantId}::uuid ORDER BY r.created_at DESC`);
    const roundsOut: VerificationRoundListRow[] = [];
    for (const r of found) {
      const status = r.status as RoundStatus;
      roundsOut.push({
        id: String(r.id),
        number: String(r.number),
        name: String(r.name),
        status,
        startedOn: String(r.started_on),
        deadline: str(r.deadline),
        closedOn: str(r.closed_on),
        scope: await scopeWords(user.tenantId, r),
        total: Number(r.total),
        counted: Number(r.counted),
        differences: Number(r.differences),
        overdue: (status === 'counting' || status === 'review') && Boolean(r.deadline) && String(r.deadline) < on,
      });
    }
    const open = await rows(sql`
      SELECT i.asset_id, r.number FROM asset_verification_items i JOIN asset_verification_rounds r ON r.id = i.round_id
       WHERE r.tenant_id = ${user.tenantId}::uuid AND r.status IN ('counting', 'review') AND i.asset_id IS NOT NULL`);
    const inRound = new Map(open.map((o) => [String(o.asset_id), String(o.number)]));
    const assets = (await assetRows(user.tenantId))
      .filter((a) => a.status === 'active')
      .map((a) => {
        const nextDue = nextVerificationDue(a.lastVerifiedOn, a.acquiredOn, settings.verifyEveryMonths);
        return {
          id: a.id,
          tag: a.tag,
          name: a.name,
          category: a.category,
          place: [a.location, a.area].filter(Boolean).join(' · ') || null,
          lastVerifiedOn: a.lastVerifiedOn,
          nextDue,
          due: nextDue !== null && nextDue <= on,
          inRound: inRound.get(a.id) ?? null,
        };
      });
    return { rounds: roundsOut, assets, everyMonths: settings.verifyEveryMonths, access: await accessFlags() };
  });
}

export type VerificationItemView = {
  id: string;
  assetId: string | null;
  tag: string;
  name: string;
  expected: string | null;
  custodian: string | null;
  result: VerificationResult | null;
  foundLocationId: string | null;
  foundAreaId: string | null;
  found: string | null;
  note: string | null;
  countedBy: string | null;
  countedAt: string | null;
  decision: VerificationDecision | null;
  decidedBy: string | null;
  transactionId: string | null;
  photos: { id: string; url: string }[];
};

export type VerificationRoundView = {
  id: string;
  number: string;
  name: string;
  status: RoundStatus;
  scope: string;
  deadline: string | null;
  note: string | null;
  started: { on: string; by: string | null };
  handedOver: { at: string; by: string | null } | null;
  closed: { on: string; by: string | null; approverName: string; signatureUrl: string | null; ownerOverride: boolean } | null;
  cancelled: { at: string; by: string | null; reason: string | null } | null;
  counters: string[];
  items: VerificationItemView[];
  summary: RoundSummary;
  places: { locations: { id: string; name: string; brand: string | null }[]; areas: { id: string; locationId: string; name: string }[] };
  access: VerificationAccess & { mayCount: boolean; mayApprove: boolean };
};

/** One round with its frozen list, counts, decisions and photos. */
export async function getVerificationRound(roundId: string): Promise<VerificationRoundView | null> {
  const user = await reader();
  const id = uuid.safeParse(roundId);
  if (!id.success) return null;
  return withTenantContext(user.tenantId, async () => {
    const [r] = await rows(sql`
      SELECT r.*, su.name AS started_name, hu.name AS handed_name, cu.name AS closed_name, xu.name AS cancelled_name,
             (SELECT array_agg(u.name ORDER BY u.name) FROM users u WHERE u.id = ANY(r.counter_ids)) AS counter_names
        FROM asset_verification_rounds r
        LEFT JOIN users su ON su.id = r.started_by LEFT JOIN users hu ON hu.id = r.handed_over_by
        LEFT JOIN users cu ON cu.id = r.closed_by LEFT JOIN users xu ON xu.id = r.cancelled_by
       WHERE r.id = ${id.data}::uuid AND r.tenant_id = ${user.tenantId}::uuid`);
    if (!r) return null;
    const found = await rows(sql`
      SELECT i.*, COALESCE(el.name, '') AS expected_location, ea.name AS expected_area, eb.name AS expected_brand,
             COALESCE(ep.name, ed.name) AS custodian, fl.name AS found_location, fa.name AS found_area,
             cb.name AS counted_name, db.name AS decided_name
        FROM asset_verification_items i
        LEFT JOIN locations el ON el.id = i.expected_location_id LEFT JOIN asset_areas ea ON ea.id = i.expected_area_id
        LEFT JOIN brands eb ON eb.id = i.expected_brand_id
        LEFT JOIN parties ep ON ep.id = i.expected_party_id LEFT JOIN asset_departments ed ON ed.id = i.expected_department_id
        LEFT JOIN locations fl ON fl.id = i.found_location_id LEFT JOIN asset_areas fa ON fa.id = i.found_area_id
        LEFT JOIN users cb ON cb.id = i.counted_by LEFT JOIN users db ON db.id = i.decided_by
       WHERE i.round_id = ${id.data}::uuid
       ORDER BY i.asset_id IS NULL, i.tag, i.created_at`);
    const photos = await rows(sql`SELECT id, asset_id FROM asset_files WHERE round_id = ${id.data}::uuid AND removed_at IS NULL ORDER BY created_at`);
    const photoUrl = (fileId: string) => `/api/assets/files/${fileId}`;
    const items: VerificationItemView[] = found.map((i) => ({
      id: String(i.id),
      assetId: str(i.asset_id),
      tag: String(i.tag ?? i.scanned_text ?? ''),
      name: i.asset_id ? String(i.name) : 'Not in this round',
      expected: i.asset_id ? [i.expected_location, i.expected_area].filter(Boolean).join(' · ') + (i.expected_brand ? ` (${String(i.expected_brand)})` : '') || 'No place' : null,
      custodian: str(i.custodian),
      result: (i.result as VerificationResult | null) ?? null,
      foundLocationId: str(i.found_location_id),
      foundAreaId: str(i.found_area_id),
      found: i.found_location ? [i.found_location, i.found_area].filter(Boolean).join(' · ') : null,
      note: str(i.note),
      countedBy: str(i.counted_name),
      countedAt: i.counted_at ? new Date(i.counted_at as string).toISOString() : null,
      decision: (i.decision as VerificationDecision | null) ?? null,
      decidedBy: str(i.decided_name),
      transactionId: str(i.transaction_id),
      photos: photos.filter((p) => i.asset_id && String(p.asset_id) === String(i.asset_id)).map((p) => ({ id: String(p.id), url: photoUrl(String(p.id)) })),
    }));
    const status = r.status as RoundStatus;
    const counterIds = ((r.counter_ids as string[] | null) ?? []).map(String);
    const flags = await accessFlags();
    const countedBy = new Set(found.map((i) => str(i.counted_by)).filter((x): x is string => Boolean(x)));
    const places = await placesOf(user.tenantId);
    const iso = (v: unknown) => new Date(v as string).toISOString();
    return {
      id: String(r.id),
      number: String(r.number),
      name: String(r.name),
      status,
      scope: await scopeWords(user.tenantId, r),
      deadline: str(r.deadline),
      note: str(r.note),
      started: { on: String(r.started_on), by: str(r.started_name) },
      handedOver: r.handed_over_at ? { at: iso(r.handed_over_at), by: str(r.handed_name) } : null,
      closed: r.closed_at
        ? {
            on: String(r.closed_on), by: str(r.closed_name), approverName: String(r.approver_name),
            signatureUrl: `/api/assets/files/avr-${String(r.id)}`, ownerOverride: Boolean(r.owner_override),
          }
        : null,
      cancelled: r.cancelled_at ? { at: iso(r.cancelled_at), by: str(r.cancelled_name), reason: str(r.cancel_reason) } : null,
      counters: ((r.counter_names as string[] | null) ?? []).map(String),
      items,
      summary: roundSummary(items),
      places: {
        locations: places.locations.map((l) => ({ id: l.id, name: l.name, brand: l.brand })),
        areas: places.areas.map((a) => ({ id: a.id, locationId: a.locationId, name: a.name })),
      },
      access: {
        ...flags,
        mayCount: (flags.canCount || flags.canStart) && (counterIds.length === 0 || counterIds.includes(user.id) || flags.canStart),
        mayApprove: flags.canApprove && mayApprove({ userId: user.id, countedBy, isOwner: isPrimaryCompanyOwner(user) }),
      },
    };
  });
}

/** Open rounds an asset is in, for the scan page: count it there in one tap. */
export async function openRoundsForAsset(assetId: string): Promise<{ roundId: string; number: string; name: string; itemId: string; result: VerificationResult | null }[]> {
  const user = await reader();
  const id = uuid.safeParse(assetId);
  if (!id.success) return [];
  return withTenantContext(user.tenantId, async () => {
    const found = await rows(sql`
      SELECT r.id, r.number, r.name, i.id AS item_id, i.result FROM asset_verification_items i JOIN asset_verification_rounds r ON r.id = i.round_id
       WHERE i.asset_id = ${id.data}::uuid AND r.tenant_id = ${user.tenantId}::uuid AND r.status = 'counting' ORDER BY r.created_at`);
    return found.map((f) => ({ roundId: String(f.id), number: String(f.number), name: String(f.name), itemId: String(f.item_id), result: (f.result as VerificationResult | null) ?? null }));
  });
}

/** The rounds an asset was in, newest first, for its page. */
export async function roundsForAsset(assetId: string): Promise<{ roundId: string; number: string; status: RoundStatus; result: VerificationResult | null; decision: VerificationDecision | null; closedOn: string | null }[]> {
  const user = await reader();
  const id = uuid.safeParse(assetId);
  if (!id.success) return [];
  return withTenantContext(user.tenantId, async () => {
    const found = await rows(sql`
      SELECT r.id, r.number, r.status, r.closed_on, i.result, i.decision FROM asset_verification_items i JOIN asset_verification_rounds r ON r.id = i.round_id
       WHERE i.asset_id = ${id.data}::uuid AND r.tenant_id = ${user.tenantId}::uuid ORDER BY r.created_at DESC`);
    return found.map((f) => ({
      roundId: String(f.id), number: String(f.number), status: f.status as RoundStatus,
      result: (f.result as VerificationResult | null) ?? null, decision: (f.decision as VerificationDecision | null) ?? null, closedOn: str(f.closed_on),
    }));
  });
}

/** What a new round can cover and who can count, for Start a round. */
export async function getVerificationStartData(): Promise<{
  brands: { id: string; name: string }[];
  locations: { id: string; name: string; brand: string | null }[];
  categories: { id: string; name: string }[];
  people: { id: string; name: string }[];
}> {
  const user = await reader();
  return withTenantContext(user.tenantId, async () => {
    const places = await placesOf(user.tenantId);
    const categories = await rows(sql`SELECT id, name FROM asset_categories WHERE tenant_id = ${user.tenantId}::uuid AND archived_at IS NULL ORDER BY name`);
    const people = await rows(sql`
      SELECT DISTINCT u.id, COALESCE(NULLIF(u.name, ''), u.email) AS name FROM tenant_memberships m JOIN users u ON u.id = m.user_id
       WHERE m.tenant_id = ${user.tenantId}::uuid AND m.voided_at IS NULL AND COALESCE(m.status, 'active') = 'active' ORDER BY 2`);
    return {
      brands: places.brands,
      locations: places.locations.map((l) => ({ id: l.id, name: l.name, brand: l.brand })),
      categories: categories.map((c) => ({ id: String(c.id), name: String(c.name) })),
      people: people.map((p) => ({ id: String(p.id), name: String(p.name) })),
    };
  });
}

/** Dashboard reminders (design 13.4): assets in use due or overdue for verification, and open rounds past their deadline. */
export async function verificationReminders(): Promise<{ due: number; lateRounds: number }> {
  const user = await reader();
  return withTenantContext(user.tenantId, async () => {
    const on = today();
    const [r] = await rows(sql`
      SELECT
        (SELECT count(*) FROM assets a JOIN asset_settings s ON s.tenant_id = a.tenant_id
          WHERE a.tenant_id = ${user.tenantId}::uuid AND a.status = 'active' AND s.verify_every_months > 0
            AND (COALESCE(a.last_verified_on, a.acquired_on)::date + make_interval(months => s.verify_every_months)) <= ${on}::date)::int AS due,
        (SELECT count(*) FROM asset_verification_rounds
          WHERE tenant_id = ${user.tenantId}::uuid AND status IN ('counting', 'review') AND deadline IS NOT NULL AND deadline < ${on})::int AS late`);
    return { due: Number(r?.due ?? 0), lateRounds: Number(r?.late ?? 0) };
  });
}
