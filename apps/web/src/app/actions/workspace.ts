'use server';

import { sriLankaMonth } from '@/lib/sri-lanka-day';
import {
  db,
  accounts,
  journalEntries,
  journalLines,
  transactions,
  bankStatementLines,
  periodLocks,
  tenantAccessState,
  withTenantContext,
  eq,
  and,
  isNull,
  desc,
  asc,
  gte,
  lte,
  inArray,
  sql,
} from '@bookone/db';
import {
  composeFinancialStatements,
  composeVatSummary,
  isCashUniverseCode,
  journalDateWindow,
  signedAccountBalance,
  signedCashFlow,
  type BalanceMode,
  type StatementRow,
  type VatReportSummary,
  ACCOUNTING_STANDARDS,
  type AccountingStandard,
} from '@bookone/accounting';
import { requireTenantContext } from '@bookone/auth';
import { columnInScope, currentDimensionScope } from '@/lib/dimension-scope';
import { companyParts, filterConditions, profitLines } from '@/lib/profit-parts';
import { isFiltered, type PartFilter } from '@/lib/report-parts';
import {
  normalizePeriodToken,
  resolvePeriodBounds,
  type PeriodBounds,
} from '@/lib/period-range';

export interface TenantInfo {
  id: string;
  name: string;
  slug: string;
  plan: string;
  /** production | staging — health checks only on staging */
  environment?: string;
  status?: string;
  /** personal | sole_prop | company | pending */
  entityKind?: string;
  capabilityTier?: string | null;
  modules?: {
    sales: boolean;
    purchase: boolean;
    inventory: boolean;
    pos: boolean;
    rental: boolean;
    assets: boolean;
    hr: boolean;
    ai: boolean;
    ecommerce: boolean;
  };
  userEmail?: string;
  userName?: string;
  userFirstName?: string;
  userRole?: string;
  jobTitle?: string;
  platformRole?: 'super_admin' | 'user';
  jobSlug?: string | null;
  accessByLabel?: Record<string, 'none' | 'read' | 'write'>;
  /** The access gate (PARTNER_PROGRAMME_DESIGN.md 6.10): read-only companies can be seen and exported, not changed. */
  accessState?: 'full' | 'read_only' | 'suspended';
  accessReason?: string | null;
  accessNote?: string | null;
  /** Who decided a non-full state: the company's own status (an operator) or its subscription (P0b). */
  accessSource?: 'company' | 'subscription' | null;
  /** BookOne subscription status and, for a trial, when it ends (Settings → Subscription, the trial notice). */
  subscriptionStatus?: string | null;
  trialEndsAt?: string | null;
  /** The Department field of the forms, while the company tracks departments. */
  departments?: import('@/lib/department-words').DepartmentChoices | null;
  /** First screen this job can open; used when a typed URL is denied. */
  landingHref?: string;
  /** A partner's person in the company through an access grant (migration 106): the banner (design 8.3). */
  externalAccess?: { partnerName: string; job: string; endsAt: string } | null;
  /** The company this person was last in, when that access has ended (the session went back to its own company). */
  accessEndedName?: string | null;
  /** BookOne opened the books in an emergency, and this owner or admin has not said they saw it (design 8.6). */
  emergencyNotices?: { id: string; at: string; endsAt: string; reason: string }[];
  /** Document Inbox is hidden until the company AgentBridge flag is on. */
  agentBridgeEnabled?: boolean;
  /** The header's AI button: AI on for the platform and the company, the AI module on, and this job may use the assistant. */
  aiAssistant?: boolean;
  timezone?: string;
  baseCurrency?: string;
  /** The accounting standard the company chose (Company → Accounting standard). */
  accountingStandard?: AccountingStandard;
}

export interface AccountBalance {
  id: string;
  code: string;
  name: string;
  type: string;
  normalSide: string;
  debit: number;
  credit: number;
  /** Assets/expenses: debit−credit. Liabilities/equity/revenue: credit−debit (contra revenue is negative). */
  balance: number;
  subtype?: string | null;
  isGroup?: string | null;
  isSystem?: string | null;
  isActive?: string | null;
  liquidity?: string | null;
  controlRole?: string | null;
  parentCode?: string | null;
  version?: number;
  description?: string | null;
  institution?: string | null;
  lastDigits?: string | null;
}

export interface DashboardMetric {
  label: string;
  value: string;
  note: string;
  tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral';
}

export interface DashboardData {
  tenant: TenantInfo;
  user: { id: string; name: string; email: string };
  metrics: DashboardMetric[];
  recentTransactions: {
    id: string;
    date: string;
    party: string;
    description: string;
    direction: string;
    type: string;
    amount: number;
    currency: string;
  }[];
  lowConfidenceCount: number;
  availablePeriods: string[]; // e.g. ["2026-06", "2026-05"]
  /** Encoded period token (all | this_month | YYYY-MM | custom range …) */
  selectedPeriod: string | null;
  periodFrom: string | null;
  periodTo: string | null;
  periodLabel: string;
  cashFlow: {
    moneyIn: number;
    moneyOut: number;
    net: number;
    transactionCount: number;
  };
}

export interface PeriodOptions {
  /** Encoded token for PeriodSelector */
  selected: string | null;
  available: string[];
  from: string | null;
  to: string | null;
  label: string;
}

