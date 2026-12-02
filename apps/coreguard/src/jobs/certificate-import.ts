/** Records the certificate that CI put into this image. Without one the build stays "Uncertified" on the Health check screen. */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../db';
import { readCertificate } from '../lab/certificate';

const FILE = path.resolve(__dirname, '../../../../coreguard-certificate.json');

export async function certificateImport(ctx: Ctx, _job?: unknown, file = FILE): Promise<void> {
  if (!existsSync(file)) {
    ctx.log('This build has no certificate.');
    return;
  }
  const c = readCertificate(readFileSync(file, 'utf8'), ctx.identity.productSha);
  await ctx.writer`
    INSERT INTO coreguard.certificates (product_sha, product_version, coreguard_version, ruleset_hash, ci_run_url, created_at, body)
    VALUES (${c.productSha}, ${c.productVersion}, ${c.coreguardVersion}, ${c.rulesetHash}, ${c.ciRunUrl}, ${c.createdAt}, ${JSON.stringify(c.body)}::text::jsonb)
    ON CONFLICT (product_sha) DO UPDATE SET product_version = EXCLUDED.product_version, coreguard_version = EXCLUDED.coreguard_version,
      ruleset_hash = EXCLUDED.ruleset_hash, ci_run_url = EXCLUDED.ci_run_url, created_at = EXCLUDED.created_at, body = EXCLUDED.body, imported_at = now()`;
}
