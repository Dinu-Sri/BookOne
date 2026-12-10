# CHG-20261210-backup-four-modules — Company backup covers cheques, withholding tax, stocktakes and fixed assets

Status: implemented.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10. Owner decision: "Yes, add all four" (backup coverage, with a restore test).
- Product version: 2.58.0 → 2.58.1. CoreGuard unchanged (2.14.0). Archive schema version unchanged (1): the tables are added, and older backups without them restore as before.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## Problem

**Company → Backup** left out four modules built since the archive: the cheque register (v2.47), stocktakes (v2.50–2.51), withholding tax (v2.52) and fixed assets (v2.53–2.56). A company restored from its backup had their ledger entries but not the registers behind them.

## Change

- Data file: `cheques`, `withholding_deductions`, the eight stocktake tables and the twelve fixed-asset tables. Restore order puts parents first.
- Fixed-asset tables have no Drizzle model: they are read with SQL and restored with `jsonb_populate_recordset` (`ARCHIVE_SQL_TABLES`), keys camelCase in the file like the rest.
- Files pack: asset photos and documents (`asset_files.storage_key`) and acceptance signatures (`signature_key`, now a storage pointer whose company prefix is rewritten).
- Restore rules:
  - People who started, counted, posted, asked or removed become the person restoring (user keys now in one list, `ARCHIVE_USER_FK_KEYS`).
  - Acceptance requests get new links (they are unique across companies and the original company keeps answering its own; signatures are kept).
  - Each asset keeps its QR code when the code is free; when the original company still holds it, the asset gets a new code (reprint the label).

## Effect on existing data

None. Backups made before this release restore as before; the four modules stay empty in them.

## UI/UX impact

None (no screen changed).

## CoreGuard impact (required)

No posting or rule changes. A restore writes these registers under the existing maintenance session (`archive_restore`, logged in `coreguard.bypass_log`), where guards **G14**/**G15** (stocktake holds and history), **G16** (withholding deductions), **G17**/**G18** (asset history and places) and the cheque guard let it through by design; the copied rows are exactly the source's. After a restore the Sentinel checks of the same registers apply as for any company: **CG-I07**/**CG-I08** (stocktake), **CG-T03** (withholding against the books), **CG-F08** (asset places and history). The restore's own integrity checks (balanced journals, trial balance hash, stock against layers, AR/AP against documents) are unchanged.

## Evidence

- `tenant-archive.test.ts`: 4 new tests (tables and order, column keys, people/links/files remapped, attachments packed); 30 pass. Written with the code, not before it.
- `archive-modules-postgres.test.ts` (pilot Postgres): fills one company with a cheque, a withholding deduction, a stocktake with a count event, and an asset with category, department, signed acceptance and photo, then backs it up and restores into an empty company. Every row count matches; the count event's person is the restorer; the deduction still finds its document; the acceptance has a new link and its signature path follows the company; the QR code is new while the original holds it, and kept when it is free. Passes.
- The Drizzle models of the ten modelled tables match the database columns exactly (no column silently left out).
- Fixture writes go through `scripts/coreguard/archive-fixture.ts` (CI-7 allow-list).
