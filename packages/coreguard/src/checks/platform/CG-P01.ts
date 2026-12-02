import { defineCheck, s } from '../define';
import { expectedRows } from './shared';

export const CG_P01 = defineCheck({
  id: 'CG-P01',
  revision: 1,
  title: 'A database guard, guard function or index is missing or disabled',
  explain: 'One of the database safety rules is missing or switched off, so wrong entries could be saved.',
  remediation: 'Check the latest coreguard.migration_runs boot and the web log step [2/3]; re-run the migration. Never disable a guard.',
  area: 'platform',
  severity: 'critical',
  scope: 'platform',
  cadence: 'full',
  sql: `WITH expected(kind, name, on_object, migration) AS (
VALUES ${expectedRows}
),
present AS (
  -- 'O' (origin) and 'A' (always) fire for ordinary writes; 'R' (replica only) and 'D' (disabled) do not.
  SELECT 'trigger' AS kind, tg.tgname::text AS name, CASE n.nspname WHEN 'public' THEN '' ELSE n.nspname || '.' END || c.relname AS on_object,
         tg.tgenabled IN ('O', 'A') AS enabled
    FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE NOT tg.tgisinternal
  UNION ALL
  SELECT 'function', p.proname::text, n.nspname::text, true
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  UNION ALL
  SELECT 'index', i.relname::text, CASE n.nspname WHEN 'public' THEN '' ELSE n.nspname || '.' END || c.relname, ix.indisvalid
    FROM pg_index ix JOIN pg_class i ON i.oid = ix.indexrelid JOIN pg_class c ON c.oid = ix.indrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
)
SELECT e.kind, e.name, e.on_object, e.migration,
       CASE WHEN p.name IS NULL THEN 'missing' ELSE 'disabled' END AS problem
  FROM expected e
  LEFT JOIN (SELECT kind, name, on_object, bool_and(enabled) AS enabled FROM present GROUP BY kind, name, on_object) p
         ON p.kind = e.kind AND p.name = e.name AND p.on_object = e.on_object
 WHERE p.name IS NULL OR NOT p.enabled`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.name)}`,
  toFinding: (row) => ({
    subject: { kind: s(row.kind), name: s(row.name), on: s(row.on_object), migration: s(row.migration) },
    message: `${s(row.kind)} ${s(row.name)} on ${s(row.on_object)} (migration ${s(row.migration)}) is ${s(row.problem)}.`,
  }),
});
