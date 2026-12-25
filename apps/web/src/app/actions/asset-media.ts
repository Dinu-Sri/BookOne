'use server';

/**
 * Fixed assets, phase B part 2 (docs/ASSETS_MODULE_DESIGN.md sections 4, 8 and 9): photos and files of an asset, its QR code
 * (a random code behind /a/<code>, sign-in required), a new label when the old one is damaged (the old code is retired but
 * still opens the asset), finding an asset from a scan, and the data printed on labels. Nothing here posts to the books.
 */
import { sriLankaToday } from '@/lib/sri-lanka-day';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireTenantContext } from '@bookone/auth';
import { db, sql, withTenantContext } from '@bookone/db';
import { assertPermission } from '@/lib/access';
import { DOCUMENT_TYPES, MAX_ASSET_FILE_BYTES, PHOTO_TYPES, photoBytes, storeAssetBytes } from '@/lib/asset-files';
import { qrCodeFromScan } from '@/lib/asset-tracking';
import { rows } from '@/lib/assets-db';
import { userMessageForError } from '@/lib/coreguard-errors';
import { assertModuleWrite } from '@/lib/module-access';
import { oncePerForm } from '@/lib/operation';

type Result<T> = ({ ok: true } & T) | { ok: false; error: string };
const fail = (error: unknown): { ok: false; error: string } => ({
  ok: false,
  error: error instanceof z.ZodError ? (error.issues[0]?.message ?? 'Check the form.') : userMessageForError(error, 'Could not save.'),
});
const key = z.string().min(16).max(80);
const uuid = z.string().uuid();
const today = sriLankaToday;
const MAX_FILES = 10;

async function writer() {
  await assertPermission('assets.register.write', 'write');
  await assertModuleWrite('assets');
  return requireTenantContext();
}

async function reader() {
  await assertPermission('assets.register.read', 'read');
  return requireTenantContext();
}

// ── Codes and scans ──

export type CodeHit = { assetId: string; tag: string; name: string; retired: boolean };

/** The asset behind a label code of this company, live or retired; null when the code is unknown. */
export async function resolveAssetCode(code: string): Promise<CodeHit | null> {
  const user = await reader();
  const c = String(code ?? '').trim().toLowerCase();
  if (!/^[0-9a-z]{12,24}$/.test(c)) return null;
  return withTenantContext(user.tenantId, async () => {
    const [hit] = await rows(sql`
      SELECT a.id, a.tag, a.name, c.retired_at FROM asset_codes c JOIN assets a ON a.id = c.asset_id
       WHERE c.code = ${c} AND c.tenant_id = ${user.tenantId}::uuid`);
    return hit ? { assetId: String(hit.id), tag: String(hit.tag), name: String(hit.name), retired: hit.retired_at != null } : null;
  });
}

/** What a phone scan or a typed text points at: a QR link or code, else an asset tag. */
export async function findAssetByScan(text: string): Promise<CodeHit | null> {
  const code = qrCodeFromScan(String(text ?? ''));
  if (code) {
    const hit = await resolveAssetCode(code);
    if (hit) return hit;
  }
  const user = await reader();
  const tag = String(text ?? '').trim().toUpperCase();
  if (!tag || tag.length > 40) return null;
  return withTenantContext(user.tenantId, async () => {
    const [hit] = await rows(sql`SELECT id, tag, name FROM assets WHERE tenant_id = ${user.tenantId}::uuid AND upper(tag) = ${tag} LIMIT 1`);
    return hit ? { assetId: String(hit.id), tag: String(hit.tag), name: String(hit.name), retired: false } : null;
  });
}

const retagSchema = z.object({ assetId: uuid, reason: z.string().trim().max(300).optional(), operationKey: key });

/** A new label: the live code is retired (it still opens the asset) and a new one is made. The tag number stays. */
export async function retagAsset(input: z.input<typeof retagSchema>): Promise<Result<{ code: string }>> {
  try {
    const user = await writer();
    const r = retagSchema.parse(input);
    return await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey: r.operationKey, kind: 'asset_retag', request: { ...r, operationKey: undefined } }, async () => {
        const [a] = await rows(sql`SELECT id, tag FROM assets WHERE id = ${r.assetId}::uuid AND tenant_id = ${user.tenantId}::uuid FOR UPDATE`);
        if (!a) throw new Error('That asset was not found.');
        await db().execute(sql`UPDATE asset_codes SET retired_at = now() WHERE asset_id = ${r.assetId}::uuid AND retired_at IS NULL`);
        const [made] = await rows(sql`INSERT INTO asset_codes(tenant_id, asset_id) VALUES (${user.tenantId}::uuid, ${r.assetId}::uuid) RETURNING code`);
        await db().execute(sql`
          INSERT INTO asset_events(tenant_id, asset_id, kind, happened_on, note, created_by)
          VALUES (${user.tenantId}::uuid, ${r.assetId}::uuid, 'retagged', ${today()}, ${r.reason || null}, ${user.id}::uuid)`);
        revalidatePath(`/assets/${r.assetId}`);
        return { ok: true as const, code: String(made!.code) };
      }),
    );
  } catch (e) {
    return fail(e);
  }
}

