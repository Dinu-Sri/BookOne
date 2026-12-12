'use server';

/**
 * Company → AI Settings (docs/AI_AGENTS_DESIGN.md section 12): the company's AI switch and Ask the books switch, how long
 * chats are kept, a lower monthly limit if the owner wants one, and the model for each role from the models BookOne
 * approved for it. Choosing a model outside Anthropic asks for the data notice first (section 8.4). Guard G24 keeps a role
 * on approved models only, whatever this screen sends.
 */
import { revalidatePath } from 'next/cache';
import { requireTenantContext } from '@bookone/auth';
import { pgClient, withTenantContext } from '@bookone/db';
import { ROLES, type Role } from '@bookone/ai';
import { assertPermission } from '@/lib/access';
import { aiMonthLabel } from '@/lib/ai-budget';
import { asRoles, type ModelRow, type ProviderRow } from '@/lib/ai-catalog';
import { loadAiState } from '@/lib/ai-runtime';
import { userMessageForError } from '@/lib/coreguard-errors';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

/** Roles a company may choose: answers, short jobs, "think harder" and (Release B) the reconciliation agent. */
const COMPANY_ROLES: Role[] = ['main', 'light', 'deep', 'reconcile'];
const RETENTION = [30, 90, 365] as const;

export type CompanyAiModel = { id: string; name: string; provider: string; providerName: string; dataLocation: string; retentionNote: string };

export type CompanyAiView = {
  enabled: boolean;
  askBooksEnabled: boolean;
  reconcileEnabled: boolean;
  reconcileAfterImport: boolean;
  reconcileShadow: boolean;
  /** Days, or null to keep chats. */
  retentionDays: number | null;
  ownerBudgetLkr: number | null;
  /** The limit BookOne set for this company (its own figure or its plan's); the owner may only go lower. */
  platformLimitLkr: number;
  limitLkr: number;
  usedLkr: number;
  monthLabel: string;
  usage: { agent: string; calls: number; costLkr: number }[];
  /** For each role: the models approved for it, the platform's default list and the company's own list (empty = default). */
  roles: { role: Role; options: CompanyAiModel[]; defaults: string[]; chosen: string[] }[];
  providerNoticeAt: string | null;
  platformEnabled: boolean;
};

export async function getCompanyAi(): Promise<CompanyAiView> {
  await assertPermission('company.ai_settings.read', 'read');
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const q = pgClient();
    const state = await loadAiState(user.tenantId);
    const providers = await q<ProviderRow[]>`SELECT * FROM platform_ai_providers`;
    const models = await q<ModelRow[]>`SELECT * FROM platform_ai_models WHERE retired_at IS NULL ORDER BY display_name`;
    const [platform] = await q<{ roles: Record<string, string[]> | null }[]>`SELECT roles FROM platform_ai_settings WHERE id = 1`;
    const usage = await q<{ agent: string; calls: number; cost_lkr: string }[]>`
      SELECT agent, calls, cost_lkr FROM ai_usage_month WHERE tenant_id = ${user.tenantId} AND month = ${state.month} ORDER BY agent`;
    const byProvider = new Map(providers.map((p) => [p.provider, p]));
    const roles = COMPANY_ROLES.map((role) => ({
      role,
      options: models
        .filter((m) => asRoles(m.approved_roles).includes(role) && byProvider.get(m.provider)?.enabled)
        .map((m) => {
          const p = byProvider.get(m.provider)!;
          return { id: m.id, name: m.display_name, provider: m.provider, providerName: p.display_name, dataLocation: p.data_location, retentionNote: p.retention_note };
        }),
      defaults: (platform?.roles?.[role] ?? []).map(String),
      chosen: state.settings.roles[role] ?? [],
    }));
    return {
      enabled: state.settings.enabled,
      askBooksEnabled: state.settings.askBooksEnabled,
      reconcileEnabled: state.settings.reconcileEnabled,
      reconcileAfterImport: state.settings.reconcileAfterImport,
      reconcileShadow: state.settings.reconcileShadow,
      retentionDays: state.settings.retentionDays,
      ownerBudgetLkr: state.settings.ownerBudgetLkr,
      platformLimitLkr: state.platformLimitLkr,
      limitLkr: state.limitLkr,
      usedLkr: state.usedLkr,
      monthLabel: aiMonthLabel(state.month),
      usage: usage.map((u) => ({ agent: u.agent, calls: Number(u.calls), costLkr: Number(u.cost_lkr) })),
      roles,
      providerNoticeAt: state.settings.providerNoticeAt,
      platformEnabled: state.platformEnabled,
    };
  });
}

