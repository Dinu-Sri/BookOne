import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SessionUser } from '@bookone/auth';
import { platformSql, withTenantContext } from '@bookone/db';
import { hubCan } from '@bookone/partners';
import { decryptField, partnerDataKeys } from '@bookone/partners/crypto';
import { invoiceSettings } from '@/lib/platform-invoices';
import { notifyInApp } from '@/lib/notify';
import { runFraudScan } from '@/lib/partner-review';

/**
 * Partner payouts (docs/PARTNER_PROGRAMME_DESIGN.md 9.5-9.7, 13.1, 15.2; migration 104, guard G26 part 4; CoreGuard
 * CG-R03, CG-R04). Platform tables, written with the platform login. The money is BookOne's own books: each month each
 * partner's net commission is booked in the platform billing company as an ordinary purchase bill to the partner's
 * supplier party (a debit note when the month is negative); a payout run pays those bills as ordinary supplier payments,
 * so withholding tax, its register and certificates are BookOne's withholding feature (the rate and monthly threshold are
 * on the partner's supplier party in the billing company). Every step can be run again: it finds what was done.
 */
const sqlp = () => platformSql();
const missing = (error: unknown) => error instanceof Error && /partner_payout|partner_commission_bookings|partner_billing_parties|payout_minimum/.test(error.message) && /does not exist/.test(error.message);
const money = (v: unknown): string => (v == null ? '0.00' : Number(v).toFixed(2));
const day = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const cents = (v: unknown): number => Math.round(Number(v ?? 0) * 100);
const lkr = (c: number): string => (c / 100).toFixed(2);

/** Tells the partner's people who can see money (owner, admin, finance). */
async function notifyPartner(partnerId: string, title: string, body: string): Promise<void> {
  const members = await sqlp()`
    SELECT user_id FROM partner_members WHERE partner_id = ${partnerId}::uuid AND status = 'active' AND hub_role IN ('owner', 'admin', 'finance')`;
  for (const m of members) await notifyInApp({ userId: String(m.user_id), partnerId, title, body, link: '/hub/payouts' }).catch(() => undefined);
}

// ---------- Settings ----------

export type PayoutSettings = { minimum: string; secondApprovalAbove: string; expenseAccountCode: string; supportAccountCode: string; bankAccountCode: string };

export async function payoutSettings(): Promise<PayoutSettings> {
  try {
    const [r] = await sqlp()`
      SELECT payout_minimum, payout_second_approval_above, commission_expense_account_code, support_share_account_code, payout_bank_account_code
        FROM partner_programme_settings WHERE id = 1`;
    return {
      minimum: money(r?.payout_minimum ?? 5000),
      secondApprovalAbove: money(r?.payout_second_approval_above ?? 1000000),
      expenseAccountCode: String(r?.commission_expense_account_code ?? '6050'),
      supportAccountCode: String(r?.support_share_account_code ?? '6055'),
      bankAccountCode: String(r?.payout_bank_account_code ?? '1100'),
    };
  } catch (error) {
    if (missing(error)) return { minimum: '5000.00', secondApprovalAbove: '1000000.00', expenseAccountCode: '6050', supportAccountCode: '6055', bankAccountCode: '1100' };
    throw error;
  }
}

export async function savePayoutSettings(s: PayoutSettings, operatorId: string): Promise<void> {
  const min = Number(s.minimum);
  const limit = Number(s.secondApprovalAbove);
  if (!Number.isFinite(min) || min < 0) throw new Error('Enter the smallest payout in rupees, 0 or more.');
  if (!Number.isFinite(limit) || limit <= 0) throw new Error('Enter the amount above which a second operator approves a run.');
  if (![s.expenseAccountCode, s.supportAccountCode, s.bankAccountCode].every((c) => /^[0-9A-Za-z.-]{1,20}$/.test(c))) {
    throw new Error('Enter account codes as they are in the billing company chart of accounts.');
  }
  await sqlp()`
    UPDATE partner_programme_settings
       SET payout_minimum = ${min.toFixed(2)}::numeric, payout_second_approval_above = ${limit.toFixed(2)}::numeric,
           commission_expense_account_code = ${s.expenseAccountCode}, support_share_account_code = ${s.supportAccountCode}, payout_bank_account_code = ${s.bankAccountCode},
           updated_at = now(), updated_by = ${operatorId}
     WHERE id = 1`;
}

// ---------- The billing company and the partner's supplier party ----------

async function billingTenant(): Promise<string> {
  const settings = await invoiceSettings();
  if (!settings.billingTenantId) throw new Error('Choose the billing company first (Control Room → Billing → Settings).');
  return settings.billingTenantId;
}

/** Who posts in the billing company: the operator, or (for the monthly job) the company's first owner. */
async function billingUser(billing: string, actorUserId: string | null): Promise<SessionUser> {
  let id = actorUserId;
  let platformRole: 'super_admin' | 'user' = 'super_admin';
  if (!id) {
    const [owner] = await sqlp()`
      SELECT user_id FROM tenant_memberships
       WHERE tenant_id = ${billing}::uuid AND role = 'owner' AND kind = 'member' AND status = 'active' AND voided_at IS NULL
       ORDER BY created_at LIMIT 1`;
    if (!owner) throw new Error('The billing company has no owner to post as.');
    id = String(owner.user_id);
    platformRole = 'user';
  }
  return { id, email: 'partners@bookone.local', name: 'BookOne partners', tenantId: billing, homeTenantId: billing, role: 'owner', platformRole, jobSlug: 'owner', jobId: null };
}

