/** A Sentinel check (guide Step 3). Plain SQL on raw tables; never imports app or posting code (CI-8). */
export type CheckArea = 'ledger' | 'statements' | 'subledgers' | 'inventory' | 'tax' | 'platform' | 'agents' | 'commerce';
export type CheckSeverity = 'critical' | 'high' | 'warning' | 'info';

export type CheckFinding = {
  subject: Record<string, unknown>;
  differenceCents?: bigint;
  message: string;
  /**
   * Optional per-row severity, only where §6.2 asks for a second level in one check
   * (CG-A01: "Simple Entry AR without a document is reported separately as a warning").
   */
  severity?: CheckSeverity;
};

export interface CheckDefinition {
  id: string; // 'CG-A01', never reused
  revision: number; // bump when the SQL meaning changes
  title: string; // for engineers
  explain: string; // plain words for the Health check screen
  remediation: string; // what to look at
  area: CheckArea;
  severity: CheckSeverity;
  scope: 'tenant' | 'platform';
  cadence: 'incremental' | 'full';
  appliesWhen?: { modules?: string[]; costingMethods?: Array<'last' | 'average' | 'fifo'> };
  sql: string; // $1 = tenant id; returns violation rows only (0 rows = pass)
  subjectKey(row: Record<string, unknown>): string;
  toFinding(row: Record<string, unknown>): CheckFinding;
}
