import { randomUUID } from 'node:crypto';
import type { Company } from './clean-company';

/**
 * SQL that plants a reconciliation of the company's bank (1100) and runs of the reconcile agent, for the agent checks
 * (CG-X01–X03). Planted through `corrupt`, so the guards are off; the AI tables have row-level security, so the body sets the
 * company first.
 */
export function agentBook(c: Company) {
  const session = randomUUID();
  return {
    session,
    setup: `SET LOCAL app.current_tenant_id = '${c.tenant}';
      INSERT INTO bank_reconciliation_sessions(id, tenant_id, bank_account_id, period_from, period_to)
        VALUES ('${session}', '${c.tenant}', '${c.accounts['1100']}', '2026-11-01', '2026-11-30');`,
    run(opts: { status?: string; started?: string; finished?: string | null; steps?: number; cost?: number; agent?: string } = {}) {
      const id = randomUUID();
      const status = opts.status ?? 'done';
      const started = opts.started ?? '2026-11-10 10:00:00+05:30';
      const finished = opts.finished === undefined ? (status === 'running' ? null : '2026-11-10 10:05:00+05:30') : opts.finished;
      const agent = opts.agent ?? 'reconcile';
      return {
        id,
        sql: `INSERT INTO ai_runs(id, tenant_id, agent, trigger, principal, started_by, status, steps, cost_lkr, started_at, finished_at, recon_session_id)
          VALUES ('${id}', '${c.tenant}', '${agent}', 'button', 'bookone-agent:${agent}', '${c.user}', '${status}', ${opts.steps ?? 1}, ${opts.cost ?? 0},
                  '${started}', ${finished ? `'${finished}'` : 'NULL'}, ${agent === 'reconcile' ? `'${session}'` : 'NULL'});`,
      };
    },
    step(runId: string) {
      return `INSERT INTO ai_steps(tenant_id, run_id, step_no, kind) VALUES ('${c.tenant}', '${runId}', 1, 'model');`;
    },
    aiCase(runId: string, opts: { state?: string; by?: string | null; at?: string | null; tx?: string | null } = {}) {
      const id = randomUUID();
      const by = opts.by === undefined ? null : opts.by;
      return {
        id,
        sql: `INSERT INTO bank_reconciliation_cases(id, tenant_id, session_id, case_type, state, match_method, ai_run_id, confirmed_by, confirmed_at, created_transaction_id)
          VALUES ('${id}', '${c.tenant}', '${session}', 'match_1_1', '${opts.state ?? 'suggested'}', 'ai', '${runId}',
                  ${by ? `'${by}'` : 'NULL'}, ${opts.at ? `'${opts.at}'` : 'NULL'}, ${opts.tx ? `'${opts.tx}'` : 'NULL'});`,
      };
    },
    event(caseId: string) {
      return `INSERT INTO bank_reconciliation_events(tenant_id, session_id, case_id, user_id, action)
        VALUES ('${c.tenant}', '${session}', '${caseId}', '${c.user}', 'match_confirmed');`;
    },
  };
}