/** The partner as a supplier of the billing company: made once, never changed (guard G26 part 4). */
export async function ensurePartnerParty(partnerId: string, billing: string, actor: SessionUser): Promise<string> {
  const [known] = await sqlp()`SELECT party_id FROM partner_billing_parties WHERE partner_id = ${partnerId}::uuid AND billing_tenant_id = ${billing}::uuid`;
  if (known) return String(known.party_id);
  const [o] = await sqlp()`SELECT legal_name, tin, email, address FROM partner_orgs WHERE id = ${partnerId}::uuid`;
  if (!o) throw new Error('Partner not found.');
  const tag = `BookOne partner ${partnerId.slice(0, 8)}`;
  const [orphan] = await sqlp()`SELECT id FROM parties WHERE tenant_id = ${billing}::uuid AND name = ${`${String(o.legal_name)} (${tag})`} AND voided_at IS NULL LIMIT 1`;
  let partyId: string;
  if (orphan) {
    partyId = String(orphan.id);
  } else {
    const { ensureParty } = await import('@/app/actions/parties');
    const row = await ensureParty(
      { name: `${String(o.legal_name)} (${tag})`, kind: 'vendor', email: o.email ? String(o.email) : undefined, address: o.address ? String(o.address) : undefined, taxId: o.tin ? String(o.tin) : undefined },
      actor,
    );
    partyId = row.id;
  }
  await sqlp()`
    INSERT INTO partner_billing_parties (partner_id, billing_tenant_id, party_id, created_by)
    VALUES (${partnerId}::uuid, ${billing}::uuid, ${partyId}::uuid, ${actor.id})
    ON CONFLICT (partner_id, billing_tenant_id) DO NOTHING`;
  const [now] = await sqlp()`SELECT party_id FROM partner_billing_parties WHERE partner_id = ${partnerId}::uuid AND billing_tenant_id = ${billing}::uuid`;
  return String(now!.party_id);
}

/** An expense account of the billing company (commission, or the support share); made on first use. */
async function ensureExpenseAccount(billing: string, code: string, name: string): Promise<void> {
  const [found] = await sqlp()`SELECT id FROM accounts WHERE tenant_id = ${billing}::uuid AND code = ${code} AND voided_at IS NULL LIMIT 1`;
  if (found) return;
  const { classifiedSeedValues } = await import('@bookone/accounting');
  const v = classifiedSeedValues({ code, name, type: 'expense', normalSide: 'debit' });
  const { db, accounts } = await import('@bookone/db');
  await withTenantContext(billing, () => db().insert(accounts).values({ tenantId: billing, ...v }).onConflictDoNothing());
}

// ---------- Monthly booking (design 13.1, as built: a bill per partner, month and programme) ----------

/** What each programme's bill says, and the account it goes to. The tag and keys find a bill again: never change them. */
const PROGRAMMES = {
  referral: { account: 'expenseAccountCode', accountName: 'Partner commission', tag: 'BookOne partner commission', number: 'PC', key: 'pcb', line: 'Partner commission', earned: 'Referral commission', back: 'Commission taken back (refunds and corrections)' },
  support: { account: 'supportAccountCode', accountName: 'Partner support share', tag: 'BookOne partner support share', number: 'PS', key: 'psb', line: 'Partner support share', earned: 'Support share', back: 'Support share taken back (refunds and corrections)' },
} as const;

export type BookingRun = { booked: number; waiting: string[] };

/**
 * Books every ended Colombo month with commission or support share (accruals less clawbacks plus adjustments) that is not
 * booked yet: a purchase bill to the partner's supplier party (Dr partner commission or support share, Cr payables), or a
 * purchase return when the month is negative. Each programme has its own bill (migration 108). Idempotent: a bill posted before a failure is found by its reference and booked, never posted twice.
 */