/** Returns the current tenant + user info for the topbar. */
export async function getTenantInfo(): Promise<TenantInfo> {
  const user = await requireTenantContext();
  const { tenants } = await import('@bookone/db');
  const { normalizeModules } = await import('@/lib/platform-modules');
  // P0b: the billing job (ends trials that are over), and why this company is in its access state. Ending this
  // company's trial happens here first, before its context opens, so the connection below is already read-only.
  const { accessDetailFor, startBillingBackground } = await import('@/lib/platform-billing');
  startBillingBackground();
  const detail = await accessDetailFor(user.tenantId).catch(() => null);
  // requireTenantContext pins then releases the GUC. Re-enter for the tenants
  // row — RLS tenants_isolation needs app.current_tenant_id (BUG-0053 / HTTP-102).
  return withTenantContext(user.tenantId, async () => {
    const [t] = await db()
      .select({
        id: tenants.id,
        name: tenants.name,
        slug: tenants.slug,
        plan: tenants.plan,
        environment: tenants.environment,
        status: tenants.status,
        modules: tenants.modules,
        entityKind: tenants.entityKind,
        capabilityTier: tenants.capabilityTier,
        accessReason: tenants.accessReason,
        accessNote: tenants.accessNote,
      })
      .from(tenants)
      .where(eq(tenants.id, user.tenantId))
      .limit(1);
    if (!t) throw new Error('Tenant not found.');
    // The database's one decision (company status and subscription), as the context opened with it.
    const accessState = await tenantAccessState(user.tenantId);
    const { companyProfiles, statementSettings } = await import('@bookone/db');
    const [profile] = await db()
      .select({
        timezone: companyProfiles.timezone,
        baseCurrency: companyProfiles.baseCurrency,
        standard: statementSettings.standard,
      })
      .from(companyProfiles)
      .leftJoin(statementSettings, eq(statementSettings.tenantId, companyProfiles.tenantId))
      .where(eq(companyProfiles.tenantId, user.tenantId))
      .limit(1);
    const { loadAccessForUser, SCREEN_DEFS, isReadOnlyJob } = await import('@bookone/auth');
    let access = null as Awaited<ReturnType<typeof loadAccessForUser>>;
    try {
      access = await loadAccessForUser(user.id, user.tenantId, user.platformRole);
    } catch {
      access = null;
    }
    const readOnlyJob = isReadOnlyJob({
      primaryTemplateKey: access?.primaryTemplateKey,
      legacyRole: access?.legacyRole,
      jobSlug: access?.jobSlug ?? user.jobSlug,
      accessState,
    });
    const accessByLabel: Record<string, 'none' | 'read' | 'write'> = {};
    for (const screen of SCREEN_DEFS) {
      if (!access) accessByLabel[screen.label] = 'none';
      else if (!readOnlyJob && access.allows(`${screen.keyPrefix}.write`, 'write')) accessByLabel[screen.label] = 'write';
      else if (access.allows(`${screen.keyPrefix}.read`, 'read')) accessByLabel[screen.label] = 'read';
      else accessByLabel[screen.label] = 'none';
    }
    accessByLabel.Documentation = 'read';
    const { NAV_ACCESS_ALIASES } = await import('@/lib/nav-access-aliases');
    for (const [label, from] of Object.entries(NAV_ACCESS_ALIASES)) accessByLabel[label] = accessByLabel[from] ?? 'none';
    accessByLabel.AgentBridge = accessByLabel['Purchase Settings'] ?? 'none';
    // BookOne subscription (P0b): owners and admins see it; it is BookOne's record, so read only.
    accessByLabel.Subscription = user.role === 'owner' || user.role === 'admin' || user.platformRole === 'super_admin' ? 'read' : 'none';
    // Company → Access (who can see the books, migration 106): the people who manage the team. A partner's person in the
    // books never sees it, its subscription or its AI credit purchases (design 8.7).
    accessByLabel.Access = access?.allows('team.people.write', 'write') ? 'write' : access?.allows('team.people.read', 'read') ? 'read' : 'none';
    // Company → Support partner (migration 107): the same people.
    accessByLabel['Support partner'] = accessByLabel.Access;
    // Services (partner marketplace, migration 120): everyone of the company, once BookOne opened it and until an owner hides it.
    const { servicesShown } = await import('@/lib/marketplace');
    accessByLabel['Find a service'] = accessByLabel['Service orders'] = !user.externalGrantId && (await servicesShown(user.tenantId)) ? 'read' : 'none';
    if (user.externalGrantId) {
      accessByLabel['Support partner'] = 'none';
      accessByLabel.Subscription = 'none';
      accessByLabel.Access = 'none';
    }
    if (accessByLabel.AgentBridge === 'none' && (accessByLabel['Document Inbox'] ?? 'none') !== 'none') {
      accessByLabel.AgentBridge = 'read';
    }
    const { landingHrefForAccess } = await import('@/lib/access');
    const { CONTROL_ROOM_NAV_LABELS } = await import('@/lib/nav-visibility');
    if (user.platformRole === 'super_admin') {
      for (const label of CONTROL_ROOM_NAV_LABELS) accessByLabel[label] = 'write';
    }
    const modules = normalizeModules(t.modules, t.plan);
    const aiAssistant =
      accessState === 'full' &&
      modules.ai &&
      Boolean(access?.allows('ai.assistant.use', 'write')) && (await loadAiSwitches(user.tenantId));
    return {
      ...t,
      environment: t.environment ?? 'production',
      status: t.status ?? 'active',
      entityKind: t.entityKind ?? 'company',
      capabilityTier: t.capabilityTier ?? null,
      modules,
      userEmail: user.email,
      userName: user.name,
      userFirstName: firstNameFrom(user.name, user.email),
      userRole: user.role,
      jobTitle: jobTitleFrom(access?.jobName, access?.jobSlug ?? user.jobSlug, user.role),
      platformRole: user.platformRole,
      jobSlug: user.jobSlug,
      accessByLabel,
      accessState,
      accessReason: accessState === 'full' ? null : (detail ? detail.reason : (t.accessReason ?? null)),
      accessNote: accessState === 'full' ? null : (detail ? detail.note : (t.accessNote ?? null)),
      accessSource: accessState === 'full' ? null : (detail?.source ?? 'company'),
      subscriptionStatus: detail?.subscriptionStatus ?? null,
      trialEndsAt: detail?.trialEndsAt ?? null,
      landingHref: landingHrefForAccess(access),
      agentBridgeEnabled: await loadAgentBridgeEnabled(user.tenantId),
      aiAssistant,
      departments: await (await import('@/lib/departments')).departmentChoices(user.tenantId, user.id),
      timezone: profile?.timezone || 'Asia/Colombo',
      baseCurrency: profile?.baseCurrency || 'LKR',
      accountingStandard: ACCOUNTING_STANDARDS.find((s) => s === profile?.standard) ?? 'slfrs_sme',
      externalAccess: user.externalGrantId ? await loadExternalAccess(user.externalGrantId, user.tenantId, user.id) : null,
      emergencyNotices: accessByLabel.Access === 'write' ? await loadEmergencyNotices(user.tenantId, user.id) : [],
      accessEndedName: user.externalGrantId ? null : await loadEndedAccess(user.id, user.accessEndedTenantId ?? null),
    };
  });
}