// ── Photos and files ──

export type AssetFile = { id: string; kind: 'photo' | 'document'; fileName: string; contentType: string; sizeBytes: number; note: string | null; createdAt: string; url: string };

const extFor = (type: string, name: string) =>
  type === 'application/pdf' ? 'pdf' : type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : type === 'image/gif' ? 'gif' : /\.heic$/i.test(name) ? 'heic' : 'jpg';

/** Photos (made upright, at most 1600 px, WebP) or documents (PDF or images, kept as sent) added to an asset and its history. */
export async function addAssetFiles(form: FormData): Promise<Result<{ added: number }>> {
  try {
    const user = await writer();
    const assetId = uuid.parse(form.get('assetId'));
    const kind = z.enum(['photo', 'document']).parse(form.get('kind'));
    const note = z.string().trim().max(300).parse(String(form.get('note') ?? '')) || null;
    const operationKey = key.parse(form.get('operationKey'));
    const files = form.getAll('files').filter((f): f is File => typeof f === 'object' && f !== null && 'arrayBuffer' in f && (f as File).size > 0);
    if (files.length === 0) throw new Error('Choose a file first.');
    if (files.length > MAX_FILES) throw new Error(`Add at most ${MAX_FILES} files at a time.`);
    const allowed = kind === 'photo' ? PHOTO_TYPES : DOCUMENT_TYPES;
    for (const f of files) {
      if (!allowed.has(f.type)) throw new Error(kind === 'photo' ? `${f.name} is not a photo.` : `${f.name} is not a PDF or an image.`);
      if (f.size > MAX_ASSET_FILE_BYTES) throw new Error(`${f.name} is larger than ${Math.round(MAX_ASSET_FILE_BYTES / 1024 / 1024) || 1} MB.`);
    }
    const request = { assetId, kind, note, files: files.map((f) => [f.name, f.size]) };
    return await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey, kind: 'asset_files', request }, async () => {
        const [a] = await rows(sql`SELECT id FROM assets WHERE id = ${assetId}::uuid AND tenant_id = ${user.tenantId}::uuid`);
        if (!a) throw new Error('That asset was not found.');
        for (const f of files) {
          const bytes = kind === 'photo' ? await photoBytes(f) : Buffer.from(await f.arrayBuffer());
          const contentType = kind === 'photo' ? 'image/webp' : f.type;
          const storageKey = await storeAssetBytes({
            tenantId: user.tenantId, folder: kind === 'photo' ? 'photos' : 'files', ext: kind === 'photo' ? 'webp' : extFor(f.type, f.name), bytes, contentType,
          });
          const name = f.name.replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 200) || 'file';
          const [row] = await rows(sql`
            INSERT INTO asset_files(tenant_id, asset_id, kind, storage_key, file_name, content_type, size_bytes, note, created_by)
            VALUES (${user.tenantId}::uuid, ${assetId}::uuid, ${kind}, ${storageKey}, ${name}, ${contentType}, ${bytes.length}, ${note}, ${user.id}::uuid)
            RETURNING id`);
          await db().execute(sql`
            INSERT INTO asset_events(tenant_id, asset_id, kind, happened_on, file_id, note, created_by)
            VALUES (${user.tenantId}::uuid, ${assetId}::uuid, ${kind === 'photo' ? 'photo' : 'file'}, ${today()}, ${String(row!.id)}::uuid, ${name}, ${user.id}::uuid)`);
        }
        revalidatePath(`/assets/${assetId}`);
        return { ok: true as const, added: files.length };
      }),
    );
  } catch (e) {
    return fail(e);
  }
}

/** The asset's photos and files still shown, oldest first. */
export async function listAssetFiles(assetId: string): Promise<AssetFile[]> {
  const user = await reader();
  const id = uuid.parse(assetId);
  return withTenantContext(user.tenantId, async () => {
    const found = await rows(sql`
      SELECT id, kind, file_name, content_type, size_bytes, note, created_at FROM asset_files
       WHERE asset_id = ${id}::uuid AND tenant_id = ${user.tenantId}::uuid AND removed_at IS NULL ORDER BY created_at, id`);
    return found.map((f) => ({
      id: String(f.id),
      kind: f.kind as AssetFile['kind'],
      fileName: String(f.file_name),
      contentType: String(f.content_type),
      sizeBytes: Number(f.size_bytes),
      note: f.note == null ? null : String(f.note),
      createdAt: new Date(String(f.created_at)).toISOString(),
      url: `/api/assets/files/${String(f.id)}`,
    }));
  });
}