export async function bookCommissionMonths(actorUserId: string | null): Promise<BookingRun> {
  let billing: string;
  try {
    billing = await billingTenant();
  } catch {
    return { booked: 0, waiting: ['No billing company is chosen.'] };
  }
  const settings = await payoutSettings();
  let due: Array<Record<string, unknown>>;
  try {
    due = await sqlp()`
      WITH months AS (
        SELECT DISTINCT e.partner_id, e.programme, date_trunc('month', e.created_at AT TIME ZONE 'Asia/Colombo')::date AS m
          FROM partner_commission_entries e WHERE e.kind IN ('accrue', 'clawback', 'adjust'))
      SELECT m.partner_id, m.programme, to_char(m.m, 'YYYY-MM-DD') AS month, public.partner_month_commission(m.partner_id, m.m, m.programme)::text AS net, o.legal_name
        FROM months m JOIN partner_orgs o ON o.id = m.partner_id
       WHERE m.m < date_trunc('month', now() AT TIME ZONE 'Asia/Colombo')::date
         AND NOT EXISTS (SELECT 1 FROM partner_commission_bookings b WHERE b.partner_id = m.partner_id AND b.month = m.m AND b.programme = m.programme)
       ORDER BY m.m, m.partner_id, m.programme`;
  } catch (error) {
    if (missing(error)) return { booked: 0, waiting: [] };
    throw error;
  }
  const actor = await billingUser(billing, actorUserId);
  const waiting: string[] = [];
  let booked = 0;
  for (const row of due) {
    const net = cents(row.net);
    if (net === 0) continue;
    const partnerId = String(row.partner_id);
    const month = String(row.month);
    const programme = row.programme === 'support' ? 'support' : 'referral';
    const words = PROGRAMMES[programme];
    const accountCode = settings[words.account];
    const label = `${String(row.legal_name)}, ${month.slice(0, 7)}${programme === 'support' ? ' (support share)' : ''}`;
    try {
      const partyId = await ensurePartnerParty(partnerId, billing, actor);
      const kind = net > 0 ? 'bill' : 'debit_note';
      const type = net > 0 ? 'purchase' : 'purchase_return';
      const tag = `${words.tag} ${partnerId.slice(0, 8)}-${month.slice(0, 7)}`;
      const [orphan] = await sqlp()`
        SELECT id FROM business_documents
         WHERE tenant_id = ${billing}::uuid AND document_type = ${type} AND party_id = ${partyId}::uuid AND voided_at IS NULL
           AND notes LIKE ${'%' + tag} ORDER BY created_at LIMIT 1`;
      let documentId: string;
      if (orphan) {
        documentId = String(orphan.id);
      } else {
        await ensureExpenseAccount(billing, accountCode, words.accountName);
        const [end] = await sqlp()`SELECT ((${month}::date + interval '1 month') - interval '1 day')::date::text AS d`;
        const issueDate = String(end!.d);
        const { createCommercialDocumentWithUser } = await import('@/app/actions/commercial-docs');
        const posted = await withTenantContext(billing, () =>
          createCommercialDocumentWithUser(
            actor,
            {
              documentType: type,
              partyId,
              partyName: String(row.legal_name),
              issueDate,
              dueDate: issueDate,
              supplierInvoiceNumber: `${words.number}-${month.slice(0, 7)}-${partnerId.slice(0, 6)}`,
              notes: `${net > 0 ? words.earned : words.back} for ${month.slice(0, 7)} · ${tag}`,
              invoiceKind: 'commercial',
              intent: 'post',
              idempotencyKey: `${words.key}-${partnerId}-${month}`,
              lines: [{ description: `${words.line}, ${month.slice(0, 7)}`, quantity: 1, unitPrice: Math.abs(net) / 100, discountAmount: 0, accountCode }],
            },
            { alreadyAuthorized: true },
          ),
        );
        if (!posted.ok || !posted.id) throw new Error(posted.error ?? 'The billing company could not post the bill.');
        documentId = posted.id;
      }
      const [doc] = await sqlp()`SELECT posted_at, total::text AS total FROM business_documents WHERE id = ${documentId}::uuid`;
      if (!doc?.posted_at) {
        waiting.push(`${label}: the bill waits for approval in the billing company (Purchase → Purchases).`);
        continue;
      }
      if (cents(doc.total) !== Math.abs(net)) {
        waiting.push(`${label}: the bill total (${String(doc.total)}) differs from the commission (${lkr(Math.abs(net))}); void it there and run again.`);
        continue;
      }
      await sqlp()`
        INSERT INTO partner_commission_bookings (partner_id, billing_tenant_id, month, programme, kind, amount, document_id, created_by)
        VALUES (${partnerId}::uuid, ${billing}::uuid, ${month}::date, ${programme}, ${kind}, ${lkr(Math.abs(net))}::numeric, ${documentId}::uuid, ${actor.id})
        ON CONFLICT (partner_id, month, programme) DO NOTHING`;
      booked += 1;
    } catch (error) {
      waiting.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { booked, waiting };
}

// ---------- Who can be paid ----------

export type PayableRow = {
  partnerId: string;
  name: string;
  balance: string;
  openBills: string;
  gross: string;
  accountLabel: string | null;
  blocked: string | null;
};

/** Every partner with a payable balance, and why each can or cannot be paid now (design 9.7). */
export async function payablePartners(): Promise<PayableRow[]> {
  const settings = await payoutSettings();
  let billing: string | null = null;
  try {
    billing = await billingTenant();
  } catch {
    billing = null;
  }
  let rows: Array<Record<string, unknown>>;
  try {
    rows = await sqlp()`
      WITH bal AS (
        SELECT o.id, o.legal_name, o.status, public.partner_payable_balance(o.id) AS balance FROM partner_orgs o
         WHERE EXISTS (SELECT 1 FROM partner_commission_entries e WHERE e.partner_id = o.id))
      SELECT b.id, b.legal_name, b.status, b.balance::text AS balance,
             a.id AS account_id, a.bank_name, a.account_last4, a.usable_from,
             (a.usable_from IS NOT NULL AND a.usable_from <= (now() AT TIME ZONE 'Asia/Colombo')::date) AS account_usable,
             EXISTS (SELECT 1 FROM partner_payout_holds h WHERE h.partner_id = b.id AND h.released_at IS NULL) AS on_hold,
             EXISTS (SELECT 1 FROM partner_payout_holds h WHERE h.partner_id = b.id AND h.released_at IS NULL AND h.source = 'fraud') AS fraud_hold,
             EXISTS (SELECT 1 FROM partner_terms_acceptances x WHERE x.partner_id = b.id AND x.terms_id =
                      (SELECT t.id FROM programme_terms t WHERE t.role = 'partner' AND t.effective_from <= (now() AT TIME ZONE 'Asia/Colombo')::date
                        ORDER BY t.version DESC LIMIT 1)) AS current_terms,
             coalesce((SELECT sum(d.balance_due) FROM partner_billing_parties p JOIN business_documents d ON d.party_id = p.party_id
                        WHERE p.partner_id = b.id AND p.billing_tenant_id = ${billing}::uuid AND d.document_type = 'purchase'
                          AND d.posted_at IS NOT NULL AND d.voided_at IS NULL AND d.balance_due > 0), 0)::text AS open_bills,
             EXISTS (SELECT 1 FROM partner_commission_bookings k WHERE k.partner_id = b.id AND k.billing_tenant_id <> ${billing}::uuid) AS booked_elsewhere
        FROM bal b
        LEFT JOIN partner_payout_accounts a ON a.partner_id = b.id AND a.status = 'verified'
       WHERE b.balance <> 0
       ORDER BY b.balance DESC, b.legal_name`;
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
  const min = cents(settings.minimum);
  // Who can be paid now comes first, then the rest, each by balance (the query's order), so a run's partners are on page one.
  const list = rows.map((r) => {
    const balance = cents(r.balance);
    const open = cents(r.open_bills);
    const gross = Math.max(0, Math.min(balance, open));
    let blocked: string | null = null;
    if (!billing) blocked = 'No billing company is chosen.';
    else if (String(r.status) !== 'active') blocked = `The partner is ${String(r.status)}.`;
    else if (r.fraud_hold) blocked = 'Payouts are on hold for fraud review (Fraud review tab).';
    else if (r.on_hold) blocked = 'Payouts are on hold.';
    else if (!r.account_id) blocked = 'No verified payout account.';
    else if (!r.account_usable) blocked = `The new payout account can be used from ${day(r.usable_from)}.`;
    else if (!r.current_terms) blocked = 'The partner has not accepted the current partner agreement.';
    else if (balance < 0) blocked = 'The balance is below zero (a clawback after payment).';
    else if (gross < balance && open === 0) {
      // A month is booked once (guard G26 part 4): months booked before the billing company was changed stay there.
      blocked = r.booked_elsewhere
        ? 'Commission was booked in an earlier billing company: pay those bills there.'
        : 'Commission not booked yet: it is billed at the start of next month.';
    }
    if (!blocked && gross < min) blocked = `Below the smallest payout (LKR ${settings.minimum}); it carries forward.`;
    return {
      partnerId: String(r.id),
      name: String(r.legal_name),
      balance: lkr(balance),
      openBills: lkr(open),
      gross: lkr(gross),
      accountLabel: r.account_id ? `${String(r.bank_name)} ••${String(r.account_last4)}` : null,
      blocked,
    };
  });
  return [...list.filter((r) => !r.blocked), ...list.filter((r) => r.blocked)];
}

// ---------- Withholding, per the billing company's rules ----------

async function withholdingFor(billing: string, partyId: string, date: string, bills: Array<{ documentId: string; gross: number }>): Promise<{ total: number; perBill: Map<string, number> }> {
  const { planWithholding } = await import('@/lib/withholding-db');
  const plan = await withTenantContext(billing, () => planWithholding({ tenantId: billing, partyId, date, bills }));
  const perBill = new Map<string, number>();
  if (!plan || !plan.due) return { total: 0, perBill };
  for (const b of plan.perBill) if (b.kept > 0) perBill.set(b.documentId, b.kept);
  return { total: Math.round(plan.due * 100), perBill };
}

/** The partner's open commission bills, oldest first, covering `gross` cents. */
async function billsFor(billing: string, partyId: string, gross: number): Promise<Array<{ documentId: string; gross: number }>> {
  const open = await sqlp()`
    SELECT id, balance_due::text AS due FROM business_documents
     WHERE tenant_id = ${billing}::uuid AND party_id = ${partyId}::uuid AND document_type = 'purchase'
       AND posted_at IS NOT NULL AND voided_at IS NULL AND balance_due > 0
     ORDER BY issue_date, created_at`;
  const out: Array<{ documentId: string; gross: number }> = [];
  let left = gross;
  for (const b of open) {
    if (left <= 0) break;
    const take = Math.min(left, cents(b.due));
    out.push({ documentId: String(b.id), gross: take / 100 });
    left -= take;
  }
  if (left > 0) throw new Error('The partner has fewer open commission bills than the payout; run the monthly booking first.');
  return out;
}

// ---------- Payout runs ----------

export type PayoutRunRow = {
  id: string;
  payDate: string;
  status: string;
  lines: number;
  gross: string;
  withholding: string;
  net: string;
  limit: string;
  createdBy: string;
  approvedBy: string | null;
  secondApprover: string | null;
  bankFileAt: string | null;
  bankReference: string | null;
  paidOn: string | null;
  cancelReason: string | null;
  createdAt: string;
};
export type PayoutLineRow = {
  id: string;
  partnerId: string;
  partner: string;
  account: string;
  gross: string;
  withholding: string;
  net: string;
  status: string;
  note: string | null;
};

const runOf = (r: Record<string, unknown>): PayoutRunRow => ({
  id: String(r.id),
  payDate: day(r.pay_date) ?? '',
  status: String(r.status),
  lines: Number(r.lines ?? 0),
  gross: money(r.total_gross),
  withholding: money(r.total_withholding),
  net: money(r.total_net),
  limit: money(r.second_approval_above),
  createdBy: String(r.created_by),
  approvedBy: r.approved_by ? String(r.approved_by) : null,
  secondApprover: r.second_approver ? String(r.second_approver) : null,
  bankFileAt: iso(r.bank_file_at),
  bankReference: r.bank_reference ? String(r.bank_reference) : null,
  paidOn: day(r.paid_on),
  cancelReason: r.cancel_reason ? String(r.cancel_reason) : null,
  createdAt: iso(r.created_at) ?? '',
});

export async function listPayoutRuns(): Promise<PayoutRunRow[]> {
  try {
    const rows = await sqlp()`
      SELECT r.*, (SELECT count(*) FROM partner_payout_lines l WHERE l.run_id = r.id AND l.status <> 'removed')::int AS lines
        FROM partner_payout_runs r ORDER BY r.created_at DESC LIMIT 200`;
    return rows.map(runOf);
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

export async function payoutRunDetail(runId: string): Promise<{ run: PayoutRunRow; lines: PayoutLineRow[] } | null> {
  const [r] = await sqlp()`
    SELECT r.*, (SELECT count(*) FROM partner_payout_lines l WHERE l.run_id = r.id AND l.status <> 'removed')::int AS lines
      FROM partner_payout_runs r WHERE r.id = ${runId}::uuid`;
  if (!r) return null;
  const lines = await sqlp()`
    SELECT l.*, o.legal_name, a.bank_name, a.account_last4
      FROM partner_payout_lines l JOIN partner_orgs o ON o.id = l.partner_id JOIN partner_payout_accounts a ON a.id = l.payout_account_id
     WHERE l.run_id = ${runId}::uuid ORDER BY o.legal_name`;
  return {
    run: runOf(r),
    lines: lines.map((l) => ({
      id: String(l.id),
      partnerId: String(l.partner_id),
      partner: String(l.legal_name),
      account: `${String(l.bank_name)} ••${String(l.account_last4)}`,
      gross: money(l.gross),
      withholding: money(l.withholding),
      net: money(l.net),
      status: String(l.status),
      note: l.removed_reason ? String(l.removed_reason) : l.return_reason ? String(l.return_reason) : null,
    })),
  };
}

/** Drafts a run paying every partner that can be paid now, with the withholding due today (design 9.7). */
export async function draftPayoutRun(operatorId: string, payDate: string, actorUserId: string): Promise<string> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(payDate)) throw new Error('Choose the pay date.');
  // Fraud review first (design 9.8): a finding that holds a partner leaves it out of the run.
  await runFraudScan();
  const billing = await billingTenant();
  const settings = await payoutSettings();
  const payable = (await payablePartners()).filter((p) => !p.blocked && cents(p.gross) > 0);
  if (!payable.length) throw new Error('No partner can be paid now. The list shows why for each.');
  const actor = await billingUser(billing, actorUserId);
  const runId = randomUUID();
  await sqlp()`
    INSERT INTO partner_payout_runs (id, billing_tenant_id, pay_date, second_approval_above, created_by)
    VALUES (${runId}::uuid, ${billing}::uuid, ${payDate}::date, ${settings.secondApprovalAbove}::numeric, ${operatorId})`;
  for (const p of payable) {
    const partyId = await ensurePartnerParty(p.partnerId, billing, actor);
    const gross = cents(p.gross);
    const bills = await billsFor(billing, partyId, gross);
    const wht = await withholdingFor(billing, partyId, payDate, bills);
    await sqlp()`
      INSERT INTO partner_payout_lines (run_id, partner_id, payout_account_id, party_id, gross, withholding, net)
      SELECT ${runId}::uuid, ${p.partnerId}::uuid, a.id, ${partyId}::uuid, ${lkr(gross)}::numeric, ${lkr(wht.total)}::numeric, ${lkr(gross - wht.total)}::numeric
        FROM partner_payout_accounts a WHERE a.partner_id = ${p.partnerId}::uuid AND a.status = 'verified'`;
  }
  await refreshTotals(runId);
  return runId;
}

async function refreshTotals(runId: string): Promise<void> {
  await sqlp()`
    UPDATE partner_payout_runs r SET total_gross = s.g, total_withholding = s.w, total_net = s.n
      FROM (SELECT coalesce(sum(gross), 0) g, coalesce(sum(withholding), 0) w, coalesce(sum(net), 0) n
              FROM partner_payout_lines WHERE run_id = ${runId}::uuid AND status <> 'removed') s
     WHERE r.id = ${runId}::uuid AND r.status = 'draft'`;
}

export async function removePayoutLine(lineId: string, reason: string): Promise<void> {
  if (reason.trim().length < 3) throw new Error('Say why the partner is left out of this run.');
  const [l] = await sqlp()`
    UPDATE partner_payout_lines SET status = 'removed', removed_reason = ${reason.trim().slice(0, 500)}
     WHERE id = ${lineId}::uuid AND status = 'included' RETURNING run_id`;
  if (!l) throw new Error('That line is not in a draft run.');
  await refreshTotals(String(l.run_id));
}

/** Approves a draft: at or under the limit it is ready to pay; above it, it waits for a second operator. */
export async function approvePayoutRun(runId: string, operatorId: string): Promise<{ status: string }> {
  await refreshTotals(runId);
  const [r] = await sqlp()`
    UPDATE partner_payout_runs
       SET status = CASE WHEN total_gross <= second_approval_above THEN 'approved' ELSE 'checked' END,
           approved_by = ${operatorId}, approved_at = now()
     WHERE id = ${runId}::uuid AND status = 'draft' RETURNING status`;
  if (!r) throw new Error('Only a draft run is approved.');
  return { status: String(r.status) };
}

export async function secondApprovePayoutRun(runId: string, operatorId: string): Promise<void> {
  const [r] = await sqlp()`
    UPDATE partner_payout_runs SET status = 'approved', second_approver = ${operatorId}, second_approved_at = now()
     WHERE id = ${runId}::uuid AND status = 'checked' RETURNING id`;
  if (!r) throw new Error('This run is not waiting for a second approval.');
}

export async function cancelPayoutRun(runId: string, operatorId: string, reason: string): Promise<void> {
  if (reason.trim().length < 3) throw new Error('Say why the run is cancelled.');
  const [r] = await sqlp()`
    UPDATE partner_payout_runs SET status = 'cancelled', cancelled_by = ${operatorId}, cancelled_at = now(), cancel_reason = ${reason.trim().slice(0, 500)}
     WHERE id = ${runId}::uuid AND status IN ('draft', 'checked', 'approved') RETURNING id`;
  if (!r) throw new Error('A paid or cancelled run stays as it is.');
}

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/**
 * The bank file for an approved run: one row per partner, net amount, for the bank's bulk transfer (CEFTS or SLIPS).
 * Banks ask for their own column layouts; this is the plain layout most accept as an upload, with the reference on each
 * row. Downloading it is recorded on the run.
 */
export async function payoutBankFile(runId: string, operatorId: string): Promise<{ fileName: string; csv: string }> {
  const [r] = await sqlp()`SELECT status, pay_date FROM partner_payout_runs WHERE id = ${runId}::uuid`;
  if (!r || String(r.status) !== 'approved') throw new Error('The bank file is made for an approved run.');
  // Fraud review once more before the money goes: a partner held since the run was approved is not sent.
  await runFraudScan();
  const [held] = await sqlp()`
    SELECT string_agg(DISTINCT o.legal_name, ', ') AS names
      FROM partner_payout_lines l JOIN partner_orgs o ON o.id = l.partner_id
     WHERE l.run_id = ${runId}::uuid AND l.status = 'included'
       AND EXISTS (SELECT 1 FROM partner_payout_holds h WHERE h.partner_id = l.partner_id AND h.released_at IS NULL)`;
  if (held?.names) throw new Error(`Payouts to ${String(held.names)} went on hold after this run was approved. Cancel the run and draft it again.`);
  const lines = await sqlp()`
    SELECT l.id, l.net::text AS net, l.partner_id, a.bank_name, a.branch, a.account_name, a.account_no_enc
      FROM partner_payout_lines l JOIN partner_payout_accounts a ON a.id = l.payout_account_id
     WHERE l.run_id = ${runId}::uuid AND l.status = 'included' ORDER BY a.account_name`;
  const keys = partnerDataKeys();
  const ref = `BOOKONE-${runId.slice(0, 8).toUpperCase()}`;
  const rows = [['Beneficiary name', 'Bank', 'Branch', 'Account number', 'Amount (LKR)', 'Reference'].join(',')];
  for (const l of lines) {
    const account = decryptField(String(l.account_no_enc), 'account_no', String(l.partner_id), keys.encryption);
    rows.push([String(l.account_name), String(l.bank_name), String(l.branch), account, String(l.net), `${ref}-${String(l.id).slice(0, 4).toUpperCase()}`].map(csvCell).join(','));
  }
  await sqlp()`UPDATE partner_payout_runs SET bank_file_by = ${operatorId}, bank_file_at = now() WHERE id = ${runId}::uuid AND status = 'approved'`;
  return { fileName: `partner-payouts-${day(r.pay_date)}-${runId.slice(0, 8)}.csv`, csv: rows.join('\r\n') + '\r\n' };
}

/**
 * Marks an approved run paid once the bank has sent it: for each line, the supplier payments of the partner's commission
 * bills in the billing company (withholding worked out again and checked against the line), then the line paid and the
 * payout in the commission ledger, then the run with the bank reference. Run again after a failure, it picks up where it
 * stopped: the payments are made once (by their operation key) and each record is written once.
 */
export async function markPayoutRunPaid(runId: string, operatorId: string, input: { bankReference: string; paidOn: string }, actorUserId: string): Promise<void> {
  const reference = input.bankReference.trim();
  if (reference.length < 3) throw new Error('Enter the bank reference of the transfer.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paidOn)) throw new Error('Choose the day the bank paid.');
  const [r] = await sqlp()`SELECT status, billing_tenant_id FROM partner_payout_runs WHERE id = ${runId}::uuid`;
  if (!r || String(r.status) !== 'approved') throw new Error('Only an approved run is marked paid.');
  const billing = String(r.billing_tenant_id);
  const settings = await payoutSettings();
  const actor = await billingUser(billing, actorUserId);
  const lines = await sqlp()`SELECT id, partner_id, party_id, gross::text AS gross, withholding::text AS withholding, status FROM partner_payout_lines WHERE run_id = ${runId}::uuid AND status IN ('included', 'paid')`;
  const { payPartnerCommissionBills } = await import('@/app/actions/documents');
  for (const l of lines) {
    const lineId = String(l.id);
    if (String(l.status) === 'included') {
      const recorded = await sqlp()`SELECT count(*)::int AS n FROM partner_payout_line_payments WHERE line_id = ${lineId}::uuid`;
      if (Number(recorded[0]?.n ?? 0) === 0) {
        // A retry after the payments were made finds them by their operation key and records them; nothing is paid twice.
        const key = `payout-${lineId}`;
        const [done] = await sqlp()`SELECT result FROM ledger_operations WHERE tenant_id = ${billing}::uuid AND operation_key = ${key} AND result IS NOT NULL`;
        let paymentIds: string[];
        if (done) {
          const stored = (typeof done.result === 'string' ? JSON.parse(done.result) : done.result) as { paymentIds?: string[] };
          paymentIds = stored.paymentIds ?? [];
        } else {
          const bills = await billsFor(billing, String(l.party_id), cents(l.gross));
          const wht = await withholdingFor(billing, String(l.party_id), input.paidOn, bills);
          if (wht.total !== cents(l.withholding)) {
            throw new Error(`The withholding tax due for a partner is now LKR ${lkr(wht.total)}, not LKR ${String(l.withholding)} as approved. Cancel this run and make it again.`);
          }
          paymentIds = await payPartnerCommissionBills(actor, {
            paymentDate: input.paidOn,
            paymentAccountCode: settings.bankAccountCode,
            allocations: bills.map((b) => ({ documentId: b.documentId, amount: b.gross })),
            withholding: bills.map((b) => ({ documentId: b.documentId, amount: (wht.perBill.get(b.documentId) ?? 0) })),
            operationKey: key,
          });
        }
        for (const tx of paymentIds) {
          // A bill paid with withholding is settled by its full amount: the allocation is the gross.
          const [paid] = await sqlp()`
            SELECT d.id AS document_id, sum(sa.allocated_amount)::text AS gross
              FROM settlement_allocations sa JOIN business_documents d ON d.tenant_id = sa.tenant_id AND d.transaction_id = sa.invoice_transaction_id
             WHERE sa.payment_transaction_id = ${tx}::uuid AND sa.voided_at IS NULL GROUP BY d.id LIMIT 1`;
          if (!paid) throw new Error('A supplier payment of the payout has no bill allocation; check it in the billing company.');
          const [kept] = await sqlp()`SELECT amount::text AS amount FROM withholding_deductions WHERE payment_transaction_id = ${tx}::uuid`;
          await sqlp()`
            INSERT INTO partner_payout_line_payments (line_id, document_id, payment_transaction_id, gross, withholding)
            VALUES (${lineId}::uuid, ${String(paid.document_id)}::uuid, ${tx}::uuid, ${String(paid.gross)}::numeric, ${kept ? String(kept.amount) : '0'}::numeric)
            ON CONFLICT (payment_transaction_id) DO NOTHING`;
        }
      }
      await sqlp()`UPDATE partner_payout_lines SET status = 'paid', paid_at = now() WHERE id = ${lineId}::uuid AND status = 'included'`;
    }
    await sqlp()`
      INSERT INTO partner_commission_entries (partner_id, kind, payout_line_id, amount, created_by)
      VALUES (${String(l.partner_id)}::uuid, 'payout', ${lineId}::uuid, ${String(l.gross)}::numeric, ${operatorId})
      ON CONFLICT (payout_line_id, kind) WHERE payout_line_id IS NOT NULL DO NOTHING`;
  }
  await sqlp()`
    UPDATE partner_payout_runs SET status = 'paid', bank_reference = ${reference.slice(0, 120)}, paid_on = ${input.paidOn}::date,
           paid_by = ${operatorId}, paid_at = now()
     WHERE id = ${runId}::uuid AND status = 'approved'`;
  for (const l of lines) {
    await notifyPartner(String(l.partner_id), 'Payout sent', `BookOne sent your commission payout (bank reference ${reference}).`);
  }
}

/**
 * The bank sent a transfer back: the line's supplier payments are reversed in the billing company (the bills are open
 * again), the line is recorded as returned, the payout comes back to the partner's balance, and payouts to the partner
 * are held until an operator releases the hold (design 9.7: usually a new bank account).
 */
export async function recordReturnedTransfer(lineId: string, operatorId: string, reason: string, actorUserId: string): Promise<void> {
  if (reason.trim().length < 3) throw new Error('Say why the bank returned the transfer.');
  const [l] = await sqlp()`
    SELECT l.id, l.partner_id, l.gross::text AS gross, l.status, r.status AS run_status, r.billing_tenant_id
      FROM partner_payout_lines l JOIN partner_payout_runs r ON r.id = l.run_id WHERE l.id = ${lineId}::uuid`;
  if (!l || String(l.run_status) !== 'paid' || !['paid', 'returned'].includes(String(l.status))) throw new Error('Only a line of a paid run is returned.');
  const billing = String(l.billing_tenant_id);
  const payments = await sqlp()`
    SELECT p.payment_transaction_id AS tx,
           EXISTS (SELECT 1 FROM transactions x WHERE x.reverses_transaction_id = p.payment_transaction_id AND x.voided_at IS NULL) AS reversed
      FROM partner_payout_line_payments p WHERE p.line_id = ${lineId}::uuid`;
  const { reverseOperation } = await import('@bookone/ledger-core');
  const { withholdingReversalProblem } = await import('@/lib/withholding-db');
  const today = await sqlp()`SELECT (now() AT TIME ZONE 'Asia/Colombo')::date::text AS d`;
  for (const p of payments) {
    if (p.reversed) continue;
    const tx = String(p.tx);
    await withTenantContext(billing, async () => {
      const problem = await withholdingReversalProblem(billing, tx);
      if (problem) throw new Error(problem);
      await reverseOperation({ tenantId: billing, userId: actorUserId, operationKey: `payout-return-${tx}`, transactionId: tx, date: String(today[0]!.d), reason: `Partner payout returned by the bank: ${reason.trim().slice(0, 200)}` });
    });
  }
  await sqlp()`
    UPDATE partner_payout_lines SET status = 'returned', return_reason = ${reason.trim().slice(0, 500)}, returned_by = ${operatorId}, returned_at = now()
     WHERE id = ${lineId}::uuid AND status = 'paid'`;
  await sqlp()`
    INSERT INTO partner_commission_entries (partner_id, kind, payout_line_id, amount, created_by)
    VALUES (${String(l.partner_id)}::uuid, 'payout_return', ${lineId}::uuid, ${String(l.gross)}::numeric, ${operatorId})
    ON CONFLICT (payout_line_id, kind) WHERE payout_line_id IS NOT NULL DO NOTHING`;
  const [open] = await sqlp()`SELECT 1 FROM partner_payout_holds WHERE partner_id = ${String(l.partner_id)}::uuid AND source = 'returned' AND released_at IS NULL`;
  if (!open) {
    await sqlp()`
      INSERT INTO partner_payout_holds (partner_id, source, reason, created_by)
      VALUES (${String(l.partner_id)}::uuid, 'returned', ${`The bank returned a payout: ${reason.trim()}`.slice(0, 500)}, ${operatorId})`;
  }
  await notifyPartner(String(l.partner_id), 'Payout returned by the bank', 'Your bank returned our transfer. Check your payout account in Partner Hub → Bank; we pay again once it is sorted.');
}

// ---------- Holds ----------

export type HoldRow = { id: string; partnerId: string; partner: string; source: string; reason: string; createdAt: string };

export async function openHolds(): Promise<HoldRow[]> {
  try {
    const rows = await sqlp()`
      SELECT h.id, h.partner_id, o.legal_name, h.source, h.reason, h.created_at
        FROM partner_payout_holds h JOIN partner_orgs o ON o.id = h.partner_id WHERE h.released_at IS NULL ORDER BY h.created_at DESC`;
    return rows.map((h) => ({ id: String(h.id), partnerId: String(h.partner_id), partner: String(h.legal_name), source: String(h.source), reason: String(h.reason), createdAt: iso(h.created_at) ?? '' }));
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

export async function placeHold(partnerId: string, operatorId: string, reason: string): Promise<void> {
  if (reason.trim().length < 3) throw new Error('Say why payouts are held.');
  await sqlp()`INSERT INTO partner_payout_holds (partner_id, source, reason, created_by) VALUES (${partnerId}::uuid, 'operator', ${reason.trim().slice(0, 500)}, ${operatorId})`;
}

export async function releaseHold(holdId: string, operatorId: string, note: string): Promise<void> {
  if (note.trim().length < 3) throw new Error('Say why the hold is released.');
  const [h] = await sqlp()`
    UPDATE partner_payout_holds SET released_by = ${operatorId}, released_at = now(), release_note = ${note.trim().slice(0, 500)}
     WHERE id = ${holdId}::uuid AND released_at IS NULL RETURNING id`;
  if (!h) throw new Error('That hold is released already.');
}

// ---------- The Hub: earnings, payouts and statements ----------

export type HubPayouts = {
  canSeeMoney: boolean;
  balance: string;
  held: string;
  minimum: string;
  onHold: boolean;
  lines: Array<{ id: string; payDate: string; gross: string; withholding: string; net: string; status: string; reference: string | null }>;
  months: string[];
};

async function memberRole(partnerId: string, userId: string): Promise<string> {
  const [r] = await sqlp()`SELECT hub_role FROM partner_members WHERE partner_id = ${partnerId}::uuid AND user_id = ${userId} AND status = 'active'`;
  if (!r) throw new Error('You are not a member of this partner.');
  return String(r.hub_role);
}

export async function hubPayouts(partnerId: string, userId: string): Promise<HubPayouts | null> {
  try {
    const role = await memberRole(partnerId, userId);
    const settings = await payoutSettings();
    if (!hubCan(role, 'money')) return { canSeeMoney: false, balance: '0.00', held: '0.00', minimum: settings.minimum, onHold: false, lines: [], months: [] };
    const [b] = await sqlp()`
      SELECT public.partner_payable_balance(${partnerId}::uuid)::text AS balance, public.partner_held_balance(${partnerId}::uuid)::text AS held,
             EXISTS (SELECT 1 FROM partner_payout_holds h WHERE h.partner_id = ${partnerId}::uuid AND h.released_at IS NULL) AS on_hold`;
    const lines = await sqlp()`
      SELECT l.id, r.pay_date, l.gross, l.withholding, l.net, l.status, r.bank_reference
        FROM partner_payout_lines l JOIN partner_payout_runs r ON r.id = l.run_id
       WHERE l.partner_id = ${partnerId}::uuid AND l.status IN ('paid', 'returned') ORDER BY r.pay_date DESC LIMIT 200`;
    const months = await sqlp()`
      SELECT DISTINCT to_char(date_trunc('month', created_at AT TIME ZONE 'Asia/Colombo'), 'YYYY-MM') AS m
        FROM partner_commission_entries WHERE partner_id = ${partnerId}::uuid ORDER BY 1 DESC LIMIT 36`;
    return {
      canSeeMoney: true,
      balance: money(b?.balance),
      held: money(b?.held),
      minimum: settings.minimum,
      onHold: Boolean(b?.on_hold),
      lines: lines.map((l) => ({ id: String(l.id), payDate: day(l.pay_date) ?? '', gross: money(l.gross), withholding: money(l.withholding), net: money(l.net), status: String(l.status), reference: l.bank_reference ? String(l.bank_reference) : null })),
      months: months.map((m) => String(m.m)),
    };
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

const SUPPORT_WORDS: Record<string, string> = {
  accrue: 'Support share earned',
  release: 'Support share released (payable)',
  clawback: 'Support share taken back (refund)',
  adjust: 'Support share adjustment',
};
const KIND_WORDS: Record<string, string> = {
  accrue: 'Earned',
  release: 'Released (payable)',
  clawback: 'Taken back (refund)',
  adjust: 'Adjustment',
  payout: 'Paid out (before withholding)',
  payout_return: 'Payout returned by the bank',
};

export type StatementRow = {
  date: string;
  what: string;
  company: string;
  basis: string | null;
  ratePct: string | null;
  amount: string;
  withholding: string | null;
  note: string;
};
export type PartnerStatement = { partner: string; month: string; opening: string; closing: string; rows: StatementRow[] };

/**
 * One month's statement (design 9.5, 9.11): every ledger row of the month, the company named only when it has not asked
 * to be hidden, and the opening and closing payable balance. The CSV and the printable page (PDF) show the same rows.
 */
export async function partnerStatement(partnerId: string, userId: string, month: string): Promise<PartnerStatement> {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('Choose a month.');
  const role = await memberRole(partnerId, userId);
  if (!hubCan(role, 'money')) throw new Error('Only the owner, an admin or finance can see money.');
  const start = `${month}-01`;
  const [o] = await sqlp()`
    SELECT o.legal_name,
           public.partner_payable_balance_at(${partnerId}::uuid, (${start}::date)::timestamp AT TIME ZONE 'Asia/Colombo')::text AS opening,
           public.partner_payable_balance_at(${partnerId}::uuid, ((${start}::date + interval '1 month')::timestamp) AT TIME ZONE 'Asia/Colombo')::text AS closing
      FROM partner_orgs o WHERE o.id = ${partnerId}::uuid`;
  const rows = await sqlp()`
    SELECT e.created_at, e.kind, e.amount::text AS amount, e.basis, e.rate_bp, e.reason, e.programme,
           to_char(e.service_month, 'YYYY-MM') AS service_month, l.withholding::text AS withholding,
           CASE WHEN s.id IS NOT NULL THEN coalesce(st.name, '') WHEN a.id IS NULL THEN '' WHEN a.hide_name THEN 'A company (name hidden)' ELSE coalesce(t.name, '') END AS company
      FROM partner_commission_entries e
      LEFT JOIN referral_attributions a ON a.id = e.attribution_id
      LEFT JOIN tenants t ON t.id = a.tenant_id
      LEFT JOIN support_links s ON s.id = e.support_link_id
      LEFT JOIN tenants st ON st.id = s.tenant_id
      LEFT JOIN partner_payout_lines l ON l.id = e.payout_line_id
     WHERE e.partner_id = ${partnerId}::uuid
       AND date_trunc('month', e.created_at AT TIME ZONE 'Asia/Colombo') = ${start}::date
     ORDER BY e.created_at, e.id`;
  return {
    partner: String(o?.legal_name ?? ''),
    month,
    opening: money(o?.opening),
    closing: money(o?.closing),
    rows: rows.map((r) => ({
      date: day(r.created_at) ?? '',
      what: (r.programme === 'support' ? SUPPORT_WORDS[String(r.kind)] : undefined) ?? KIND_WORDS[String(r.kind)] ?? String(r.kind),
      company: String(r.company ?? ''),
      basis: r.basis == null ? null : money(r.basis),
      ratePct: r.rate_bp == null ? null : (Number(r.rate_bp) / 100).toFixed(2),
      amount: money(r.amount),
      withholding: r.kind === 'payout' && r.withholding ? money(r.withholding) : null,
      note: r.reason ? String(r.reason) : r.service_month ? `Service month ${String(r.service_month)}` : '',
    })),
  };
}

export async function partnerStatementCsv(partnerId: string, userId: string, month: string): Promise<{ fileName: string; csv: string }> {
  const st = await partnerStatement(partnerId, userId, month);
  const out = [
    [`Commission statement`, st.partner, month].map(csvCell).join(','),
    ['Opening payable balance', '', '', '', '', st.opening].join(','),
    ['Date', 'What', 'Company', 'Basis (LKR)', 'Rate %', 'Amount (LKR)', 'Withholding tax (LKR)', 'Note'].join(','),
  ];
  for (const r of st.rows) {
    out.push([r.date, r.what, r.company, r.basis ?? '', r.ratePct ?? '', r.amount, r.withholding ?? '', r.note].map(csvCell).join(','));
  }
  out.push(['Closing payable balance', '', '', '', '', st.closing].join(','));
  return { fileName: `bookone-commission-${month}.csv`, csv: out.join('\r\n') + '\r\n' };
}