async function loadEmergencyNotices(tenantId: string, userId: string) {
  const { emergencyNotices } = await import('@/lib/emergency-access');
  return emergencyNotices(tenantId, userId).catch(() => []);
}

/** The banner of a partner's person in the company, and the page it opened, in the company's access log. */
async function loadExternalAccess(grantId: string, tenantId: string, userId: string) {
  const { headers } = await import('next/headers');
  const { externalAccessFor } = await import('@/lib/access-grants');
  const h = await headers();
  // A link prefetched in the background is not a page the person opened.
  const path = h.get('next-router-prefetch') ? null : h.get('x-bookone-pathname');
  return externalAccessFor({ grantId, tenantId, userId, path }).catch(() => null);
}

/**
 * The company whose access just ended for this person: the one the session left on this request, else one whose
 * external membership ended in the last 15 minutes (the request that left it may have been a redirect).
 */
async function loadEndedAccess(userId: string, leftTenantId: string | null): Promise<string | null> {
  const { platformSql } = await import('@bookone/db');
  const [row] = await platformSql()`
    SELECT t.name FROM tenants t
     WHERE t.id = ${leftTenantId}
        OR t.id = (SELECT m.tenant_id FROM tenant_memberships m
                    WHERE m.user_id = ${userId} AND m.kind = 'external' AND m.status = 'ended'
                      AND m.voided_at > now() - interval '15 minutes'
                    ORDER BY m.voided_at DESC LIMIT 1)
     LIMIT 1`.catch(() => []);
  return row ? String(row.name) : null;
}

/** Platform AI switch and the company's AI and Ask the books switches (migration 087). A company with no settings row has them on. */
async function loadAiSwitches(tenantId: string): Promise<boolean> {
  try {
    const rows = await db().execute(sql`
      SELECT coalesce((SELECT enabled FROM platform_ai_settings WHERE id = 1), false)
         AND coalesce((SELECT enabled AND ask_books_enabled FROM ai_settings WHERE tenant_id = ${tenantId}), true) AS on`);
    const first = (rows as unknown as { on: boolean }[])[0];
    return Boolean(first?.on);
  } catch {
    return false;
  }
}

async function loadAgentBridgeEnabled(tenantId: string): Promise<boolean> {
  try {
    const { agentBridgeSettings } = await import('@bookone/db');
    const [row] = await db()
      .select({ enabled: agentBridgeSettings.enabled })
      .from(agentBridgeSettings)
      .where(eq(agentBridgeSettings.tenantId, tenantId))
      .limit(1);
    return row?.enabled === '1';
  } catch {
    return false;
  }
}

/**
 * Computes the current account balances for the tenant by aggregating
 * signed journal line amounts. Uses each account's normalSide to determine
 * whether debits or credits increase the balance.
 */