/** Take a photo or file off the asset. The record stays (removed, by whom and when); the history keeps that it was added. */
export async function removeAssetFile(input: { fileId: string }): Promise<Result<object>> {
  try {
    const user = await writer();
    const id = uuid.parse(input?.fileId);
    return await withTenantContext(user.tenantId, async () => {
      const [f] = await rows(sql`
        UPDATE asset_files SET removed_at = now(), removed_by = ${user.id}::uuid
         WHERE id = ${id}::uuid AND tenant_id = ${user.tenantId}::uuid AND removed_at IS NULL RETURNING asset_id, file_name`);
      if (!f) throw new Error('That file was already removed.');
      await db().execute(sql`
        INSERT INTO asset_events(tenant_id, asset_id, kind, happened_on, note, created_by)
        VALUES (${user.tenantId}::uuid, ${String(f.asset_id)}::uuid, 'note', ${today()}, ${`Removed ${String(f.file_name)}`}, ${user.id}::uuid)`);
      revalidatePath(`/assets/${String(f.asset_id)}`);
      return { ok: true as const };
    });
  } catch (e) {
    return fail(e);
  }
}

/**
 * Where a file (or a custodian's signature, `sig-<acceptance id>`, or a verification approver's signature, `avr-<round id>`) is
 * stored, for the signed-in download route; null if gone.
 */
export async function assetFileForDownload(fileId: string): Promise<{ tenantId: string; storageKey: string; contentType: string; fileName: string } | null> {
  const user = await reader();
  const sig = /^sig-(.+)$/.exec(String(fileId ?? ''));
  const avr = /^avr-(.+)$/.exec(String(fileId ?? ''));
  const id = uuid.safeParse(sig ? sig[1] : avr ? avr[1] : fileId);
  if (!id.success) return null;
  return withTenantContext(user.tenantId, async () => {
    if (avr) {
      const [s] = await rows(sql`
        SELECT signature_key FROM asset_verification_rounds WHERE id = ${id.data}::uuid AND tenant_id = ${user.tenantId}::uuid AND signature_key IS NOT NULL`);
      return s ? { tenantId: user.tenantId, storageKey: String(s.signature_key), contentType: 'image/png', fileName: 'approver-signature.png' } : null;
    }
    if (sig) {
      const [s] = await rows(sql`
        SELECT signature_key FROM asset_acceptances WHERE id = ${id.data}::uuid AND tenant_id = ${user.tenantId}::uuid AND signature_key IS NOT NULL`);
      return s ? { tenantId: user.tenantId, storageKey: String(s.signature_key), contentType: 'image/png', fileName: 'signature.png' } : null;
    }
    const [f] = await rows(sql`
      SELECT storage_key, content_type, file_name FROM asset_files
       WHERE id = ${id.data}::uuid AND tenant_id = ${user.tenantId}::uuid AND removed_at IS NULL`);
    return f ? { tenantId: user.tenantId, storageKey: String(f.storage_key), contentType: String(f.content_type), fileName: String(f.file_name) } : null;
  });
}

// ── Labels ──

export type LabelAsset = { id: string; tag: string; name: string; serialNumber: string | null; location: string | null; code: string; path: string };

/** What each label shows, in the order asked (at most 500 at a time); unknown ids are left out. */
export async function getLabelAssets(ids: string[]): Promise<LabelAsset[]> {
  const user = await reader();
  const wanted = z.array(uuid).max(500).parse([...new Set(ids ?? [])]);
  if (wanted.length === 0) return [];
  return withTenantContext(user.tenantId, async () => {
    const found = await rows(sql`
      SELECT a.id, a.tag, a.name, a.serial_number, l.name AS location, c.code
        FROM assets a JOIN asset_codes c ON c.asset_id = a.id AND c.retired_at IS NULL
        LEFT JOIN locations l ON l.id = a.location_id
       WHERE a.tenant_id = ${user.tenantId}::uuid AND a.id = ANY(${`{${wanted.join(',')}}`}::uuid[])`);
    const byId = new Map(found.map((r) => [String(r.id), r]));
    return wanted.flatMap((id) => {
      const r = byId.get(id);
      if (!r) return [];
      const code = String(r.code);
      return [{ id, tag: String(r.tag), name: String(r.name), serialNumber: r.serial_number == null ? null : String(r.serial_number), location: r.location == null ? null : String(r.location), code, path: `/a/${code}` }];
    });
  });
}
