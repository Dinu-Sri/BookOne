import 'server-only';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { makeS3Client, s3Configured } from '@/lib/product-image';

/**
 * Private files (partner documents and logos, support ticket files, files of marketplace orders): the S3 bucket when one is set up, else a folder of the web
 * process. Never public: each is served by a route that checks who is asking. Keys are built by the server only.
 */
const ROOT = () => path.join(process.cwd(), '.data', 'partner-files');
const KEY = /^(partners\/[0-9a-f-]{36}\/(?:documents|logo)|(?:support|services)\/[0-9a-f-]{36})\/[0-9a-f-]{36}\.[a-z]{3,4}$/;

export const PRIVATE_FILE_EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
export const MAX_PRIVATE_FILE_BYTES = 12 * 1024 * 1024;

export async function storePrivateFile(key: string, bytes: Buffer, contentType: string): Promise<void> {
  if (!KEY.test(key)) throw new Error('That file name is not allowed.');
  if (s3Configured()) {
    try {
      await makeS3Client().send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: key, Body: bytes, ContentType: contentType, ContentLength: bytes.length }));
    } catch (error) {
      console.error('[private-files] not stored', error);
      throw new Error('The file could not be saved, so nothing was changed. Try again in a few minutes.');
    }
    return;
  }
  const abs = path.join(ROOT(), ...key.split('/'));
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, bytes);
}

export async function readPrivateFile(key: string): Promise<Buffer | null> {
  if (!KEY.test(key)) return null;
  if (s3Configured()) {
    try {
      const res = await makeS3Client().send(new GetObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: key }));
      const bytes = await res.Body?.transformToByteArray();
      return bytes ? Buffer.from(bytes) : null;
    } catch {
      return null;
    }
  }
  return readFile(path.join(ROOT(), ...key.split('/'))).catch(() => null);
}
