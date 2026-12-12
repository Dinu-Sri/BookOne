'use server';

/**
 * The AI panel's chats (docs/AI_AGENTS_DESIGN.md section 3.4). A chat belongs to the person who started it: every query here
 * is limited to the signed-in person's own sessions in this company, so no one else reads it, the owner included.
 */
import { requireTenantContext } from '@bookone/auth';
import { pgClient, withTenantContext } from '@bookone/db';
import { getMyAccess } from '@/lib/access';
import { AI_BLOCK_MESSAGE, askBlock, loadAiState, sessionMessages, type AiBlock } from '@/lib/ai-runtime';
import { aiMonthLabel } from '@/lib/ai-budget';
import { toView, type AiViewItem } from '@/lib/ai-view';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export type AiSessionRow = {
  id: string;
  title: string;
  pinned: boolean;
  archived: boolean;
  lastActivityAt: string;
};

export type AiPanelState = {
  /** Null when the person can ask; otherwise why not, in words. */
  blocked: { reason: AiBlock; message: string } | null;
  budget: { state: 'ok' | 'near' | 'over'; usedLkr: number; limitLkr: number; monthLabel: string };
  sessions: AiSessionRow[];
  /** Whether "Think harder" (the deep role) is offered. */
  canThinkHarder: boolean;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? ''));

async function me() {
  const user = await requireTenantContext();
  return { userId: user.id, tenantId: user.tenantId };
}

function rowToSession(r: Record<string, unknown>): AiSessionRow {
  return {
    id: String(r.id),
    title: String(r.title),
    pinned: Boolean(r.pinned),
    archived: r.archived_at !== null && r.archived_at !== undefined,
    lastActivityAt: iso(r.last_activity_at),
  };
}

/**
 * Old chats go when the company's retention says (default 90 days after the last message; pinned chats stay). Their messages
 * are deleted and the session is left archived and empty, because its runs are kept as company records (guard G24).
 */
async function purgeOld(tenantId: string, userId: string, retentionDays: number | null): Promise<void> {
  if (retentionDays === null) return;
  const q = pgClient();
  const old = await q<{ id: string }[]>`
    SELECT id FROM ai_sessions
     WHERE tenant_id = ${tenantId} AND user_id = ${userId} AND NOT pinned
       AND last_activity_at < now() - make_interval(days => ${retentionDays})
       AND EXISTS (SELECT 1 FROM ai_messages m WHERE m.session_id = ai_sessions.id)
     LIMIT 50`;
  for (const { id } of old) {
    await q.begin(async (tx) => {
      await tx`UPDATE ai_sessions SET archived_at = coalesce(archived_at, now()), title = 'Removed after the keep period' WHERE id = ${id}`;
      await tx`DELETE FROM ai_feedback WHERE message_id IN (SELECT m.id FROM ai_messages m WHERE m.session_id = ${id})`;
      await tx`DELETE FROM ai_messages WHERE session_id = ${id}`;
    });
  }
}

export async function getAiPanel(input?: { archived?: boolean }): Promise<Result<AiPanelState>> {
  try {
    const { userId, tenantId } = await me();
    const access = await getMyAccess();
    const canUse = Boolean(access?.allows('ai.assistant.use', 'write'));
    return await withTenantContext(tenantId, async () => {
      const state = await loadAiState(tenantId);
      const reason = askBlock(state, { canUse });
      await purgeOld(tenantId, userId, state.settings.retentionDays).catch((e) => console.error('[ai] purge', e));
      const rows = await pgClient()<Record<string, unknown>[]>`
        SELECT id, title, pinned, archived_at, last_activity_at FROM ai_sessions
         WHERE tenant_id = ${tenantId} AND user_id = ${userId} AND kind = 'chat'
           AND ${input?.archived ? pgClient()`archived_at IS NOT NULL AND EXISTS (SELECT 1 FROM ai_messages m WHERE m.session_id = ai_sessions.id)` : pgClient()`archived_at IS NULL`}
         ORDER BY pinned DESC, last_activity_at DESC LIMIT 100`;
      const [deep] = await pgClient()<{ n: number }[]>`
        SELECT count(*)::int AS n FROM platform_ai_settings s WHERE s.id = 1 AND jsonb_array_length(coalesce(s.roles -> 'deep', '[]'::jsonb)) > 0`;
      return {
        ok: true as const,
        blocked: reason ? { reason, message: AI_BLOCK_MESSAGE[reason] } : null,
        budget: { state: state.budget, usedLkr: state.usedLkr, limitLkr: state.limitLkr, monthLabel: aiMonthLabel(state.month) },
        sessions: rows.map(rowToSession),
        canThinkHarder: Number(deep?.n ?? 0) > 0 || Boolean(state.settings.roles.deep?.length),
      };
    });
  } catch (e) {
    console.error('[ai] panel', e);
    return { ok: false, error: 'Could not open the AI panel. Try again.' };
  }
}

