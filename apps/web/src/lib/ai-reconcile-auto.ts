import 'server-only';

/** Starts the reconciliation agent after a statement import, when the company turned that on (Company → AI Settings). */
import { requireTenantContext } from '@bookone/auth';
import { withTenantContext } from '@bookone/db';
import { getMyAccess } from '@/lib/access';
import { startReconcile } from '@/lib/ai-reconcile';
import { loadAiState } from '@/lib/ai-runtime';

export async function startReconcileAfterImport(sessionId: string): Promise<void> {
  const user = await requireTenantContext();
  const state = await withTenantContext(user.tenantId, () => loadAiState(user.tenantId));
  if (!state.settings.reconcileAfterImport) return;
  const access = await getMyAccess();
  const canRun = Boolean(access?.allows('ai.reconcile.run', 'write') && access.allows('accounting.reconciliation.write', 'write'));
  const r = await startReconcile({ tenantId: user.tenantId, userId: user.id, sessionId, canRun, trigger: 'import' });
  if (!r.ok && r.status >= 500) console.error('[ai-reconcile] after import', r.error);
}
