import { defineCheck, s } from '../define';

const WORDS: Record<string, string> = {
  other_company: "names a brand, location, area or custodian that is not this company's",
  area_elsewhere: 'is in an area that is not in its location',
  brand_disagrees: "belongs to a brand other than its location's",
};

/**
 * An asset's place and custodian are its company's, its area is in its location, and an asset at a location of a brand belongs
 * to that brand (docs/ASSETS_MODULE_DESIGN.md sections 3 and 10). Guard G18 stops new cases; this finds a location whose brand
 * changed under its assets, or older rows.
 */
export const CG_F08 = defineCheck({
  id: 'CG-F08',
  revision: 1,
  title: "Asset's place, brand or custodian does not fit",
  explain:
    "An asset names a brand, location, area or custodian of another company, is in an area of another location, or belongs to a brand other than its location's (usually the location was moved to another brand after the asset was placed there).",
  remediation: "Open the asset in Fixed assets and move it to a location of its brand, or move it to the location's brand (which posts the brand transfer entry).",
  area: 'subledgers',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH a AS (SELECT * FROM assets WHERE tenant_id = $1)
SELECT 'other_company' AS rule, a.tag AS id
  FROM a
 WHERE (a.brand_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM brands b WHERE b.id = a.brand_id AND b.tenant_id = $1))
    OR (a.location_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM locations l WHERE l.id = a.location_id AND l.tenant_id = $1))
    OR (a.area_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM asset_areas r WHERE r.id = a.area_id AND r.tenant_id = $1))
    OR (a.custodian_party_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM parties p WHERE p.id = a.custodian_party_id AND p.tenant_id = $1))
    OR (a.custodian_department_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM asset_departments d WHERE d.id = a.custodian_department_id AND d.tenant_id = $1))
UNION ALL
SELECT 'area_elsewhere', a.tag
  FROM a JOIN asset_areas r ON r.id = a.area_id AND r.tenant_id = $1
 WHERE r.location_id IS DISTINCT FROM a.location_id
UNION ALL
SELECT 'brand_disagrees', a.tag
  FROM a JOIN locations l ON l.id = a.location_id AND l.tenant_id = $1
 WHERE l.brand_id IS NOT NULL AND a.brand_id IS DISTINCT FROM l.brand_id`,
  subjectKey: (row) => `${s(row.rule)}:${s(row.id)}`,
  toFinding: (row) => ({
    subject: { rule: s(row.rule), asset: s(row.id) },
    message: `Asset ${s(row.id)} ${WORDS[s(row.rule)]}.`,
  }),
});