export async function saveCompanyAi(input: {
  enabled: boolean;
  askBooksEnabled: boolean;
  reconcileEnabled: boolean;
  reconcileAfterImport: boolean;
  reconcileShadow: boolean;
  retentionDays: number | null;
  ownerBudgetLkr: number | null;
  /** Role → the chosen model id, or '' for BookOne's default list. */
  roles: Partial<Record<Role, string>>;
  acceptNotice: boolean;
}): Promise<Result<{ needsNotice?: { providers: string[] } }>> {
  try {
    await assertPermission('company.ai_settings.write', 'write');
    const user = await requireTenantContext();
    if (input.retentionDays !== null && !(RETENTION as readonly number[]).includes(input.retentionDays))
      return { ok: false, error: 'Choose how long chats are kept.' };
    if (input.ownerBudgetLkr !== null && (!Number.isFinite(input.ownerBudgetLkr) || input.ownerBudgetLkr < 0))
      return { ok: false, error: 'Enter the monthly limit in LKR, or leave it empty.' };

    return await withTenantContext(user.tenantId, async () => {
      const q = pgClient();
      const state = await loadAiState(user.tenantId);
      if (input.ownerBudgetLkr !== null && input.ownerBudgetLkr > state.platformLimitLkr)
        return {
          ok: false as const,
          error: `The limit can be at most LKR ${state.platformLimitLkr.toLocaleString('en-LK', { minimumFractionDigits: 2 })}, the amount BookOne set for this company.`,
        };
      const models = await q<(ModelRow & { provider_enabled: boolean; provider_name: string })[]>`
        SELECT m.*, p.enabled AS provider_enabled, p.display_name AS provider_name
          FROM platform_ai_models m JOIN platform_ai_providers p ON p.provider = m.provider WHERE m.retired_at IS NULL`;
      const roles: Partial<Record<Role, string[]>> = {};
      const outside = new Set<string>();
      for (const role of ROLES) {
        const id = input.roles[role];
        if (!id) continue;
        if (!COMPANY_ROLES.includes(role)) return { ok: false as const, error: 'That role cannot be changed here.' };
        const m = models.find((x) => x.id === id);
        if (!m || !asRoles(m.approved_roles).includes(role) || !m.provider_enabled)
          return { ok: false as const, error: 'Choose a model from the list. BookOne may have changed which models are offered; reload the page.' };
        roles[role] = [id];
        if (m.provider !== 'anthropic') outside.add(m.provider_name);
      }
      const noticeNeeded = outside.size > 0 && !state.settings.providerNoticeAt;
      if (noticeNeeded && !input.acceptNotice) return { ok: true as const, needsNotice: { providers: [...outside] } };

      const budget = input.ownerBudgetLkr === null ? null : Math.round(input.ownerBudgetLkr * 100) / 100;
      await q`
        INSERT INTO ai_settings (tenant_id, enabled, ask_books_enabled, reconcile_enabled, reconcile_after_import, reconcile_shadow,
                                 retention_days, owner_budget_lkr, roles, updated_by, provider_notice_at, provider_notice_by)
        VALUES (${user.tenantId}, ${input.enabled}, ${input.askBooksEnabled}, ${input.reconcileEnabled === true},
                ${input.reconcileEnabled === true && input.reconcileAfterImport === true}, ${input.reconcileShadow === true},
                ${input.retentionDays}, ${budget}, ${JSON.stringify(roles)}::jsonb,
                ${user.id}, CASE WHEN ${noticeNeeded} THEN now() END, ${noticeNeeded ? user.id : null})
        ON CONFLICT (tenant_id) DO UPDATE SET
          enabled = EXCLUDED.enabled, ask_books_enabled = EXCLUDED.ask_books_enabled, reconcile_enabled = EXCLUDED.reconcile_enabled,
          reconcile_after_import = EXCLUDED.reconcile_after_import, reconcile_shadow = EXCLUDED.reconcile_shadow,
          retention_days = EXCLUDED.retention_days,
          owner_budget_lkr = EXCLUDED.owner_budget_lkr, roles = EXCLUDED.roles, updated_at = now(), updated_by = EXCLUDED.updated_by,
          provider_notice_at = coalesce(ai_settings.provider_notice_at, EXCLUDED.provider_notice_at),
          provider_notice_by = coalesce(ai_settings.provider_notice_by, EXCLUDED.provider_notice_by)`;
      revalidatePath('/company/ai');
      return { ok: true as const };
    });
  } catch (e) {
    console.error('[ai-settings]', e);
    return { ok: false, error: userMessageForError(e, 'Could not save the AI settings.') };
  }
}