async function computeAccountBalances(
  tenantId: string,
  period?: string | null,
  mode: BalanceMode = 'period',
): Promise<AccountBalance[]> {
  const bounds = resolvePeriodBounds(period ?? 'all');
  const window = journalDateWindow(bounds, mode);
  return withTenantContext(tenantId, async () => {
    const journalJoinConditions = [
      eq(journalEntries.id, journalLines.journalEntryId),
      isNull(journalEntries.voidedAt),
    ];
    if (window.from) {
      journalJoinConditions.push(gte(journalEntries.entryDate, window.from));
    }
    if (window.to) {
      journalJoinConditions.push(lte(journalEntries.entryDate, window.to));
    }

    // Sum debits - credits per account, then adjust for normalSide.
    const rows = await db()
      .select({
        id: accounts.id,
        code: accounts.code,
        name: accounts.name,
        type: accounts.type,
        normalSide: accounts.normalSide,
        subtype: accounts.subtype,
        isGroup: accounts.isGroup,
        isSystem: accounts.isSystem,
        isActive: accounts.isActive,
        liquidity: accounts.liquidity,
        controlRole: accounts.controlRole,
        parentCode: accounts.parentCode,
        version: accounts.version,
        description: accounts.description,
        institution: accounts.institution,
        lastDigits: accounts.lastDigits,
        debitTotal: sql<string>`COALESCE(SUM(CASE WHEN ${journalEntries.id} IS NOT NULL AND ${journalLines.side} = 'debit' THEN ${journalLines.amount}::numeric ELSE 0 END), 0)`,
        creditTotal: sql<string>`COALESCE(SUM(CASE WHEN ${journalEntries.id} IS NOT NULL AND ${journalLines.side} = 'credit' THEN ${journalLines.amount}::numeric ELSE 0 END), 0)`,
      })
      .from(accounts)
      .leftJoin(journalLines, and(eq(journalLines.accountId, accounts.id), isNull(journalLines.voidedAt)))
      .leftJoin(journalEntries, and(...journalJoinConditions))
      .where(and(eq(accounts.tenantId, tenantId), isNull(accounts.voidedAt)))
      .groupBy(accounts.id);

    return rows.map((r) => {
      const debit = parseFloat(r.debitTotal);
      const credit = parseFloat(r.creditTotal);
      return {
        id: r.id,
        code: r.code,
        name: r.name,
        type: r.type,
        normalSide: r.normalSide,
        subtype: r.subtype,
        isGroup: r.isGroup,
        isSystem: r.isSystem,
        isActive: r.isActive,
        liquidity: r.liquidity,
        controlRole: r.controlRole,
        parentCode: r.parentCode,
        version: r.version ?? 1,
        description: r.description,
        institution: r.institution,
        lastDigits: r.lastDigits,
        debit: Number.isFinite(debit) ? debit : 0,
        credit: Number.isFinite(credit) ? credit : 0,
        balance: signedAccountBalance(r.type, debit, credit),
      };
    });
  });
}

function firstNameFrom(fullName: string | undefined, email: string | undefined): string {
  const trimmed = (fullName ?? '').trim();
  if (trimmed) return trimmed.split(/\s+/)[0]!;
  const local = (email ?? '').split('@')[0]?.trim();
  return local || 'User';
}

