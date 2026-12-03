import { defineCheck, s } from '../define';

export const CG_P03 = defineCheck({
  id: 'CG-P03',
  revision: 1,
  title: "The web app's database login is too powerful, or a company table has no row-level security",
  explain: "The web app could switch the safety rules off or read another company's rows.",
  remediation: 'Follow docs/coreguard/DATABASE_LOGINS.md (Step 12) and update the stack.',
  area: 'platform',
  severity: 'high',
  scope: 'platform',
  cadence: 'full',
  sql: `WITH web AS (SELECT l.login_role, r.oid, r.rolsuper, r.rolbypassrls FROM coreguard.app_logins l LEFT JOIN pg_roles r ON r.rolname = l.login_role WHERE l.kind = 'web')
SELECT 'web_login_unknown' AS kind, '' AS name WHERE NOT EXISTS (SELECT 1 FROM web WHERE oid IS NOT NULL)
UNION ALL SELECT 'web_login_is_superuser', login_role FROM web WHERE rolsuper
UNION ALL SELECT 'web_login_bypasses_rls', login_role FROM web WHERE rolbypassrls
UNION ALL
SELECT 'web_login_owns_tables', w.login_role FROM web w
 WHERE EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relowner = w.oid AND c.relkind IN ('r','p') AND n.nspname IN ('public','coreguard'))
UNION ALL
SELECT 'table_without_rls', c.relname::text
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
 WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND NOT c.relrowsecurity`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.name)}`,
  toFinding: (row) => ({
    subject: { kind: s(row.kind), name: s(row.name) },
    message: `${s(row.kind).replace(/_/g, ' ')}${row.name ? `: ${s(row.name)}` : ''}.`,
  }),
});
