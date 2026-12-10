import 'server-only';
import { mkdir, readFile, writeFile } from 'fs/promises';
import path from 'path';
import { randomUUID } from 'crypto';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { makeS3Client, s3Configured } from '@/lib/product-image';
import { isOwnedTenantStorageKey } from '@/lib/storage-key';

/**
 * Asset photos, documents and signatures (docs/ASSETS_MODULE_DESIGN.md section 9, asset_files). Stored privately in R2 / S3 under
 * tenants/<company>/assets/<folder>/, like product images; without S3 (local development) under .data/asset-files, never public.
 * They are served only to signed-in users of the company, by app/api/assets/files/[id].
 */

const LOCAL_ROOT = () => path.join(process.cwd(), '.data', 'asset-files');
const MAX_SIGNATURE_BYTES = 400 * 1024;
export const MAX_ASSET_FILE_BYTES = 12 * 1024 * 1024;
export const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif']);
export const DOCUMENT_TYPES = new Set(['application/pdf', ...PHOTO_TYPES]);

/** Store bytes and return the storage key. */
export async function storeAssetBytes(q: { tenantId: string; folder: string; ext: string; bytes: Buffer; contentType: string }): Promise<string> {
  const name = `${randomUUID()}.${q.ext}`;
  const key = `tenants/${q.tenantId}/assets/${q.folder}/${name}`;
  if (s3Configured()) {
    await makeS3Client().send(
      new PutObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: key, Body: q.bytes, ContentType: q.contentType, ContentLength: q.bytes.length }),
    );
    return key;
  }
  const abs = path.join(LOCAL_ROOT(), ...key.split('/'));
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, q.bytes);
  return key;
}

/** Read a stored file of this company; null when the key is not the company's or the file is gone. */
export async function readAssetBytes(tenantId: string, key: string): Promise<Buffer | null> {
  if (!isOwnedTenantStorageKey(tenantId, key) || !key.startsWith(`tenants/${tenantId}/assets/`)) return null;
  if (s3Configured()) {
    try {
      const res = await makeS3Client().send(new GetObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: key }));
      const bytes = await res.Body?.transformToByteArray();
      return bytes ? Buffer.from(bytes) : null;
    } catch {
      return null;
    }
  }
  return readFile(path.join(LOCAL_ROOT(), ...key.split('/'))).catch(() => null);
}

/** A signature drawn on the phone: a PNG data URL, checked and re-encoded (white background, at most 1000 px wide). */
export async function signatureFromDataUrl(dataUrl: string): Promise<Buffer> {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) throw new Error('Sign in the box first.');
  const raw = Buffer.from(m[1]!, 'base64');
  if (raw.length < 100 || raw.length > MAX_SIGNATURE_BYTES) throw new Error('Sign in the box first.');
  return sharp(raw).flatten({ background: '#ffffff' }).resize(1000, 400, { fit: 'inside', withoutEnlargement: true }).png({ compressionLevel: 9 }).toBuffer();
}

/** A photo: turned upright and fitted inside 1600 px as WebP, like rental return photos. */
export async function photoBytes(file: File): Promise<Buffer> {
  return sharp(Buffer.from(await file.arrayBuffer()))
    .rotate()
    .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 78, effort: 4 })
    .toBuffer();
}