function jobTitleFrom(jobName: string | null | undefined, jobSlug: string | null | undefined, role: string | undefined): string {
  const named = (jobName ?? '').trim();
  if (named) return named;
  const raw = (jobSlug || role || '').trim();
  if (!raw) return 'Member';
  return raw.replace(/[_-]+/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

async function cashFlowForPeriod(
  tenantId: string,
  bounds: PeriodBounds,
): Promise<{ moneyIn: number; moneyOut: number; net: number; lineCount: number }> {
  const conditions = [
    eq(journalLines.tenantId, tenantId),
    isNull(journalLines.voidedAt),
    isNull(journalEntries.voidedAt),
    isNull(accounts.voidedAt),
  ];
  if (bounds.from && bounds.to) {
    conditions.push(gte(journalEntries.entryDate, bounds.from));
    conditions.push(lte(journalEntries.entryDate, bounds.to));
  }
  const scope = await currentDimensionScope();
  const loc = columnInScope(journalLines.locationId, scope.locationIds);
  const brand = columnInScope(journalLines.brandId, scope.brandIds);
  if (loc) conditions.push(loc);
  if (brand) conditions.push(brand);

  const rows = await db()
    .select({
      accountCode: accounts.code,
      side: journalLines.side,
      amount: journalLines.amount,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.journalEntryId))
    .innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(...conditions));

  return signedCashFlow(rows);
}

function formatLKR(value: number, compact = false): string {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (compact && abs >= 1_000_000) return `${sign}LKR ${(abs / 1_000_000).toFixed(2)}M`;
  if (compact && abs >= 1_000) return `${sign}LKR ${(abs / 1_000).toFixed(1)}K`;
  return `${sign}LKR ${abs.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

function currentPeriod(): string {
  return sriLankaMonth();
}

/** @deprecated prefer resolvePeriodBounds — kept for month-only callers */
function normalizePeriod(period?: string): string | null {
  if (!period || period === 'all') return null;
  return /^\d{4}-\d{2}$/.test(period) ? period : null;
}

/**
 * Canonical period token for UI + filters.
 * `all` → selected token "all"; missing → this_month for dashboards.
 * (Not exported — file is 'use server'; only async actions may export.)
 */
function selectedPeriodFromInput(period?: string | null): string {
  if (!period) return 'this_month';
  return normalizePeriodToken(period);
}

function periodBoundsFromInput(period?: string | null): PeriodBounds {
  return resolvePeriodBounds(selectedPeriodFromInput(period));
}

async function collectAvailablePeriods(tenantId: string, selectedToken: string): Promise<string[]> {
  const monthRows = await db()
    .select({ date: transactions.date })
    .from(transactions)
    .where(and(eq(transactions.tenantId, tenantId), isNull(transactions.voidedAt)));

  const periodSet = new Set<string>([currentPeriod()]);
  if (/^\d{4}-\d{2}$/.test(selectedToken)) periodSet.add(selectedToken);
  for (const r of monthRows) {
    if (r.date && /^\d{4}-\d{2}/.test(r.date)) {
      periodSet.add(r.date.slice(0, 7));
    }
  }

  return Array.from(periodSet).sort().reverse();
}

export async function getPeriodOptions(period?: string): Promise<PeriodOptions> {
  const user = await requireTenantContext();
  const selected = selectedPeriodFromInput(period);
  const bounds = resolvePeriodBounds(selected);
  return withTenantContext(user.tenantId, async () => ({
    selected,
    available: await collectAvailablePeriods(user.tenantId, selected),
    from: bounds.from,
    to: bounds.to,
    label: bounds.label,
  }));
}

export async function getDashboardData(period?: string): Promise<DashboardData> {
  const user = await requireTenantContext();
  const tenant = await getTenantInfo();
  const selectedPeriod = selectedPeriodFromInput(period);
  const bounds = resolvePeriodBounds(selectedPeriod);

  return withTenantContext(user.tenantId, async () => {
    const periodBalances = await computeAccountBalances(user.tenantId, selectedPeriod, 'period');
    const asOfBalances = await computeAccountBalances(user.tenantId, selectedPeriod, 'asOf');

    const find = (code: string) => asOfBalances.find((b) => b.code === code)?.balance ?? 0;

    const cash = find('1000') + find('1100') + find('1200'); // Cash on Hand + Bank + Card Clearing
    const receivable = find('1300');
    const payable = find('2100');
    const revenue = periodBalances
      .filter((b) => b.type === 'revenue')
      .reduce((sum, b) => sum + b.balance, 0);
    const expense = periodBalances
      .filter((b) => b.type === 'expense')
      .reduce((sum, b) => sum + b.balance, 0);
    const net = revenue - expense;

    const metrics: DashboardMetric[] = [
      {
        label: 'Net position',
        value: formatLKR(net, true),
        note: net >= 0 ? 'Revenue exceeds expenses' : 'Expenses exceed revenue',
        tone: net >= 0 ? 'success' : 'danger',
      },
      {
        label: 'Cash available',
        value: formatLKR(cash, true),
        note: 'Cash on hand + bank + card',
        tone: 'neutral',
      },
      {
        label: 'Receivables',
        value: formatLKR(receivable, true),
        note: 'Open customer balances',
        tone: receivable > 0 ? 'warning' : 'neutral',
      },
      {
        label: 'Payables',
        value: formatLKR(payable, true),
        note: 'Supplier balances owed',
        tone: payable > 0 ? 'info' : 'neutral',
      },
    ];

    // Recent transactions (last 10) — universal period bounds
    const transactionConditions = [eq(transactions.tenantId, user.tenantId), isNull(transactions.voidedAt)];
    if (bounds.from && bounds.to) {
      transactionConditions.push(gte(transactions.date, bounds.from));
      transactionConditions.push(lte(transactions.date, bounds.to));
    }
    const dashScope = await currentDimensionScope();
    const dashLoc = columnInScope(transactions.locationId, dashScope.locationIds);
    const dashBrand = columnInScope(transactions.brandId, dashScope.brandIds);
    if (dashLoc) transactionConditions.push(dashLoc);
    if (dashBrand) transactionConditions.push(dashBrand);

    const cashMovement = await cashFlowForPeriod(user.tenantId, bounds);
    const moneyIn = cashMovement.moneyIn;
    const moneyOut = cashMovement.moneyOut;
    const netCashFlow = cashMovement.net;

    const recent = await db()
      .select({
        id: transactions.id,
        date: transactions.date,
        party: transactions.party,
        description: transactions.description,
        direction: transactions.direction,
        type: transactions.accountingType,
        amount: transactions.amount,
        currency: transactions.currency,
      })
      .from(transactions)
      .where(and(...transactionConditions))
      .orderBy(desc(transactions.createdAt))
      .limit(10);

    // Count low-confidence categories needing review
    const lowConfidenceConditions = [
      eq(transactions.tenantId, user.tenantId),
      isNull(transactions.voidedAt),
      sql`${transactions.categoryConfidence} IS NOT NULL AND ${transactions.categoryConfidence}::numeric < 0.7`,
    ];
    if (bounds.from && bounds.to) {
      lowConfidenceConditions.push(gte(transactions.date, bounds.from));
      lowConfidenceConditions.push(lte(transactions.date, bounds.to));
    }

    const [{ count: lowConfidenceCount }] = await db()
      .select({ count: sql<number>`COUNT(*)` })
      .from(transactions)
      .where(and(...lowConfidenceConditions));

    const availablePeriods = await collectAvailablePeriods(user.tenantId, selectedPeriod);

    metrics.splice(1, 0, {
      label: 'Net cash flow',
      value: formatLKR(netCashFlow, true),
      note: `${cashMovement.lineCount} cash movements in view`,
      tone: netCashFlow >= 0 ? 'success' : 'danger',
    });
    metrics.push(
      {
        label: 'Money in',
        value: formatLKR(moneyIn, true),
        note: 'Cash received in this view',
        tone: 'success',
      },
      {
        label: 'Money out',
        value: formatLKR(moneyOut, true),
        note: 'Cash paid out in this view',
        tone: moneyOut > 0 ? 'warning' : 'neutral',
      },
    );

    return {
      tenant,
      user: { id: user.id, name: user.name ?? user.email, email: user.email },
      metrics,
      recentTransactions: recent.map((r) => ({
        id: r.id,
        date: r.date,
        party: r.party,
        description: r.description,
        direction: r.direction,
        type: r.type,
        amount: parseFloat(r.amount),
        currency: r.currency,
      })),
      lowConfidenceCount: Number(lowConfidenceCount) || 0,
      availablePeriods,
      selectedPeriod,
      periodFrom: bounds.from,
      periodTo: bounds.to,
      periodLabel: bounds.label,
      cashFlow: {
        moneyIn,
        moneyOut,
        net: netCashFlow,
        transactionCount: cashMovement.lineCount,
      },
    };
  });
}

export interface TransactionRow {
  id: string;
  date: string;
  party: string;
  description: string;
  direction: string;
  accountingType: string;
  amount: number;
  currency: string;
  categoryName: string | null;
  categoryConfidence: number | null;
  categorySource: string | null;
  receiptRef: string | null;
  paymentAccountCode: string;
  paymentAccountName: string;
  reconciliationStatus: string | null;
  reconciliationLineId: string | null;
  isPeriodLocked: boolean;
  reversedByTransactionId: string | null;
  reversesTransactionId: string | null;
}

export interface TransactionFilters {
  period?: string;
  q?: string;
  confidence?: 'low' | 'all';
  receipt?: 'missing' | 'attached' | 'all';
  reconciliation?: 'reconciled' | 'unreconciled' | 'all';
  account?: string;
  party?: string;
}

function filtersFromInput(input?: string | TransactionFilters): TransactionFilters {
  return typeof input === 'string' ? { period: input } : input ?? {};
}

export async function isPeriodLocked(tenantId: string, period: string): Promise<boolean> {
  return withTenantContext(tenantId, async () => {
    const [lock] = await db()
      .select({ id: periodLocks.id })
      .from(periodLocks)
      .where(
        and(
          eq(periodLocks.tenantId, tenantId),
          eq(periodLocks.period, period),
          eq(periodLocks.status, 'locked'),
          isNull(periodLocks.voidedAt),
        ),
      )
      .limit(1);
    return Boolean(lock);
  });
}

export async function listTransactions(input?: string | TransactionFilters): Promise<TransactionRow[]> {
  const user = await requireTenantContext();
  const filters = filtersFromInput(input);
  const selectedPeriod = selectedPeriodFromInput(filters.period);
  const bounds = resolvePeriodBounds(selectedPeriod);
  return withTenantContext(user.tenantId, async () => {
    const conditions = [eq(transactions.tenantId, user.tenantId), isNull(transactions.voidedAt)];
    if (bounds.from && bounds.to) {
      conditions.push(gte(transactions.date, bounds.from));
      conditions.push(lte(transactions.date, bounds.to));
    }
    const scope = await currentDimensionScope();
    const locScope = columnInScope(transactions.locationId, scope.locationIds);
    const brandScope = columnInScope(transactions.brandId, scope.brandIds);
    if (locScope) conditions.push(locScope);
    if (brandScope) conditions.push(brandScope);
    const rows = await db()
      .select({
        id: transactions.id,
        date: transactions.date,
        party: transactions.party,
        description: transactions.description,
        direction: transactions.direction,
        accountingType: transactions.accountingType,
        amount: transactions.amount,
        currency: transactions.currency,
        categoryName: transactions.categoryName,
        categoryConfidence: transactions.categoryConfidence,
        categorySource: transactions.categorySource,
        receiptRef: transactions.receiptRef,
        paymentAccountCode: accounts.code,
        paymentAccountName: accounts.name,
        reversedByTransactionId: transactions.reversedByTransactionId,
        reversesTransactionId: transactions.reversesTransactionId,
      })
      .from(transactions)
      .leftJoin(accounts, eq(accounts.id, transactions.paymentAccountId))
      .where(and(...conditions))
      .orderBy(desc(transactions.date), desc(transactions.createdAt));
    const transactionIds = rows.map((r) => r.id);
    const reconciliationRows =
      transactionIds.length === 0
        ? []
        : await db()
            .select({
              id: bankStatementLines.id,
              matchedTransactionId: bankStatementLines.matchedTransactionId,
              status: bankStatementLines.status,
            })
            .from(bankStatementLines)
            .where(
              and(
                eq(bankStatementLines.tenantId, user.tenantId),
                isNull(bankStatementLines.voidedAt),
                inArray(bankStatementLines.matchedTransactionId, transactionIds),
              ),
            );
    const reconciliationByTx = new Map<string, { id: string; status: string }>();
    for (const row of reconciliationRows) {
      if (row.matchedTransactionId) {
        reconciliationByTx.set(row.matchedTransactionId, { id: row.id, status: row.status });
      }
    }

    const lockRows = await db()
      .select({ period: periodLocks.period })
      .from(periodLocks)
      .where(
        and(
          eq(periodLocks.tenantId, user.tenantId),
          eq(periodLocks.status, 'locked'),
          isNull(periodLocks.voidedAt),
        ),
      );
    const lockedPeriods = new Set(lockRows.map((row) => row.period));

    const mapped = rows.map((r) => {
      const reconciliation = reconciliationByTx.get(r.id);
      return {
      id: r.id,
      date: r.date,
      party: r.party,
      description: r.description,
      direction: r.direction,
      accountingType: r.accountingType,
      amount: parseFloat(r.amount),
      currency: r.currency,
      categoryName: r.categoryName,
      categoryConfidence: r.categoryConfidence ? parseFloat(r.categoryConfidence) : null,
      categorySource: r.categorySource,
      receiptRef: r.receiptRef,
      paymentAccountCode: r.paymentAccountCode ?? '',
      paymentAccountName: r.paymentAccountName ?? '',
      reconciliationStatus: reconciliation?.status ?? null,
      reconciliationLineId: reconciliation?.id ?? null,
      isPeriodLocked: lockedPeriods.has(r.date.slice(0, 7)),
      reversedByTransactionId: r.reversedByTransactionId,
      reversesTransactionId: r.reversesTransactionId,
      };
    });

    return mapped.filter((tx) => {
      const q = filters.q?.trim().toLowerCase();
      if (q && !`${tx.party} ${tx.description} ${tx.categoryName ?? ''}`.toLowerCase().includes(q)) return false;
      if (filters.party?.trim() && !tx.party.toLowerCase().includes(filters.party.trim().toLowerCase())) return false;
      if (filters.account?.trim() && tx.paymentAccountCode !== filters.account.trim()) return false;
      if (filters.confidence === 'low' && (tx.categoryConfidence == null || tx.categoryConfidence >= 0.7)) return false;
      if (filters.receipt === 'missing' && tx.receiptRef) return false;
      if (filters.receipt === 'attached' && !tx.receiptRef) return false;
      if (filters.reconciliation === 'reconciled' && !tx.reconciliationStatus) return false;
      if (filters.reconciliation === 'unreconciled' && tx.reconciliationStatus) return false;
      return true;
    });
  });
}

export interface JournalEntryRow {
  id: string;
  transactionId: string;
  memo: string;
  entryDate: string;
  date: string;
  party: string;
  description: string;
  direction: string;
  accountingType: string;
  amount: number;
  currency: string;
  invoiceRef: string | null;
  /** A general journal entry that has no reversal yet. */
  canReverse: boolean;
  lines: {
    id: string;
    accountCode: string;
    accountName: string;
    side: 'debit' | 'credit';
    amount: number;
    memo: string | null;
  }[];
}

/** `only`: entries with income or expense of that location, brand or department (docs/DEPARTMENTS_DESIGN.md DP2). */
export async function listJournalEntries(period?: string, only?: PartFilter): Promise<JournalEntryRow[]> {
  const user = await requireTenantContext();
  const selectedPeriod = selectedPeriodFromInput(period);
  const bounds = resolvePeriodBounds(selectedPeriod);
  return withTenantContext(user.tenantId, async () => {
    const conditions = [eq(journalEntries.tenantId, user.tenantId), isNull(journalEntries.voidedAt)];
    if (bounds.from && bounds.to) {
      conditions.push(gte(journalEntries.entryDate, bounds.from));
      conditions.push(lte(journalEntries.entryDate, bounds.to));
    }
    if (only && isFiltered(only)) {
      const parts = await companyParts(user.tenantId, await currentDimensionScope());
      const match = sql.join(filterConditions(only, parts.parentOf), sql` AND `);
      conditions.push(sql`${journalEntries.id} IN (SELECT p.journal_entry_id FROM (${profitLines(user.tenantId)}) p WHERE ${match})`);
    }
    const entries = await db()
      .select({
        id: journalEntries.id,
        transactionId: journalEntries.transactionId,
        memo: journalEntries.memo,
        entryDate: journalEntries.entryDate,
        txDate: transactions.date,
        party: transactions.party,
        description: transactions.description,
        direction: transactions.direction,
        accountingType: transactions.accountingType,
        amount: transactions.amount,
        currency: transactions.currency,
        invoiceRef: transactions.invoiceRef,
        sourceKind: transactions.sourceKind,
        reversedBy: transactions.reversedByTransactionId,
        reverses: transactions.reversesTransactionId,
      })
      .from(journalEntries)
      .innerJoin(transactions, eq(transactions.id, journalEntries.transactionId))
      .where(and(...conditions))
      .orderBy(desc(journalEntries.entryDate), desc(journalEntries.createdAt));

    // Fetch all lines for these entries in one go
    const entryIds = entries.map((e) => e.id);
    const lines =
      entryIds.length === 0
        ? []
        : await db()
            .select({
              id: journalLines.id,
              journalEntryId: journalLines.journalEntryId,
              side: journalLines.side,
              amount: journalLines.amount,
              memo: journalLines.memo,
              accountCode: accounts.code,
              accountName: accounts.name,
            })
            .from(journalLines)
            .leftJoin(accounts, eq(accounts.id, journalLines.accountId))
            .where(
              and(
                eq(journalLines.tenantId, user.tenantId),
                isNull(journalLines.voidedAt),
                inArray(journalLines.journalEntryId, entryIds),
              ),
            )
            .orderBy(asc(journalLines.createdAt));

    const linesByEntry = new Map<string, JournalEntryRow['lines']>();
    for (const ln of lines) {
      if (!ln.journalEntryId) continue;
      const arr = linesByEntry.get(ln.journalEntryId) ?? [];
      arr.push({
        id: ln.id,
        accountCode: ln.accountCode ?? '',
        accountName: ln.accountName ?? '',
        side: ln.side as 'debit' | 'credit',
        amount: parseFloat(ln.amount),
        memo: ln.memo,
      });
      linesByEntry.set(ln.journalEntryId, arr);
    }

    return entries.map((e) => ({
      id: e.id,
      transactionId: e.transactionId,
      memo: e.memo,
      entryDate: e.entryDate,
      date: e.txDate,
      party: e.party,
      description: e.description,
      direction: e.direction,
      accountingType: e.accountingType,
      amount: parseFloat(e.amount),
      currency: e.currency,
      invoiceRef: e.invoiceRef,
      canReverse: (e.sourceKind === 'general_journal' || e.sourceKind === 'department_move') && !e.reversedBy && !e.reverses,
      lines: linesByEntry.get(e.id) ?? [],
    }));
  });
}

export interface ReportRow {
  accountCode: string;
  accountName: string;
  type: string;
  debit: number;
  credit: number;
  balance: number;
}

export interface ReportsData {
  trialBalance: ReportRow[];
  income: { revenue: ReportRow[]; expense: ReportRow[]; netIncome: number };
  balanceSheet: {
    assets: ReportRow[];
    liabilities: ReportRow[];
    equity: ReportRow[];
    totalAssets: number;
    totalLiabilities: number;
    totalEquity: number;
  };
  cashFlow: {
    moneyIn: number;
    moneyOut: number;
    netCashFlow: number;
    transactionCount: number;
  };
  generalLedger: JournalEntryRow[];
  asOfPeriod: string;
  trialBalanceBasis: 'closing';
  vat: VatReportSummary;
}

function toStatementRow(b: AccountBalance): StatementRow {
  return {
    accountCode: b.code,
    accountName: b.name,
    type: b.type,
    debit: b.debit,
    credit: b.credit,
    balance: b.balance,
  };
}

export async function getReports(period?: string): Promise<ReportsData> {
  const user = await requireTenantContext();
  const selectedPeriod = selectedPeriodFromInput(period);
  const bounds = resolvePeriodBounds(selectedPeriod);
  const [periodBalances, asOfBalances] = await Promise.all([
    computeAccountBalances(user.tenantId, selectedPeriod, 'period'),
    computeAccountBalances(user.tenantId, selectedPeriod, 'asOf'),
  ]);
  const statements = composeFinancialStatements(
    periodBalances.map(toStatementRow),
    asOfBalances.map(toStatementRow),
  );

  const cashMovement = await withTenantContext(user.tenantId, async () => {
    return cashFlowForPeriod(user.tenantId, bounds);
  });
  const moneyIn = cashMovement.moneyIn;
  const moneyOut = cashMovement.moneyOut;
  const generalLedger = await listJournalEntries(period);
  // Input VAT apportionment: VAT on exempt and shared-use purchases that was added to cost (migration 083).
  const notClaimable = await withTenantContext(user.tenantId, async () => {
    const { notClaimableBetween } = await import('@/lib/input-vat-db');
    return notClaimableBetween(user.tenantId, bounds.from ?? '0000-01-01', bounds.to ?? '9999-12-31');
  }).catch(() => 0);
  const vatCorrespondence = generalLedger.flatMap((entry) =>
    entry.lines.map((line) => ({
      date: entry.entryDate,
      party: entry.party,
      memo: line.memo || entry.memo || '',
      accountCode: line.accountCode,
      accountName: line.accountName,
      side: line.side,
      amount: line.amount,
    })),
  );

  return {
    trialBalance: statements.trialBalance,
    trialBalanceBasis: statements.trialBalanceBasis,
    income: statements.income,
    balanceSheet: statements.balanceSheet,
    cashFlow: {
      moneyIn,
      moneyOut,
      netCashFlow: moneyIn - moneyOut,
      transactionCount: cashMovement.lineCount,
    },
    generalLedger,
    asOfPeriod: selectedPeriod ?? 'all',
    vat: composeVatSummary({
      periodBalances: periodBalances.map((row) => ({
        accountCode: row.code,
        accountName: row.name,
        debit: row.debit,
        credit: row.credit,
        balance: row.balance,
      })),
      correspondence: vatCorrespondence,
      notClaimable,
    }),
  };
}

export interface AccountWithBalance {
  id: string;
  code: string;
  name: string;
  type: string;
  normalSide: string;
  balance: number;
  subtype?: string | null;
  isGroup?: string | null;
  isSystem?: string | null;
  isActive?: string | null;
  liquidity?: string | null;
  controlRole?: string | null;
  parentCode?: string | null;
  version?: number;
  description?: string | null;
  institution?: string | null;
  lastDigits?: string | null;
}

export async function listAccountsWithBalances(): Promise<AccountWithBalance[]> {
  const user = await requireTenantContext();
  return computeAccountBalances(user.tenantId);
}
