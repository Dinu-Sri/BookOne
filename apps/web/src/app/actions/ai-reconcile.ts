'use server';

/**
 * The reconciliation agent's actions (docs/AI_AGENTS_DESIGN.md section 5): start and stop a run, the Tasks tab, rejecting a
 * suggestion, and the rules the agent proposes. Confirming an AI suggestion goes through the workbench's own confirm actions,
 * so a person confirms every one of them (guard G24).
 */
import { revalidatePath } from 'next/cache';
import { requireTenantContext } from '@bookone/auth';
import { pgClient, withTenantContext } from '@bookone/db';
import { getMyAccess, writeDeniedMessage } from '@/lib/access';
import { userMessageForError } from '@/lib/coreguard-errors';
import { listReconcileTasks, startReconcile, stopReconcile, type ReconTask } from '@/lib/ai-reconcile';
import { supersede } from '@/lib/ai-reconcile-tools';
import { loadAiState, reconcileBlock, AI_BLOCK_MESSAGE } from '@/lib/ai-runtime';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function canRunAgent(): Promise<boolean> {
  const access = await getMyAccess();
  return Boolean(access?.allows('ai.reconcile.run', 'write') && access.allows('accounting.reconciliation.write', 'write'));
}

function revalidate() {
  revalidatePath('/accounting/reconciliation');
}

export type ReconAgentState = {
  /** False when the company has no reconciliation agent (no AI, AI off, agent off): the workbench shows nothing of it. */
  available: boolean;
  /** Null when this person can start the agent; otherwise why not, in words. */
  blocked: string | null;
  task: ReconTask | null;
  shadow: boolean;
};

/** What the workbench shows about the agent for one reconciliation: can it start, and its latest run. */
export async function getReconAgentState(sessionId: string): Promise<ReconAgentState> {
  if (!UUID.test(sessionId)) return { available: false, blocked: 'That reconciliation was not found.', task: null, shadow: false };
  const user = await requireTenantContext();
  const canRun = await canRunAgent();
  const state = await withTenantContext(user.tenantId, () => loadAiState(user.tenantId));
  const block = reconcileBlock(state, { canRun });
  // A company without AI sees nothing of the agent; one whose person may not start it sees the reason on the button.
  const [task] = await listReconcileTasks(user.tenantId, { sessionId, limit: 1 });
  const available = !block || !['personal', 'platform_off', 'module_off', 'company_off', 'reconcile_off'].includes(block);
  return { available, blocked: block ? AI_BLOCK_MESSAGE[block] : null, task: task ?? null, shadow: state.settings.reconcileShadow };
}

export async function startReconcileAgent(sessionId: string): Promise<Result<{ runId: string }>> {
  if (!UUID.test(sessionId)) return { ok: false, error: 'That reconciliation was not found.' };
  try {
    const user = await requireTenantContext();
    const r = await startReconcile({ tenantId: user.tenantId, userId: user.id, sessionId, canRun: await canRunAgent(), trigger: 'button' });
    if (!r.ok) return { ok: false, error: r.error };
    return { ok: true, runId: r.runId };
  } catch (e) {
    console.error('[ai-reconcile] start', e);
    return { ok: false, error: userMessageForError(e, 'Could not start the agent.') };
  }
}

export async function stopReconcileAgent(runId: string): Promise<Result> {
  if (!UUID.test(runId)) return { ok: false, error: 'That task was not found.' };
  const user = await requireTenantContext();
  if (!(await canRunAgent())) return { ok: false, error: AI_BLOCK_MESSAGE.reconcile_no_permission };
  const stopped = await stopReconcile(user.tenantId, runId);
  return stopped ? { ok: true } : { ok: false, error: 'That task already finished.' };
}

/** The Tasks tab: the company's recent reconciliation runs. Shown to people who may work on reconciliations. */
export async function listAgentTasks(): Promise<Result<{ tasks: ReconTask[]; canStop: boolean }>> {
  const user = await requireTenantContext();
  const access = await getMyAccess();
  if (!access?.allows('accounting.reconciliation', 'read')) return { ok: true, tasks: [], canStop: false };
  const tasks = await listReconcileTasks(user.tenantId, { limit: 20 });
  return { ok: true, tasks, canStop: await canRunAgent() };
}

/**
 * "Not right": sets an AI suggestion aside. Its lines and entries go back to plain open items, and the reason is kept as
 * feedback for the agent's tests (section 13).
 */
