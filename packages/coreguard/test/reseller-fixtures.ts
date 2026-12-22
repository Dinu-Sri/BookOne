/** Resellers for the tests of migration 109 (guard G26 part 6) and CG-R13. */
import { must } from './clean-company';
import { liveReferrer } from './partner-fixtures';
import type { Harness } from './pg-harness';

/** An active partner that is a live referrer and a live reseller under version 1 of the reseller terms. */
export async function liveReseller(h: Harness) {
  const r = await liveReferrer(h);
  await must(
    h,
    'admin',
    `INSERT INTO partner_terms_acceptances(partner_id,terms_id,text_hash,accepted_by) SELECT '${r.id}', id, text_hash, '${r.owner}' FROM programme_terms WHERE role = 'reseller' AND version = 1;
     INSERT INTO partner_roles(partner_id,role) VALUES ('${r.id}','reseller');
     UPDATE partner_roles SET status = 'active', decided_by = 'operator-1', terms_id = (SELECT id FROM programme_terms WHERE role = 'reseller' AND version = 1) WHERE partner_id = '${r.id}' AND role = 'reseller';`,
  );
  return r;
}
