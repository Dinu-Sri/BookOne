import "server-only";
import { randomUUID } from "node:crypto";
import { platformSql } from "@bookone/db";

/**
 * Fraud review and commission adjustments (docs/PARTNER_PROGRAMME_DESIGN.md 9.8, 9.12; migration 105, guard G26 part 4;
 * CoreGuard CG-R12). Platform tables, written with the platform login by BookOne operators.
 *
 * Fraud review: `partner_fraud_scan()` (before every payout draft and with the billing housekeeping) records findings;
 * those that hold payouts open a fraud hold, which the payout guard respects. An operator clears a finding (the hold is
 * released when none of its findings is open) or confirms it (the attribution ends with reason `fraud`; the hold stays;
 * the commission is voided with an adjustment, approved by a second operator).
 *
 * Adjustments: one operator proposes, another approves (the `adjust` ledger entry is written in the same transaction) or
 * rejects with a note.
 */
const sqlp = () => platformSql();
const missing = (error: unknown) =>
  error instanceof Error &&
  /partner_fraud|partner_commission_adjustments|partner_fraud_scan/.test(
    error.message,
  ) &&
  /does not exist/.test(error.message);
const iso = (v: unknown): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString() : String(v);
const money = (v: unknown): string =>
  v == null ? "0.00" : Number(v).toFixed(2);

// ---------- Fraud review ----------

export const FRAUD_RULE_WORDS: Record<string, string> = {
  shared_member: "Shared person",
  email_domain: "Shared email domain",
  shell_company: "Possible shell company",
  shell_pattern: "Several shell companies",
};

/** Runs the scan; returns the number of new findings (0 before migration 105). */
export async function runFraudScan(): Promise<number> {
  try {
    const [r] = await sqlp()`SELECT public.partner_fraud_scan() AS n`;
    return Number(r?.n ?? 0);
  } catch (error) {
    if (missing(error)) return 0;
    throw error;
  }
}

export type FraudFindingRow = {
  id: string;
  partnerId: string;
  partner: string;
  rule: string;
  ruleLabel: string;
  company: string | null;
  detail: string;
  holds: boolean;
  status: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
};

