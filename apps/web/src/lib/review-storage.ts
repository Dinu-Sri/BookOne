import 'server-only';

import { randomUUID } from 'node:crypto';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

/** Standards PDFs for the expert review library. Kept under platform/review-sources/, never under a company. */
const PREFIX = 'platform/review-sources/';
export const MAX_SOURCE_BYTES = 25 * 1024 * 1024;

function client(): S3Client | null {
  const endpoint = process.env.S3_ENDPOINT;
  const accessKeyId = process.env.S3_ACCESS_KEY;
  const secretAccessKey = process.env.S3_SECRET_KEY;
  if (!endpoint || !accessKeyId || !secretAccessKey || !process.env.S3_BUCKET) return null;
  return new S3Client({
    region: process.env.S3_REGION ?? 'auto',
    endpoint,
    forcePathStyle: (process.env.S3_FORCE_PATH_STYLE ?? 'true') === 'true',
    credentials: { accessKeyId, secretAccessKey },
  });
}

export const storageReady = () => client() !== null;

export async function putSourcePdf(fileName: string, bytes: Buffer): Promise<string> {
  const c = client();
  if (!c) throw new Error('File storage is not set up on this server.');
  const key = `${PREFIX}${randomUUID()}-${fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80)}`;
  await c.send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: key, Body: bytes, ContentType: 'application/pdf', ContentLength: bytes.length }));
  return key;
}

export async function getSourcePdf(key: string): Promise<Buffer | null> {
  const c = client();
  if (!c || !key.startsWith(PREFIX)) return null;
  try {
    const res = await c.send(new GetObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: key }));
    return res.Body ? Buffer.from(await res.Body.transformToByteArray()) : null;
  } catch {
    return null;
  }
}
