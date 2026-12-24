import { and, desc, eq, getTableColumns, getTableName, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { db, pgClient } from '../db';
import { maintenanceDb } from '../maintenance-db';
import { auditLog, tenantInvites, tenants } from '../schema';
import { decryptArchivePayload } from './crypto';
import { tenantIsOperationallyEmpty } from './empty';
import {
  applyArchiveObjects,
  assertFilesApplyComplete,
  assertFilesPackMatchesDataRestore,
  parsePackedObjects,
  validateFilesEnvelope,
  type ArchiveObjectStore,
  MAX_FILES_UPLOAD_BYTES,
} from './files';
import {
  ARCHIVE_RESTORE_FILES_NOTES,
  ARCHIVE_RESTORE_INSERT_ORDER,
  ARCHIVE_RESTORE_NOTES,
  ARCHIVE_SQL_TABLES,
  snakeKey,
} from './format';
import {
  arApMatchesDocuments,
  journalsAreBalanced,
  parseArchiveEnvelope,
  remapArchiveTables,
  stockMatchesLayers,
  validateDataEnvelope,
} from './remap';
import { ARCHIVE_DUMP_TABLES, trialBalanceHash } from './snapshot';
import { transformArchiveToCurrent } from './transform';

const MAX_DATA_BYTES = 40 * 1024 * 1024;
const ADVISORY_NS = 881002;
const BATCH = 80;

const DEFERRED_FK: Record<string, string[]> = {
  transactions: ['reversesTransactionId', 'reversedByTransactionId'],
  business_documents: ['sourceDocumentId', 'sourcePosSaleId'],
  inventory_product_categories: ['parentId'],
  departments: ['parentId'],
  bank_statement_profiles: ['currentVersionId'],
};

const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

function tableByName(): Map<string, PgTable> {
  const map = new Map<string, PgTable>();
  for (const entry of ARCHIVE_DUMP_TABLES) {
    map.set(getTableName(entry.table), entry.table);
  }
  return map;
}

function coerceValue(value: unknown): unknown {
  if (value == null) return value;
  if (typeof value === 'object' && value && '$binary' in value) {
    const b64 = (value as { $binary?: unknown }).$binary;
    if (typeof b64 === 'string') return Buffer.from(b64, 'base64');
  }
  if (typeof value === 'string' && ISO_TS.test(value)) {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return value;
}

function rowForInsert(table: PgTable, row: Record<string, unknown>): Record<string, unknown> {
  const cols = getTableColumns(table);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(cols)) {
    if (key in row) out[key] = coerceValue(row[key]);
  }
  return out;
}

function friendlyError(error: unknown): string {
  if (!(error instanceof Error)) return 'Could not restore this backup.';
  const msg = error.message;
  if (msg.includes('MAINTENANCE_DATABASE_URL')) {
    return 'Restoring a backup is not set up on this server yet. Ask the platform administrator.';
  }
  if (
    msg.includes('BookOne archive') ||
    msg.includes('backup') ||
    msg.includes('company data file') ||
    msg.includes('newer BookOne') ||
    msg.includes('schema window') ||
    msg.includes('already has records') ||
    msg.includes('already running') ||
    msg.includes('integrity') ||
    msg.includes('chart of accounts') ||
    msg.includes('attachments') ||
    msg.includes('Attachments')
  ) {
    return msg;
  }
  if (/bad decrypt|unable to authenticate|Unsupported state|invalid password/i.test(msg)) {
    return 'Wrong password or the file is damaged.';
  }
  return 'Could not restore this backup.';
}

export async function restoreTenantDataArchive(args: {
  tenantId: string;
  restorerUserId: string;
  file: Buffer;
  password: string;
}): Promise<{ ok: true; exportId: string; rowCount: number } | { ok: false; error: string }> {
  try {
    if (!args.file?.length) return { ok: false, error: 'Choose a company data file to restore.' };
    if (args.file.length > MAX_DATA_BYTES) {
      return { ok: false, error: 'That data file is too large to restore in one upload.' };
    }
    if (!args.password) return { ok: false, error: 'Password is required.' };

    const json = decryptArchivePayload(args.file, args.password);
    const parsed = parseArchiveEnvelope(json);
    validateDataEnvelope(parsed);
    const envelope = transformArchiveToCurrent(parsed);

    const { tables } = remapArchiveTables({
      tables: envelope.tables,
      sourceTenantId: envelope.manifest.sourceTenantId,
      targetTenantId: args.tenantId,
      restorerUserId: args.restorerUserId,
    });

    if (!(tables.accounts ?? []).length) {
      return { ok: false, error: 'This backup has no chart of accounts.' };
    }
    const journals = journalsAreBalanced(tables);
    if (!journals.ok) return journals;
    const stock = stockMatchesLayers(tables);
    if (!stock.ok) return stock;
    const arap = arApMatchesDocuments(tables);
    if (!arap.ok) return arap;

    const names = new Set<string>([...ARCHIVE_DUMP_TABLES.map((entry) => getTableName(entry.table)), ...ARCHIVE_SQL_TABLES]);
    const sqlTables = new Set<string>(ARCHIVE_SQL_TABLES);
    const insertNames = ARCHIVE_RESTORE_INSERT_ORDER as readonly string[];
    if (insertNames.length !== names.size - 1 || insertNames.some((name) => !names.has(name))) {
      throw new Error('Archive restore table list is out of date.');
    }

    const byName = tableByName();

    // CoreGuard §4.6: a restore re-creates posted history (locked months, archived accounts, reversal links),
    // which the ledger guards refuse from the app login. It runs on the maintenance login, and the
    // maintenance reason is the first statement of its transaction (every statement is logged in
    // coreguard.bypass_log). Inside the callback, db() is this maintenance transaction.
    return await maintenanceDb().transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL bookone.ledger_maintenance = 'archive_restore'`);
      await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${args.tenantId}, true)`);
      const lockRows = (await tx.execute(
        sql`select pg_try_advisory_xact_lock(${ADVISORY_NS}, hashtext(${args.tenantId})) as locked`,
      )) as unknown as Array<{ locked: boolean | string | number }>;
      const lockVal = lockRows[0]?.locked;
      const locked = lockVal === true || lockVal === 't' || lockVal === 'true' || lockVal === 1;
      if (!locked) {
        throw new Error('A restore is already running for this company.');
      }

      const emptyState = await tenantIsOperationallyEmpty(args.tenantId);
      if (!emptyState.empty) {
        throw new Error('This company already has records. Create a new company and restore into that.');
      }

      await tx.delete(tenantInvites).where(eq(tenantInvites.tenantId, args.tenantId));

      for (const name of [...insertNames].reverse()) {
        if (sqlTables.has(name)) {
          await tx.execute(sql`delete from ${sql.identifier(name)} where tenant_id = ${args.tenantId}::uuid`);
          continue;
        }
        const table = byName.get(name);
        if (!table) continue;
        await tx.delete(table).where(eq((table as typeof auditLog).tenantId, args.tenantId));
      }

      const sourceTenant = (envelope.tables.tenants ?? [])[0] ?? {};
      const tenantPatch: Record<string, unknown> = { updatedAt: new Date() };
      if (typeof sourceTenant.name === 'string' && sourceTenant.name.trim()) {
        tenantPatch.name = sourceTenant.name.trim().slice(0, 255);
      }
      if (typeof sourceTenant.plan === 'string') tenantPatch.plan = sourceTenant.plan;
      if (sourceTenant.modules && typeof sourceTenant.modules === 'object') {
        tenantPatch.modules = sourceTenant.modules;
      }
      if (typeof sourceTenant.entityKind === 'string') tenantPatch.entityKind = sourceTenant.entityKind;
      if ('capabilityTier' in sourceTenant) {
        tenantPatch.capabilityTier =
          typeof sourceTenant.capabilityTier === 'string' ? sourceTenant.capabilityTier : null;
      }
      if (typeof sourceTenant.rbacEnforced === 'boolean') tenantPatch.rbacEnforced = sourceTenant.rbacEnforced;
      await tx.update(tenants).set(tenantPatch as never).where(eq(tenants.id, args.tenantId));

      let rowCount = 0;
      const deferredUpdates: Array<{ table: PgTable; id: string; patch: Record<string, unknown> }> =
        [];

      for (const name of insertNames) {
        if (sqlTables.has(name)) {
          rowCount += await insertSqlTable(name, tables[name] ?? [], args.tenantId);
          continue;
        }
        const table = byName.get(name);
        const rows = tables[name] ?? [];
        if (!table || !rows.length) continue;
        const deferredKeys = DEFERRED_FK[name] ?? [];
        const prepared = rows.map((row) => {
          const insertRow = rowForInsert(table, row);
          const patch: Record<string, unknown> = {};
          for (const key of deferredKeys) {
            if (insertRow[key] != null) {
              patch[key] = insertRow[key];
              insertRow[key] = null;
            }
          }
          const id = typeof insertRow.id === 'string' ? insertRow.id : '';
          if (id && Object.keys(patch).length) {
            deferredUpdates.push({ table, id, patch });
          }
          return insertRow;
        });

        for (let i = 0; i < prepared.length; i += BATCH) {
          const chunk = prepared.slice(i, i + BATCH);
          await tx.insert(table).values(chunk as never);
          rowCount += chunk.length;
        }
      }

      for (const item of deferredUpdates) {
        await tx
          .update(item.table)
          .set(item.patch as never)
          .where(eq((item.table as typeof auditLog).id, item.id));
      }

      const tbHash = await trialBalanceHash(args.tenantId);
      if (tbHash !== envelope.manifest.integrity.trialBalanceHash) {
        throw new Error('This backup failed integrity checks (trial balance).');
      }

      await tx.insert(auditLog).values({
        tenantId: args.tenantId,
        userId: args.restorerUserId,
        action: 'IMPORT',
        tableName: 'tenant.archive',
        recordId: envelope.manifest.exportId,
        newValues: {
          exportId: envelope.manifest.exportId,
          schemaVersion: envelope.manifest.schemaVersion,
          sourceTenantId: envelope.manifest.sourceTenantId,
          dataSha256: envelope.manifest.dataSha256,
          filesSha256: envelope.manifest.filesSha256,
          rowCount,
        },
        notes: ARCHIVE_RESTORE_NOTES,
      });

      return { ok: true as const, exportId: envelope.manifest.exportId, rowCount };
    });
  } catch (error) {
    return { ok: false, error: friendlyError(error) };
  }
}