export async function getAiSession(id: string): Promise<Result<{ session: AiSessionRow; items: AiViewItem[]; running: boolean }>> {
  if (!UUID.test(id)) return { ok: false, error: 'That chat was not found.' };
  try {
    const { userId, tenantId } = await me();
    const found = await withTenantContext(tenantId, async () => {
      const [row] = await pgClient()<Record<string, unknown>[]>`
        SELECT id, title, pinned, archived_at, last_activity_at,
               EXISTS (SELECT 1 FROM ai_runs r WHERE r.session_id = ai_sessions.id AND r.status = 'running'
                        AND r.started_at > now() - interval '10 minutes') AS running
          FROM ai_sessions WHERE id = ${id} AND tenant_id = ${tenantId} AND user_id = ${userId}`;
      return row;
    });
    if (!found) return { ok: false, error: 'That chat was not found.' };
    const stored = await sessionMessages(tenantId, id);
    return { ok: true, session: rowToSession(found), items: toView(stored), running: Boolean(found.running) };
  } catch (e) {
    console.error('[ai] session', e);
    return { ok: false, error: 'Could not open that chat.' };
  }
}

async function ownSession(id: string, change: (tenantId: string, q: ReturnType<typeof pgClient>) => Promise<unknown>): Promise<Result> {
  if (!UUID.test(id)) return { ok: false, error: 'That chat was not found.' };
  try {
    const { userId, tenantId } = await me();
    return await withTenantContext(tenantId, async () => {
      const q = pgClient();
      const [row] = await q<{ id: string }[]>`SELECT id FROM ai_sessions WHERE id = ${id} AND tenant_id = ${tenantId} AND user_id = ${userId}`;
      if (!row) return { ok: false as const, error: 'That chat was not found.' };
      await change(tenantId, q);
      return { ok: true as const };
    });
  } catch (e) {
    console.error('[ai] session change', e);
    return { ok: false, error: 'Could not change that chat.' };
  }
}

export async function renameAiSession(id: string, title: string): Promise<Result> {
  const clean = title.replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!clean) return { ok: false, error: 'Give the chat a name.' };
  return ownSession(id, (_t, q) => q`UPDATE ai_sessions SET title = ${clean} WHERE id = ${id}`);
}

export async function pinAiSession(id: string, pinned: boolean): Promise<Result> {
  return ownSession(id, (_t, q) => q`UPDATE ai_sessions SET pinned = ${pinned} WHERE id = ${id}`);
}

/** Archive hides a chat from the history; it can be restored until the keep period removes it. */
export async function archiveAiSession(id: string): Promise<Result> {
  return ownSession(id, (_t, q) => q`UPDATE ai_sessions SET archived_at = now(), pinned = false WHERE id = ${id}`);
}

export async function restoreAiSession(id: string): Promise<Result> {
  return ownSession(id, (_t, q) => q`UPDATE ai_sessions SET archived_at = NULL, last_activity_at = now() WHERE id = ${id}`);
}

export async function sendAiFeedback(input: { messageId: string; rating: 1 | -1; reason?: string }): Promise<Result> {
  if (!UUID.test(input.messageId) || (input.rating !== 1 && input.rating !== -1)) return { ok: false, error: 'Could not save that.' };
  try {
    const { userId, tenantId } = await me();
    return await withTenantContext(tenantId, async () => {
      const q = pgClient();
      const [msg] = await q<{ id: string }[]>`
        SELECT m.id FROM ai_messages m JOIN ai_sessions s ON s.id = m.session_id
         WHERE m.id = ${input.messageId} AND m.role = 'assistant' AND s.user_id = ${userId} AND s.tenant_id = ${tenantId}`;
      if (!msg) return { ok: false as const, error: 'That answer was not found.' };
      await q`INSERT INTO ai_feedback (tenant_id, message_id, user_id, rating, reason)
              VALUES (${tenantId}, ${input.messageId}, ${userId}, ${input.rating}, ${input.reason?.trim().slice(0, 500) || null})`;
      return { ok: true as const };
    });
  } catch (e) {
    console.error('[ai] feedback', e);
    return { ok: false, error: 'Could not save that.' };
  }
}