export async function rejectAiSuggestion(input: { caseId: string; reason?: string | null }): Promise<Result> {
  const denied = await writeDeniedMessage('accounting.reconciliation.write');
  if (denied) return { ok: false, error: denied };
  if (!UUID.test(input.caseId)) return { ok: false, error: 'That suggestion was not found.' };
  const reason = (input.reason ?? '').trim().slice(0, 500) || null;
  try {
    const user = await requireTenantContext();
    const out = await withTenantContext(user.tenantId, async () => {
      const q = pgClient();
      const [k] = await q<{ id: string; session_id: string; state: string; ai_run_id: string | null; match_method: string | null; ai_detail: unknown }[]>`
        SELECT id, session_id, state, ai_run_id, match_method, ai_detail FROM bank_reconciliation_cases
         WHERE id = ${input.caseId} AND tenant_id = ${user.tenantId} AND voided_at IS NULL`;
      if (!k) return 'That suggestion was not found.';
      if (k.match_method !== 'ai' && k.match_method !== 'rule') return 'This is not an AI or saved-rule suggestion.';
      if (k.state === 'confirmed' || k.state === 'excluded') return 'This suggestion was already decided. Undo it first.';
      // A suggestion that groups several lines is set aside whole.
      const detail = (k.ai_detail ?? {}) as { kind?: string; bankLineIds?: string[]; transactionIds?: string[] };
      let ids = [k.id];
      if (k.match_method === 'ai' && detail.kind === 'group' && k.ai_run_id) {
        const rows = await q<{ id: string }[]>`
          SELECT id FROM bank_reconciliation_cases
           WHERE session_id = ${k.session_id} AND ai_run_id = ${k.ai_run_id} AND voided_at IS NULL AND state <> 'confirmed'
             AND ai_detail->>'kind' = 'group' AND ai_detail->'bankLineIds' = ${JSON.stringify(detail.bankLineIds ?? [])}::jsonb
             AND ai_detail->'transactionIds' = ${JSON.stringify(detail.transactionIds ?? [])}::jsonb`;
        ids = [...new Set([k.id, ...rows.map((r) => r.id)])];
      }
      await q.unsafe('BEGIN');
      try {
        await supersede({ tenantId: user.tenantId, sessionId: k.session_id }, ids);
        await q`
          INSERT INTO bank_reconciliation_events (tenant_id, session_id, case_id, user_id, action, before_values, reason)
          VALUES (${user.tenantId}, ${k.session_id}, ${k.id}, ${user.id}, ${k.match_method === 'ai' ? 'ai_rejected' : 'rule_rejected'},
                  ${JSON.stringify({ aiDetail: k.ai_detail, cases: ids })}::jsonb, ${reason})`;
        if (k.match_method === 'ai') {
          await q`
            INSERT INTO ai_feedback (tenant_id, user_id, case_id, rating, reason)
            VALUES (${user.tenantId}, ${user.id}, ${k.id}, -1, ${reason})
            ON CONFLICT DO NOTHING`;
        }
        await q.unsafe('COMMIT');
      } catch (e) {
        await q.unsafe('ROLLBACK').catch(() => undefined);
        throw e;
      }
      return null;
    });
    if (out) return { ok: false, error: out };
    revalidate();
    return { ok: true };
  } catch (e) {
    console.error('[ai-reconcile] reject', e);
    return { ok: false, error: userMessageForError(e, 'Could not set the suggestion aside.') };
  }
}

export type ReconRuleRow = {
  id: string;
  contains: string;
  direction: 'in' | 'out';
  accountCode: string;
  accountName: string | null;
  status: 'proposed' | 'active' | 'dismissed' | 'retired';
  source: 'ai' | 'person';
  exampleCount: number;
  note: string | null;
};

