/**
 * Rules written in the migrations against the rules the database really has (roadmap item 21).
 *
 * The schema push makes a table before its migration runs, so a CHECK or UNIQUE inside CREATE TABLE IF NOT EXISTS never reaches a real
 * installation. The lab runs this after a first start and fails on any rule that was written but is not there. The fix is to add the rule
 * by name in a new migration (117 shows how).
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type postgres from 'postgres';

export type WrittenRule = {
  file: string;
  table: string;
  kind: 'check' | 'unique' | 'foreign key';
  /** null: written without a name. */
  name: string | null;
  /** unique only: the columns, sorted. */
  columns?: string[];
};

/** Rules that were replaced on purpose, with the reason. */
export const REPLACED_RULES: Record<string, string> = {
  commerce_order_lines_external_uq: 'BookOne websites number the lines of every order L1, L2, so 117 makes a line unique within its order.',
};

/** The text between the bracket at `open` and the one that closes it. */
function inside(text: string, open: number): string {
  let depth = 0;
  let quoted = false;
  for (let at = open; at < text.length; at += 1) {
    const ch = text[at];
    if (ch === "'") quoted = !quoted;
    if (quoted) continue;
    if (ch === '(') depth += 1;
    if (ch === ')') {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, at);
    }
  }
  throw new Error('A bracket is not closed.');
}

/** The parts of a column list, split on commas that are not inside brackets or quotes. */
function parts(body: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let from = 0;
  for (let at = 0; at < body.length; at += 1) {
    const ch = body[at];
    if (ch === "'") quoted = !quoted;
    if (quoted) continue;
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      out.push(body.slice(from, at).trim());
      from = at + 1;
    }
  }
  out.push(body.slice(from).trim());
  return out.filter(Boolean);
}