export async function listFraudFindings(): Promise<FraudFindingRow[]> {
  try {
    const rows = await sqlp()`
      SELECT f.id, f.partner_id, o.legal_name, f.rule, t.name AS company, f.detail, f.hold_id, f.status,
             f.decided_by, f.decided_at, f.decision_note, f.created_at
        FROM partner_fraud_findings f
        JOIN partner_orgs o ON o.id = f.partner_id
        LEFT JOIN tenants t ON t.id = f.tenant_id
       ORDER BY (f.status = 'open') DESC, f.created_at DESC
       LIMIT 300`;
    return rows.map((r) => ({
      id: String(r.id),
      partnerId: String(r.partner_id),
      partner: String(r.legal_name),
      rule: String(r.rule),
      ruleLabel: FRAUD_RULE_WORDS[String(r.rule)] ?? String(r.rule),
      company: r.company ? String(r.company) : null,
      detail: String(r.detail),
      holds: r.hold_id != null,
      status: String(r.status),
      decidedBy: r.decided_by ? String(r.decided_by) : null,
      decidedAt: iso(r.decided_at),
      decisionNote: r.decision_note ? String(r.decision_note) : null,
      createdAt: iso(r.created_at) ?? "",
    }));
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

/** Clears a finding (not fraud); releases its hold when none of the hold's findings is still open. */
export async function clearFraudFinding(
  findingId: string,
  operatorId: string,
  note: string,
): Promise<{ partner: string; released: boolean }> {
  if (note.trim().length < 3) throw new Error("Say why this is not fraud.");
  return sqlp().begin(async (tx) => {
    const [f] = await tx`
      UPDATE partner_fraud_findings SET status = 'cleared', decided_by = ${operatorId}, decided_at = now(), decision_note = ${note.trim().slice(0, 500)}
       WHERE id = ${findingId}::uuid AND status = 'open' RETURNING partner_id, hold_id`;
    if (!f) throw new Error("That finding is decided already.");
    let released = false;
    if (f.hold_id) {
      const [h] = await tx`
        UPDATE partner_payout_holds SET released_by = ${operatorId}, released_at = now(), release_note = ${`Fraud review cleared: ${note.trim()}`.slice(0, 500)}
         WHERE id = ${String(f.hold_id)}::uuid AND released_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM partner_fraud_findings x WHERE x.hold_id = ${String(f.hold_id)}::uuid AND x.status = 'open')
         RETURNING id`;
      released = Boolean(h);
    }
    return { partner: String(f.partner_id), released };
  });
}

/**
 * Confirms a finding as fraud: the attribution it names ends (or, not yet locked, is void) with reason `fraud`, so
 * nothing more is earned on it; the hold stays. Voiding commission already earned is an adjustment (four eyes).
 */
export async function confirmFraudFinding(
  findingId: string,
  operatorId: string,
  note: string,
): Promise<{ partner: string }> {
  if (note.trim().length < 3) throw new Error("Say what was found.");
  return sqlp().begin(async (tx) => {
    const [f] = await tx`
      UPDATE partner_fraud_findings SET status = 'confirmed', decided_by = ${operatorId}, decided_at = now(), decision_note = ${note.trim().slice(0, 500)}
       WHERE id = ${findingId}::uuid AND status = 'open' RETURNING partner_id, attribution_id`;
    if (!f) throw new Error("That finding is decided already.");
    if (f.attribution_id) {
      await tx`
        UPDATE referral_attributions SET status = CASE status WHEN 'active' THEN 'ended' ELSE 'void' END, end_reason = 'fraud'
         WHERE id = ${String(f.attribution_id)}::uuid AND status IN ('proposed', 'pending', 'active')`;
    }
    return { partner: String(f.partner_id) };
  });
}

// ---------- Commission adjustments ----------

export type AdjustmentRow = {
  id: string;
  partnerId: string;
  partner: string;
  company: string | null;
  programme: "referral" | "support";
  amount: string;
  reason: string;
  proposedBy: string;
  proposedAt: string;
  status: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
};

export async function listAdjustments(): Promise<AdjustmentRow[]> {
  try {
    const rows = await sqlp()`
      SELECT a.id, a.partner_id, o.legal_name, t.name AS company, a.programme, a.amount::text AS amount, a.reason, a.proposed_by, a.proposed_at,
             a.status, a.decided_by, a.decided_at, a.decision_note
        FROM partner_commission_adjustments a
        JOIN partner_orgs o ON o.id = a.partner_id
        LEFT JOIN referral_attributions ra ON ra.id = a.attribution_id
        LEFT JOIN tenants t ON t.id = ra.tenant_id
       ORDER BY (a.status = 'proposed') DESC, a.proposed_at DESC
       LIMIT 300`;
    return rows.map((r) => ({
      id: String(r.id),
      partnerId: String(r.partner_id),
      partner: String(r.legal_name),
      company: r.company ? String(r.company) : null,
      programme: r.programme === "support" ? "support" : "referral",
      amount: money(r.amount),
      reason: String(r.reason),
      proposedBy: String(r.proposed_by),
      proposedAt: iso(r.proposed_at) ?? "",
      status: String(r.status),
      decidedBy: r.decided_by ? String(r.decided_by) : null,
      decidedAt: iso(r.decided_at),
      decisionNote: r.decision_note ? String(r.decision_note) : null,
    }));
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

export type AdjustmentChoices = {
  partners: Array<{ id: string; name: string }>;
  attributions: Array<{ id: string; partnerId: string; company: string }>;
};

/** Partners that can earn (referrer or support role), and their attributions (for "which company"). */
export async function adjustmentChoices(): Promise<AdjustmentChoices> {
  try {
    const partners = await sqlp()`
      SELECT DISTINCT o.id, o.legal_name FROM partner_orgs o JOIN partner_roles r ON r.partner_id = o.id AND r.role IN ('referrer', 'support')
       ORDER BY o.legal_name`;
    const atts = await sqlp()`
      SELECT a.id, a.partner_id, t.name FROM referral_attributions a JOIN tenants t ON t.id = a.tenant_id
       WHERE a.status IN ('active', 'ended') ORDER BY t.name`;
    return {
      partners: partners.map((p) => ({
        id: String(p.id),
        name: String(p.legal_name),
      })),
      attributions: atts.map((a) => ({
        id: String(a.id),
        partnerId: String(a.partner_id),
        company: String(a.name),
      })),
    };
  } catch (error) {
    if (missing(error)) return { partners: [], attributions: [] };
    throw error;
  }
}

const AMOUNT = /^-?\d{1,10}(\.\d{1,2})?$/;

export async function proposeAdjustment(
  input: {
    partnerId: string;
    attributionId: string | null;
    amount: string;
    reason: string;
    programme: "referral" | "support";
  },
  operatorId: string,
): Promise<string> {
  const amount = input.amount.replace(/,/g, "").trim();
  if (!AMOUNT.test(amount) || Number(amount) === 0)
    throw new Error(
      "Enter the amount in LKR: positive to add commission, negative (with a minus) to take it back.",
    );
  if (input.reason.trim().length < 3)
    throw new Error("Say why the commission is adjusted.");
  const id = randomUUID();
  await sqlp()`
    INSERT INTO partner_commission_adjustments (id, partner_id, attribution_id, programme, amount, reason, proposed_by)
    VALUES (${id}::uuid, ${input.partnerId}::uuid, ${input.programme === "support" ? null : input.attributionId}::uuid, ${input.programme}, ${amount}::numeric, ${input.reason.trim().slice(0, 500)}, ${operatorId})`;
  return id;
}

/** Approves another operator's proposal: writes the `adjust` ledger entry and marks the proposal, in one transaction. */
export async function approveAdjustment(
  id: string,
  operatorId: string,
): Promise<{ partner: string; amount: string }> {
  return sqlp().begin(async (tx) => {
    const [a] =
      await tx`SELECT * FROM partner_commission_adjustments WHERE id = ${id}::uuid AND status = 'proposed' FOR UPDATE`;
    if (!a) throw new Error("That adjustment is decided already.");
    if (String(a.proposed_by) === operatorId)
      throw new Error("Another operator approves an adjustment you proposed.");
    const entry = randomUUID();
    await tx`
      INSERT INTO partner_commission_entries (id, partner_id, kind, programme, attribution_id, amount, reason, created_by, approved_by)
      VALUES (${entry}::uuid, ${String(a.partner_id)}::uuid, 'adjust', ${String(a.programme)}, ${a.attribution_id ? String(a.attribution_id) : null}::uuid,
              ${String(a.amount)}::numeric, ${String(a.reason)}, ${String(a.proposed_by)}, ${operatorId})`;
    await tx`
      UPDATE partner_commission_adjustments SET status = 'approved', decided_by = ${operatorId}, decided_at = now(), entry_id = ${entry}::uuid
       WHERE id = ${id}::uuid`;
    return { partner: String(a.partner_id), amount: money(a.amount) };
  });
}

export async function rejectAdjustment(
  id: string,
  operatorId: string,
  note: string,
): Promise<void> {
  if (note.trim().length < 3)
    throw new Error("Say why the adjustment is rejected.");
  const [a] =
    await sqlp()`SELECT proposed_by FROM partner_commission_adjustments WHERE id = ${id}::uuid AND status = 'proposed'`;
  if (!a) throw new Error("That adjustment is decided already.");
  if (String(a.proposed_by) === operatorId)
    throw new Error(
      "Another operator decides an adjustment you proposed. To drop your own, ask another operator to reject it.",
    );
  await sqlp()`
    UPDATE partner_commission_adjustments SET status = 'rejected', decided_by = ${operatorId}, decided_at = now(), decision_note = ${note.trim().slice(0, 500)}
     WHERE id = ${id}::uuid AND status = 'proposed'`;
}