/**
 * Restore a table that has no Drizzle model: columns from the file, types from the table (jsonb_populate_recordset).
 * Asset QR codes are unique across companies: a new asset gets a fresh code from its trigger, which is swapped for the
 * backed-up code when that code is free; when the original company still holds it, the fresh code stays (reprint the label).
 */
async function insertSqlTable(name: string, rows: Record<string, unknown>[], tenantId: string): Promise<number> {
  if (name === 'asset_codes') {
    await db().execute(sql`delete from asset_codes where tenant_id = ${tenantId}::uuid`);
  }
  let count = 0;
  if (rows.length) {
    const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
    const cols = sql.join(
      columns.map((c) => sql.identifier(snakeKey(c))),
      sql`, `,
    );
    const target = sql.identifier(name);
    for (let i = 0; i < rows.length; i += BATCH) {
      const chunk = rows.slice(i, i + BATCH).map((row) => {
        const out: Record<string, unknown> = {};
        for (const c of columns) out[snakeKey(c)] = row[c] ?? null;
        return out;
      });
      const json = JSON.stringify(chunk);
      const conflict = name === 'asset_codes' ? sql` on conflict do nothing` : sql``;
      const done = (await db().execute(
        sql`insert into ${target} (${cols}) select ${cols} from jsonb_populate_recordset(null::${target}, ${json}::jsonb)${conflict} returning 1`,
      )) as unknown as unknown[];
      count += done.length;
    }
  }
  if (name === 'asset_codes') {
    await db().execute(sql`
      insert into asset_codes (tenant_id, asset_id)
      select a.tenant_id, a.id from assets a
       where a.tenant_id = ${tenantId}::uuid
         and not exists (select 1 from asset_codes c where c.asset_id = a.id and c.retired_at is null)`);
  }
  return count;
}