/** Saved and proposed rules for a bank account (and for every account). */
export async function listReconRules(sessionId: string): Promise<ReconRuleRow[]> {
  if (!UUID.test(sessionId)) return [];
  const user = await requireTenantContext();
  const access = await getMyAccess();
  if (!access?.allows('accounting.reconciliation', 'read')) return [];
  return withTenantContext(user.tenantId, async () => {
    const rows = await pgClient()<
      { id: string; contains: string; direction: 'in' | 'out'; account_code: string; account_name: string | null; status: ReconRuleRow['status']; source: 'ai' | 'person'; example_count: number; note: string | null }[]
    >`
      SELECT r.id, r.contains, r.direction, r.account_code, a.name AS account_name, r.status, r.source, r.example_count, r.note
        FROM bank_reconciliation_rules r
        JOIN bank_reconciliation_sessions s ON s.id = ${sessionId} AND s.tenant_id = r.tenant_id
        LEFT JOIN accounts a ON a.tenant_id = r.tenant_id AND a.code = r.account_code AND a.voided_at IS NULL
       WHERE r.tenant_id = ${user.tenantId} AND r.status IN ('proposed', 'active')
         AND (r.bank_account_id IS NULL OR r.bank_account_id = s.bank_account_id)
       ORDER BY r.status DESC, r.created_at DESC
       LIMIT 50`;
    return rows.map((r) => ({
      id: r.id,
      contains: r.contains,
      direction: r.direction,
      accountCode: r.account_code,
      accountName: r.account_name,
      status: r.status,
      source: r.source,
      exampleCount: Number(r.example_count),
      note: r.note,
    }));
  });
}

/** A person saves a proposed rule (it applies the next time suggestions are rebuilt), dismisses it, or retires a saved one. */
export async function decideReconRule(input: { ruleId: string; decision: 'active' | 'dismissed' | 'retired' }): Promise<Result> {
  const denied = await writeDeniedMessage('accounting.reconciliation.write');
  if (denied) return { ok: false, error: denied };
  if (!UUID.test(input.ruleId) || !['active', 'dismissed', 'retired'].includes(input.decision)) return { ok: false, error: 'That rule was not found.' };
  try {
    const user = await requireTenantContext();
    const from = input.decision === 'retired' ? 'active' : 'proposed';
    const rows = await withTenantContext(user.tenantId, () =>
      pgClient()<{ id: string }[]>`
        UPDATE bank_reconciliation_rules SET status = ${input.decision}, decided_by = ${user.id}, decided_at = now()
         WHERE id = ${input.ruleId} AND tenant_id = ${user.tenantId} AND status = ${from} RETURNING id`,
    );
    if (!rows.length) return { ok: false, error: 'That rule was already decided.' };
    revalidate();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Could not save the rule.') };
  }
}

export type ShadowSummary = { runs: number; suggestions: number; agreed: number; differed: number; open: number };

/**
 * Shadow mode's comparison (section 5.6): of the agent's hidden match suggestions, how many people confirmed the same way,
 * differently, or not yet.
 */
export async function getShadowSummary(): Promise<ShadowSummary> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const [r] = await pgClient()<{ runs: number; suggestions: number; agreed: number; differed: number }[]>`
      WITH s AS (
        SELECT x.*, (
          SELECT k.id FROM bank_reconciliation_case_bank_lines cl
            JOIN bank_reconciliation_cases k ON k.id = cl.case_id AND k.state = 'confirmed' AND k.voided_at IS NULL
           WHERE cl.bank_line_id = x.bank_line_ids[1] AND cl.voided_at IS NULL LIMIT 1) AS done_case
          FROM ai_recon_shadow x WHERE x.tenant_id = ${user.tenantId} AND x.created_at > now() - interval '90 days'
      )
      SELECT count(DISTINCT run_id)::int AS runs, count(*)::int AS suggestions,
             count(*) FILTER (WHERE done_case IS NOT NULL AND (
               kind <> 'match' OR EXISTS (SELECT 1 FROM bank_reconciliation_case_book_transactions cb
                                           WHERE cb.case_id = done_case AND cb.voided_at IS NULL AND cb.transaction_id = ANY(s.transaction_ids))))::int AS agreed,
             count(*) FILTER (WHERE done_case IS NOT NULL AND kind = 'match' AND NOT EXISTS (
               SELECT 1 FROM bank_reconciliation_case_book_transactions cb
                WHERE cb.case_id = done_case AND cb.voided_at IS NULL AND cb.transaction_id = ANY(s.transaction_ids)))::int AS differed
        FROM s`;
    const runs = Number(r?.runs ?? 0);
    const suggestions = Number(r?.suggestions ?? 0);
    const agreed = Number(r?.agreed ?? 0);
    const differed = Number(r?.differed ?? 0);
    return { runs, suggestions, agreed, differed, open: suggestions - agreed - differed };
  });
}