const columnsOf = (list: string) => list.split(',').map((c) => c.trim().replace(/"/g, '')).sort();
const plain = (name: string) => name.replace(/"/g, '').replace(/^public\./, '');

export function writtenRules(files: ReadonlyArray<{ name: string; text: string }>): WrittenRule[] {
  const rules: WrittenRule[] = [];
  const dropped: Array<{ file: string; name: string }> = [];
  for (const { name: file, text: raw } of files) {
    const text = raw.replace(/'(?:[^'\n])*'|--[^\n]*/g, (m) => (m.startsWith('--') ? '' : m)); // "'--'" in a rule is not a comment
    for (const m of text.matchAll(/DROP CONSTRAINT (?:IF EXISTS )?"?(\w+)"?/gi)) dropped.push({ file, name: m[1]! });
    for (const m of text.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?([\w."]+)\s*\(/gi)) {
      const table = plain(m[1]!);
      for (const part of parts(inside(text, m.index! + m[0].length - 1))) {
        const named = /^CONSTRAINT\s+"?(\w+)"?\s+/i.exec(part);
        const name = named ? named[1]! : null;
        const rest = named ? part.slice(named[0].length) : part;
        const unique = /^UNIQUE\s*\(([^)]*)\)/i.exec(rest);
        if (unique) rules.push({ file, table, kind: 'unique', name, columns: columnsOf(unique[1]!) });
        else if (/^FOREIGN KEY/i.test(rest)) rules.push({ file, table, kind: 'foreign key', name });
        else if (/^CHECK\s*\(/i.test(rest)) rules.push({ file, table, kind: 'check', name });
        else if (!/^(PRIMARY KEY|EXCLUDE|LIKE)\b/i.test(rest)) {
          // A column with its own rules.
          const column = /^"?(\w+)"?/.exec(rest)![1]!;
          const inline = rest.replace(/'(?:[^']|'')*'/g, "''");
          for (const c of inline.matchAll(/(?:CONSTRAINT\s+"?(\w+)"?\s+)?\bCHECK\s*\(/gi)) rules.push({ file, table, kind: 'check', name: c[1] ?? null });
          if (/\bUNIQUE\b/i.test(inline)) rules.push({ file, table, kind: 'unique', name: null, columns: [column] });
        }
      }
    }
    for (const m of text.matchAll(/ALTER TABLE (?:ONLY )?(?:IF EXISTS )?([\w."]+)\s+ADD CONSTRAINT "?(\w+)"?\s+(CHECK|UNIQUE\s*\(([^)]*)\)|FOREIGN KEY)/gi)) {
      const word = m[3]!.toUpperCase();
      const kind = word.startsWith('UNIQUE') ? 'unique' : word === 'CHECK' ? 'check' : 'foreign key';
      rules.push({ file, table: plain(m[1]!), kind, name: m[2]!, ...(kind === 'unique' ? { columns: columnsOf(m[4]!) } : {}) });
    }
  }
  // Dropped by a later migration and not written again: gone on purpose.
  return rules.filter((r) => !r.name || !dropped.some((d) => d.name === r.name && d.file > r.file && !rules.some((x) => x.name === r.name && x.file >= d.file)));
}

export type PresentRules = {
  /** `table|constraint name` of every constraint. */
  constraints: Set<string>;
  /** How many CHECKs each table has. */
  checks: Map<string, number>;
  /** `table|column,column` of every unique index, sorted. A unique index on live rows only counts too. */
  uniques: Set<string>;
};

export function missingRules(written: readonly WrittenRule[], present: PresentRules): string[] {
  const missing = new Set<string>();
  const unnamed = new Map<string, { file: string; count: number }>();
  for (const r of written) {
    if (r.name && REPLACED_RULES[r.name]) continue;
    if (r.kind === 'unique') {
      if (!present.uniques.has(`${r.table}|${r.columns!.join(',')}`)) missing.add(`${r.file}: ${r.table} UNIQUE (${r.columns!.join(', ')})`);
    } else if (r.name) {
      if (!present.constraints.has(`${r.table}|${r.name}`)) missing.add(`${r.file}: ${r.table} ${r.name}`);
    } else if (r.kind === 'check') {
      unnamed.set(r.table, { file: r.file, count: (unnamed.get(r.table)?.count ?? 0) + 1 });
    }
  }
  for (const [table, { file, count }] of unnamed) {
    const has = present.checks.get(table) ?? 0;
    if (has < count) missing.add(`${file}: ${table} has ${has} of ${count} CHECKs written without a name`);
  }
  return [...missing].sort();
}

export function readMigrations(root: string): Array<{ name: string; text: string }> {
  const dir = path.join(root, 'packages/db/migrations');
  return readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => ({ name, text: readFileSync(path.join(dir, name), 'utf8') }));
}

export async function presentRules(sql: postgres.Sql): Promise<PresentRules> {
  const tableName = `CASE n.nspname WHEN 'public' THEN '' ELSE n.nspname || '.' END || c.relname`;
  const constraints = await sql.unsafe<{ tab: string; name: string; type: string }[]>(
    `SELECT ${tableName} AS tab, k.conname::text AS name, k.contype::text AS type
       FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace`,
  );
  const uniques = await sql.unsafe<{ tab: string; cols: string }[]>(
    `SELECT ${tableName} AS tab, (SELECT string_agg(a.attname::text, ',' ORDER BY a.attname::text COLLATE "C") FROM pg_attribute a
              WHERE a.attrelid = c.oid AND a.attnum = ANY (ix.indkey::int2[])) AS cols
       FROM pg_index ix JOIN pg_class c ON c.oid = ix.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE ix.indisunique AND ix.indisvalid AND ix.indexprs IS NULL`,
  );
  const checks = new Map<string, number>();
  for (const c of constraints) if (c.type === 'c') checks.set(c.tab, (checks.get(c.tab) ?? 0) + 1);
  return {
    constraints: new Set(constraints.map((c) => `${c.tab}|${c.name}`)),
    checks,
    uniques: new Set(uniques.map((u) => `${u.tab}|${u.cols}`)),
  };
}