type RestoreAuditValues = { exportId: string; filesSha256?: string; dataSha256?: string };

function parseRestoreValues(raw: unknown): RestoreAuditValues | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.exportId !== 'string') return null;
  return {
    exportId: rec.exportId,
    filesSha256: typeof rec.filesSha256 === 'string' ? rec.filesSha256 : undefined,
    dataSha256: typeof rec.dataSha256 === 'string' ? rec.dataSha256 : undefined,
  };
}

export async function loadLastDataRestore(tenantId: string): Promise<{
  exportId: string;
  filesSha256?: string;
  dataSha256?: string;
  createdAt: Date;
} | null> {
  const [row] = await db()
    .select({
      newValues: auditLog.newValues,
      createdAt: auditLog.createdAt,
    })
    .from(auditLog)
    .where(and(eq(auditLog.tenantId, tenantId), eq(auditLog.notes, ARCHIVE_RESTORE_NOTES)))
    .orderBy(desc(auditLog.createdAt))
    .limit(1);
  if (!row) return null;
  const parsed = parseRestoreValues(row.newValues);
  if (!parsed) return null;
  return { ...parsed, createdAt: row.createdAt };
}

export async function filesRestoreAlreadyApplied(tenantId: string, exportId: string): Promise<boolean> {
  const [row] = await db()
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.tenantId, tenantId),
        eq(auditLog.notes, ARCHIVE_RESTORE_FILES_NOTES),
        eq(auditLog.recordId, exportId),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export async function restoreTenantFilesArchive(args: {
  tenantId: string;
  restorerUserId: string;
  file: Buffer;
  password: string;
  store: ArchiveObjectStore;
}): Promise<
  | { ok: true; exportId: string; applied: number; skippedExisting: number; skippedInvalid: number }
  | { ok: false; error: string }
