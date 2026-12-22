"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  approveAdjustmentAction,
  clearFraudFindingAction,
  confirmFraudFindingAction,
  proposeAdjustmentAction,
  rejectAdjustmentAction,
  runFraudScanAction,
} from "@/app/actions/partner-payouts";
import { pushStatusToast } from "@/components/layout/status-toast";
import { askText } from "@/components/ui/ask";
import { Badge, Button } from "@/components/ui/bookone-ui";
import { withFormPending } from "@/components/ui/form-busy";
import { PagedTable } from "@/components/ui/paged-table";
import { SelectField } from "@/components/ui/select-field";
import { AmountField, TextField } from "@/components/ui/text-field";
import type {
  AdjustmentChoices,
  AdjustmentRow,
  FraudFindingRow,
} from "@/lib/partner-review";

type Result = { ok: true; message?: string } | { ok: false; error: string };
type Tone = "neutral" | "success" | "warning" | "danger" | "info";

const date = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Colombo",
      })
    : "";
const lkr = (v: string) =>
  `LKR ${Number(v).toLocaleString("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const FINDING: Record<string, { label: string; tone: Tone }> = {
  open: { label: "To decide", tone: "warning" },
  cleared: { label: "Not fraud", tone: "success" },
  confirmed: { label: "Fraud", tone: "danger" },
};
const ADJUSTMENT: Record<string, { label: string; tone: Tone }> = {
  proposed: { label: "Waiting for approval", tone: "warning" },
  approved: { label: "Approved", tone: "success" },
  rejected: { label: "Rejected", tone: "neutral" },
};

function useWrite() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function write(
    action: (f: FormData) => Promise<Result>,
    values: Record<string, string>,
    done: string,
    after?: () => void,
  ) {
    setBusy(true);
    try {
      await withFormPending(async () => {
        const f = new FormData();
        for (const [k, v] of Object.entries(values)) f.set(k, v);
        const r = await action(f);
        if (!r.ok) {
          pushStatusToast({ kind: "error", message: r.error });
          return;
        }
        pushStatusToast({ kind: "success", message: r.message ?? done });
        after?.();
        router.refresh();
      });
    } finally {
      setBusy(false);
    }
  }
  return { write, busy };
}

/**
 * Control Room → Partners → Fraud review (design 9.8): what the checks found before payouts. A finding that holds
 * payouts keeps the partner out of every run until it is cleared or confirmed.
 */
export function FraudReviewPanel({ rows }: { rows: FraudFindingRow[] }) {
  const { write, busy } = useWrite();
  const open = rows.filter((r) => r.status === "open").length;
  async function clear(f: FraudFindingRow) {
    const note = await askText({
      title: `Not fraud: ${f.partner}?`,
      message: f.holds
        ? "The finding is closed and not raised again. The hold is released when no other finding keeps it."
        : "The finding is closed and not raised again.",
      label: "What you checked",
      confirmLabel: "Clear",
    });
    if (note !== null)
      await write(
        clearFraudFindingAction,
        { findingId: f.id, note },
        "Cleared",
      );
  }
  async function confirm(f: FraudFindingRow) {
    const note = await askText({
      title: `Confirm fraud by ${f.partner}?`,
      message:
        "The referral of this company ends, so nothing more is earned on it, and payouts stay on hold. Take back commission already earned with an adjustment, approved by another operator.",
      label: "What was found",
      confirmLabel: "Confirm fraud",
      tone: "danger",
    });
    if (note !== null)
      await write(
        confirmFraudFindingAction,
        { findingId: f.id, note },
        "Confirmed",
      );
  }
  return (
    <section className="ux-card" aria-label="Fraud review">
      <div className="ux-card-head">
        <h2>Fraud review</h2>
        <span>
          {open
            ? `${open} to decide`
            : "Checked before every payout and every few minutes"}
        </span>
        <Button
          variant="secondary"
          type="button"
          disabled={busy}
          onClick={() => void write(runFraudScanAction, {}, "Checks run")}
        >
          Run the checks now
        </Button>
      </div>
      <div className="ux-card-body stack" style={{ gap: 12 }}>
        <p className="muted-line">
          A shared person or email domain, or several look-alike shell
          companies, hold the partner&apos;s payouts. A single possible shell
          company is listed for review only.
        </p>
        {rows.length === 0 ? (
          <p className="muted-line">Nothing found.</p>
        ) : (
          <PagedTable
            head={
              <tr>
                <th>Partner</th>
                <th>Finding</th>
                <th>Company</th>
                <th>Found</th>
                <th>Status</th>
                <th aria-label="Actions" />
              </tr>
            }
            rows={rows.map((f) => (
              <tr key={f.id}>
                <td className="asset-wrap">{f.partner}</td>
                <td className="asset-wrap">
                  {f.ruleLabel}
                  <div className="muted-line">
                    {f.detail}
                    {f.holds ? " Payouts on hold." : ""}
                  </div>
                  {f.decisionNote ? (
                    <div className="muted-line">
                      Decided {date(f.decidedAt)}: {f.decisionNote}
                    </div>
                  ) : null}
                </td>
                <td className="asset-wrap">{f.company ?? "—"}</td>
                <td className="billing-nowrap">{date(f.createdAt)}</td>
                <td>
                  <Badge tone={FINDING[f.status]?.tone ?? "neutral"}>
                    {FINDING[f.status]?.label ?? f.status}
                  </Badge>
                </td>
                <td className="hub-row-actions">
                  {f.status === "open" ? (
                    <>
                      <Button
                        variant="secondary"
                        type="button"
                        disabled={busy}
                        onClick={() => void clear(f)}
                      >
                        Not fraud
                      </Button>
                      <Button
                        variant="ghost"
                        type="button"
                        disabled={busy}
                        onClick={() => void confirm(f)}
                      >
                        Confirm fraud
                      </Button>
                    </>
                  ) : null}
                </td>
              </tr>
            ))}
          />
        )}
      </div>
    </section>
  );
}

/**
 * Control Room → Partners → Adjustments (design 9.12): a correction to a partner's commission, proposed by one operator
 * and approved by another. It counts in the month it is approved, so it is booked with that month.
 */
export function AdjustmentsPanel({
  rows,
  choices,
  me,
}: {
  rows: AdjustmentRow[];
  choices: AdjustmentChoices;
  me: string;
}) {
  const { write, busy } = useWrite();
  const blank = { partnerId: "", programme: "referral", attributionId: "", amount: "", reason: "" };
  const [form, setForm] = useState(blank);
  const companies = choices.attributions.filter(
    (a) => a.partnerId === form.partnerId,
  );
  async function reject(a: AdjustmentRow) {
    const note = await askText({
      title: `Reject the adjustment for ${a.partner}?`,
      message: "Nothing is added to the commission ledger.",
      label: "Why",
      confirmLabel: "Reject",
    });
    if (note !== null)
      await write(rejectAdjustmentAction, { id: a.id, note }, "Rejected");
  }
  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="ux-card" aria-label="Propose an adjustment">
        <div className="ux-card-head">
          <h2>Propose an adjustment</h2>
          <span>Another operator approves it</span>
        </div>
        <div className="ux-card-body">
          <form
            className="cr-payout-paid"
            onSubmit={(e) => {
              e.preventDefault();
              void write(proposeAdjustmentAction, form, "Proposed", () =>
                setForm(blank),
              );
            }}
          >
            <SelectField
              id="adj-partner"
              label="Partner"
              value={form.partnerId}
              onChange={(v) =>
                setForm({ ...form, partnerId: v, attributionId: "" })
              }
              options={[
                { value: "", label: "Choose a partner" },
                ...choices.partners.map((p) => ({
                  value: p.id,
                  label: p.name,
                })),
              ]}
            />
            <SelectField
              id="adj-programme"
              label="For"
              value={form.programme}
              onChange={(v) =>
                setForm({ ...form, programme: v, attributionId: "" })
              }
              options={[
                { value: "referral", label: "Referral commission" },
                { value: "support", label: "Support share" },
              ]}
            />
            <SelectField
              id="adj-company"
              label="Company (optional)"
              value={form.attributionId}
              onChange={(v) => setForm({ ...form, attributionId: v })}
              disabled={form.programme === "support"}
              options={[
                { value: "", label: "Not for one company" },
                ...companies.map((a) => ({ value: a.id, label: a.company })),
              ]}
            />
            <AmountField
              id="adj-amount"
              label="Amount"
              currency="LKR"
              help="Negative (with a minus) takes commission back."
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
            />
            <TextField
              id="adj-reason"
              label="Reason"
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
              maxLength={500}
            />
            <Button variant="primary" type="submit" disabled={busy}>
              Propose
            </Button>
          </form>
        </div>
      </section>
      <section className="ux-card" aria-label="Adjustments">
        <div className="ux-card-head">
          <h2>Adjustments</h2>
          <span>Waiting ones first</span>
        </div>
        <div className="ux-card-body">
          {rows.length === 0 ? (
            <p className="muted-line">No adjustments yet.</p>
          ) : (
            <PagedTable
              head={
                <tr>
                  <th>Partner</th>
                  <th>Reason</th>
                  <th className="th-num">Amount</th>
                  <th>Proposed</th>
                  <th>Status</th>
                  <th aria-label="Actions" />
                </tr>
              }
              rows={rows.map((a) => (
                <tr key={a.id}>
                  <td className="asset-wrap">
                    {a.partner}
                    {a.company || a.programme === "support" ? (
                      <div className="muted-line">
                        {a.programme === "support" ? "Support share" : a.company}
                      </div>
                    ) : null}
                  </td>
                  <td className="asset-wrap">
                    {a.reason}
                    {a.decisionNote ? (
                      <div className="muted-line">{a.decisionNote}</div>
                    ) : null}
                  </td>
                  <td className="td-num billing-nowrap">{lkr(a.amount)}</td>
                  <td className="billing-nowrap">{date(a.proposedAt)}</td>
                  <td>
                    <Badge tone={ADJUSTMENT[a.status]?.tone ?? "neutral"}>
                      {ADJUSTMENT[a.status]?.label ?? a.status}
                    </Badge>
                  </td>
                  <td className="hub-row-actions">
                    {a.status === "proposed" ? (
                      a.proposedBy === me ? (
                        <span className="muted-line">
                          Another operator decides
                        </span>
                      ) : (
                        <>
                          <Button
                            variant="primary"
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void write(
                                approveAdjustmentAction,
                                { id: a.id },
                                "Approved",
                              )
                            }
                          >
                            Approve
                          </Button>
                          <Button
                            variant="ghost"
                            type="button"
                            disabled={busy}
                            onClick={() => void reject(a)}
                          >
                            Reject
                          </Button>
                        </>
                      )
                    ) : null}
                  </td>
                </tr>
              ))}
            />
          )}
        </div>
      </section>
    </div>
  );
}