> {
  try {
    if (!args.file?.length) return { ok: false, error: 'Choose an attachments pack to restore.' };
    if (args.file.length > MAX_FILES_UPLOAD_BYTES) {
      return { ok: false, error: 'That attachments pack is too large to restore.' };
    }
    if (!args.password) return { ok: false, error: 'Password is required.' };

    const json = decryptArchivePayload(args.file, args.password);
    const parsed = parseArchiveEnvelope(json);
    validateFilesEnvelope(parsed);
    const envelope = transformArchiveToCurrent(parsed);
    const objects = parsePackedObjects(envelope.objects);

    return await db().transaction(async (tx) => {
      const lockRows = await pgClient()<Array<{ locked: boolean | string | number }>>`
        select pg_try_advisory_xact_lock(${ADVISORY_NS}, hashtext(${args.tenantId})) as locked
      `;
      const lockVal = lockRows[0]?.locked;
      const locked = lockVal === true || lockVal === 't' || lockVal === 'true' || lockVal === 1;
      if (!locked) {
        throw new Error('A restore is already running for this company.');
      }

      const lastRestore = await loadLastDataRestore(args.tenantId);
      const already = lastRestore
        ? await filesRestoreAlreadyApplied(args.tenantId, lastRestore.exportId)
        : false;
      const pairing = assertFilesPackMatchesDataRestore({
        packExportId: envelope.manifest.exportId,
        packFilesSha256: envelope.manifest.filesSha256,
        packDataSha256: envelope.manifest.dataSha256,
        lastRestore,
        filesAlreadyApplied: already,
      });

      const result = await applyArchiveObjects({
        targetTenantId: args.tenantId,
        sourceTenantId: envelope.manifest.sourceTenantId,
        objects,
        store: args.store,
      });
      assertFilesApplyComplete(result);

      await tx.insert(auditLog).values({
        tenantId: args.tenantId,
        userId: args.restorerUserId,
        action: 'IMPORT',
        tableName: 'tenant.archive',
        recordId: envelope.manifest.exportId,
        newValues: {
          exportId: envelope.manifest.exportId,
          schemaVersion: envelope.manifest.schemaVersion,
          sourceTenantId: envelope.manifest.sourceTenantId,
          filesSha256: envelope.manifest.filesSha256,
          pairing,
          applied: result.applied,
          skippedExisting: result.skippedExisting,
          skippedInvalid: result.skippedInvalid,
        },
        notes: ARCHIVE_RESTORE_FILES_NOTES,
      });

      return {
        ok: true as const,
        exportId: envelope.manifest.exportId,
        applied: result.applied,
        skippedExisting: result.skippedExisting,
        skippedInvalid: result.skippedInvalid,
      };
    });
  } catch (error) {
    return { ok: false, error: friendlyError(error) };
  }
}
