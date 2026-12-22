"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  approvePayoutRunAction,
  bookCommissionAction,
  cancelPayoutRunAction,
  draftPayoutRunAction,
  markPayoutRunPaidAction,
  placeHoldAction,
  recordReturnedTransferAction,
  releaseHoldAction,
  removePayoutLineAction,
  savePayoutSettingsAction,
  secondApprovePayoutRunAction,
} from "@/app/actions/partner-payouts";
import { pushStatusToast } from "@/components/layout/status-toast";
import { askText } from "@/components/ui/ask";
import { Badge, Button } from "@/components/ui/bookone-ui";
import { DateField } from "@/components/ui/date-field";
import { withFormPending } from "@/components/ui/form-busy";
import { PagedTable } from "@/components/ui/paged-table";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import type {
  HoldRow,
  PayableRow,
  PayoutLineRow,
  PayoutRunRow,
  PayoutSettings,
} from "@/lib/partner-payouts";

type Result = { ok: true; message?: string } | { ok: false; error: string };
type Tone = "neutral" | "success" | "warning" | "danger" | "info";

const date = (iso: string | null) =>
  iso
    ? new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString(
        "en-GB",
        {
          day: "numeric",
          month: "short",
          year: "numeric",
          timeZone: "Asia/Colombo",
        },
      )
    : "";
const lkr = (v: string) =>
  `LKR ${Number(v).toLocaleString("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const today = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Colombo" });

const RUN: Record<string, { label: string; tone: Tone }> = {
  draft: { label: "Draft", tone: "neutral" },
  checked: { label: "Second approval", tone: "warning" },
  approved: { label: "Approved", tone: "info" },
  paid: { label: "Paid", tone: "success" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};
const LINE: Record<string, { label: string; tone: Tone }> = {
  included: { label: "In the run", tone: "info" },
  removed: { label: "Left out", tone: "neutral" },
  paid: { label: "Paid", tone: "success" },
  returned: { label: "Returned", tone: "danger" },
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

/** Control Room → Partners → Payouts (design 9.7): who can be paid, runs with four eyes above the limit, holds. */
export function PayoutsPanel({
  payable,
  runs,
  lines,
  holds,
  settings,
  me,
}: {
  payable: PayableRow[];
  runs: PayoutRunRow[];
  lines: Record<string, PayoutLineRow[]>;
  holds: HoldRow[];
  settings: PayoutSettings;
  me: string;
}) {
  const { write, busy } = useWrite();
  const [payDate, setPayDate] = useState(today());
  // The run whose partners are shown: the one the operator chose, else the open run (also right after drafting one).
  const [chosen, setOpen] = useState<string | null | undefined>(undefined);
  const open =
    chosen !== undefined
      ? chosen
      : (runs.find((r) => ["draft", "checked", "approved"].includes(r.status))
          ?.id ?? null);
  const [paid, setPaid] = useState({ reference: "", on: today() });
  const ready = payable.filter((p) => !p.blocked);
  const openRun = runs.find((r) => r.id === open) ?? null;
  const hasOpenRun = runs.some((r) =>
    ["draft", "checked", "approved"].includes(r.status),
  );

  async function cancel(r: PayoutRunRow) {
    const reason = await askText({
      title: "Cancel this payout run?",
      message:
        "Nothing has been paid from it. The balances stay with the partners for the next run.",
      label: "Reason",
      confirmLabel: "Cancel run",
      tone: "warning",
    });
    if (reason !== null)
      await write(
        cancelPayoutRunAction,
        { runId: r.id, reason },
        "Run cancelled",
      );
  }
  async function leaveOut(l: PayoutLineRow) {
    const reason = await askText({
      title: `Leave ${l.partner} out of this run?`,
      message: "The balance carries to the next run.",
      label: "Reason",
      confirmLabel: "Leave out",
    });
    if (reason !== null)
      await write(
        removePayoutLineAction,
        { lineId: l.id, reason },
        "Left out of the run",
      );
  }
  async function returned(l: PayoutLineRow) {
    const reason = await askText({
      title: `Did the bank return ${l.partner}'s transfer?`,
      message:
        "The supplier payment is reversed in the billing company, the payout goes back to the partner's balance, and payouts to the partner are held until you release the hold.",
      label: "What the bank said",
      confirmLabel: "Record return",
      tone: "warning",
    });
    if (reason !== null)
      await write(
        recordReturnedTransferAction,
        { lineId: l.id, reason },
        "Return recorded",
      );
  }

  return (
    <div className="stack" style={{ gap: 12 }}>
      <section className="ux-card" aria-label="Who can be paid">
        <div className="ux-card-head">
          <h2>Who can be paid</h2>
          <span>
            Smallest payout {lkr(settings.minimum)} · second approval above{" "}
            {lkr(settings.secondApprovalAbove)}
          </span>
        </div>
        <div className="ux-card-body stack" style={{ gap: 12 }}>
          <div className="cr-payout-actions">
            <DateField
              id="po-date"
              label="Pay date"
              value={payDate}
              onChange={setPayDate}
              compact
            />
            <Button
              variant={hasOpenRun ? "secondary" : "primary"}
              type="button"
              disabled={busy || ready.length === 0 || hasOpenRun || !payDate}
              title={
                hasOpenRun
                  ? "Finish or cancel the open run first."
                  : ready.length === 0
                    ? "No partner can be paid now."
                    : undefined
              }
              onClick={() =>
                void write(draftPayoutRunAction, { payDate }, "Run drafted")
              }
            >
              Draft a run ({ready.length})
            </Button>
            <Button
              variant="secondary"
              type="button"
              disabled={busy}
              onClick={() => void write(bookCommissionAction, {}, "Booked")}
            >
              Book ended months
            </Button>
          </div>
          {payable.length === 0 ? (
            <div className="ux-empty">
              <p>No partner has a balance.</p>
            </div>
          ) : (
            <PagedTable
              head={
                <tr>
                  <th>Partner</th>
                  <th className="th-num">Balance</th>
                  <th className="th-num">Open bills</th>
                  <th className="th-num">This run</th>
                  <th>Account</th>
                  <th>Status</th>
                </tr>
              }
              rows={payable.map((p) => (
                <tr key={p.partnerId}>
                  <td className="asset-wrap">{p.name}</td>
                  <td className="td-num billing-nowrap">{lkr(p.balance)}</td>
                  <td className="td-num billing-nowrap">{lkr(p.openBills)}</td>
                  <td className="td-num billing-nowrap">
                    {p.blocked ? "" : lkr(p.gross)}
                  </td>
                  <td className="billing-nowrap">
                    {p.accountLabel ?? <span className="muted-line">None</span>}
                  </td>
                  <td className="asset-wrap">
                    {p.blocked ? (
                      <span className="muted-line">{p.blocked}</span>
                    ) : (
                      <Badge tone="success">Ready</Badge>
                    )}
                  </td>
                </tr>
              ))}
            />
          )}
        </div>
      </section>

      <section className="ux-card" aria-label="Payout runs">
        <div className="ux-card-head">
          <h2>Payout runs</h2>
          <span>
            Withholding tax is worked out from the partner&apos;s supplier
            settings in the billing company
          </span>
        </div>
        <div className="ux-card-body">
          {runs.length === 0 ? (
            <div className="ux-empty">
              <p>No payout runs yet.</p>
            </div>
          ) : (
            <PagedTable
              head={
                <tr>
                  <th>Pay date</th>
                  <th>Status</th>
                  <th className="th-num">Partners</th>
                  <th className="th-num">Gross</th>
                  <th className="th-num">Withholding</th>
                  <th className="th-num">To the bank</th>
                  <th aria-label="Actions" />
                </tr>
              }
              rows={runs.map((r) => {
                const s = RUN[r.status] ?? {
                  label: r.status,
                  tone: "neutral" as Tone,
                };
                return (
                  <tr key={r.id}>
                    <td className="billing-nowrap">{date(r.payDate)}</td>
                    <td>
                      <Badge tone={s.tone}>{s.label}</Badge>
                      {r.bankReference ? (
                        <div className="muted-line">Ref {r.bankReference}</div>
                      ) : null}
                      {r.cancelReason ? (
                        <div className="muted-line">{r.cancelReason}</div>
                      ) : null}
                    </td>
                    <td className="td-num">{r.lines}</td>
                    <td className="td-num billing-nowrap">{lkr(r.gross)}</td>
                    <td className="td-num billing-nowrap">
                      {lkr(r.withholding)}
                    </td>
                    <td className="td-num billing-nowrap">{lkr(r.net)}</td>
                    <td className="hub-row-actions">
                      {lines[r.id] ? (
                        <Button
                          variant="ghost"
                          type="button"
                          onClick={() => setOpen(open === r.id ? null : r.id)}
                          aria-expanded={open === r.id}
                        >
                          {open === r.id ? "Hide" : "Partners"}
                        </Button>
                      ) : null}
                      {r.status === "draft" ? (
                        <Button
                          variant="secondary"
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void write(
                              approvePayoutRunAction,
                              { runId: r.id },
                              "Approved",
                            )
                          }
                        >
                          Approve
                        </Button>
                      ) : null}
                      {r.status === "checked" ? (
                        <Button
                          variant="secondary"
                          type="button"
                          disabled={busy || r.approvedBy === me}
                          title={
                            r.approvedBy === me
                              ? "Another operator gives the second approval."
                              : undefined
                          }
                          onClick={() =>
                            void write(
                              secondApprovePayoutRunAction,
                              { runId: r.id },
                              "Second approval given",
                            )
                          }
                        >
                          Second approval
                        </Button>
                      ) : null}
                      {r.status === "approved" ? (
                        <a
                          className="button secondary"
                          href={`/api/partners/payouts/${r.id}/bank-file`}
                        >
                          Bank file
                        </a>
                      ) : null}
                      {["draft", "checked", "approved"].includes(r.status) ? (
                        <Button
                          variant="ghost"
                          type="button"
                          disabled={busy}
                          onClick={() => void cancel(r)}
                        >
                          Cancel
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            />
          )}
        </div>
      </section>

      {openRun && lines[openRun.id] ? (
        <section className="ux-card" aria-label="Partners in the run">
          <div className="ux-card-head">
            <h2>Run of {date(openRun.payDate)}</h2>
            <span>{RUN[openRun.status]?.label ?? openRun.status}</span>
          </div>
          <div className="ux-card-body stack" style={{ gap: 12 }}>
            <PagedTable
              head={
                <tr>
                  <th>Partner</th>
                  <th>Account</th>
                  <th className="th-num">Gross</th>
                  <th className="th-num">Withholding</th>
                  <th className="th-num">Net</th>
                  <th>Status</th>
                  <th aria-label="Actions" />
                </tr>
              }
              rows={lines[openRun.id]!.map((l) => {
                const ls = LINE[l.status] ?? {
                  label: l.status,
                  tone: "neutral" as Tone,
                };
                return (
                  <tr key={l.id}>
                    <td className="asset-wrap">{l.partner}</td>
                    <td className="billing-nowrap">{l.account}</td>
                    <td className="td-num billing-nowrap">{lkr(l.gross)}</td>
                    <td className="td-num billing-nowrap">
                      {lkr(l.withholding)}
                    </td>
                    <td className="td-num billing-nowrap">{lkr(l.net)}</td>
                    <td>
                      <Badge tone={ls.tone}>{ls.label}</Badge>
                      {l.note ? (
                        <div className="muted-line">{l.note}</div>
                      ) : null}
                    </td>
                    <td className="hub-row-actions">
                      {openRun.status === "draft" && l.status === "included" ? (
                        <Button
                          variant="ghost"
                          type="button"
                          disabled={busy}
                          onClick={() => void leaveOut(l)}
                        >
                          Leave out
                        </Button>
                      ) : null}
                      {openRun.status === "paid" && l.status === "paid" ? (
                        <Button
                          variant="ghost"
                          type="button"
                          disabled={busy}
                          onClick={() => void returned(l)}
                        >
                          Returned by bank
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            />
            {openRun.status === "approved" ? (
              <form
                className="cr-payout-paid"
                onSubmit={(e) => {
                  e.preventDefault();
                  void write(
                    markPayoutRunPaidAction,
                    {
                      runId: openRun.id,
                      bankReference: paid.reference,
                      paidOn: paid.on,
                    },
                    "Paid",
                    () => setPaid({ reference: "", on: today() }),
                  );
                }}
              >
                <TextField
                  id={`po-ref-${openRun.id}`}
                  label="Bank reference"
                  value={paid.reference}
                  onChange={(e) =>
                    setPaid({ ...paid, reference: e.target.value })
                  }
                  maxLength={120}
                  help={
                    openRun.bankFileAt
                      ? `Bank file downloaded ${date(openRun.bankFileAt)}`
                      : "Download the bank file and send it first."
                  }
                />
                <DateField
                  id={`po-on-${openRun.id}`}
                  label="Paid on"
                  value={paid.on}
                  onChange={(v) => setPaid({ ...paid, on: v })}
                />
                <Button
                  variant="primary"
                  type="submit"
                  disabled={
                    busy || paid.reference.trim().length < 3 || !paid.on
                  }
                >
                  Mark paid
                </Button>
              </form>
            ) : null}
          </div>
        </section>
      ) : null}

      <HoldsCard holds={holds} payable={payable} />
      <PayoutSettingsCard settings={settings} />
    </div>
  );
}

function HoldsCard({
  holds,
  payable,
}: {
  holds: HoldRow[];
  payable: PayableRow[];
}) {
  const { write, busy } = useWrite();
  const [form, setForm] = useState({ partnerId: "", reason: "" });
  async function release(h: HoldRow) {
    const note = await askText({
      title: `Release the hold on ${h.partner}?`,
      message: "The partner is paid in the next run if nothing else stops it.",
      label: "Why",
      confirmLabel: "Release",
    });
    if (note !== null)
      await write(releaseHoldAction, { holdId: h.id, note }, "Hold released");
  }
  return (
    <section className="ux-card" aria-label="Holds">
      <div className="ux-card-head">
        <h2>Holds</h2>
        <span>No payout while a hold is open</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 12 }}>
        {holds.length === 0 ? (
          <p className="muted-line">No open holds.</p>
        ) : (
          <PagedTable
            head={
              <tr>
                <th>Partner</th>
                <th>Why</th>
                <th>Since</th>
                <th aria-label="Actions" />
              </tr>
            }
            rows={holds.map((h) => (
              <tr key={h.id}>
                <td className="asset-wrap">{h.partner}</td>
                <td className="asset-wrap">
                  {h.reason}
                  <div className="muted-line">
                    {h.source === "returned"
                      ? "Bank returned a payout"
                      : h.source === "fraud"
                        ? "Fraud review: released when its findings are cleared"
                        : "Operator"}
                  </div>
                </td>
                <td className="billing-nowrap">{date(h.createdAt)}</td>
                <td className="hub-row-actions">
                  {h.source === "fraud" ? null : (
                    <Button
                      variant="ghost"
                      type="button"
                      disabled={busy}
                      onClick={() => void release(h)}
                    >
                      Release
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          />
        )}
        <form
          className="cr-payout-paid"
          onSubmit={(e) => {
            e.preventDefault();
            void write(placeHoldAction, form, "Payouts held", () =>
              setForm({ partnerId: "", reason: "" }),
            );
          }}
        >
          <SelectField
            id="hold-partner"
            label="Partner"
            value={form.partnerId}
            onChange={(v) => setForm({ ...form, partnerId: v })}
            options={[
              { value: "", label: "Choose a partner" },
              ...payable.map((p) => ({ value: p.partnerId, label: p.name })),
            ]}
          />
          <TextField
            id="hold-reason"
            label="Reason"
            value={form.reason}
            onChange={(e) => setForm({ ...form, reason: e.target.value })}
            maxLength={500}
          />
          <Button
            variant="secondary"
            type="submit"
            disabled={busy || !form.partnerId || form.reason.trim().length < 3}
          >
            Hold payouts
          </Button>
        </form>
      </div>
    </section>
  );
}

function PayoutSettingsCard({ settings }: { settings: PayoutSettings }) {
  const { write, busy } = useWrite();
  const [s, setS] = useState(settings);
  const num = (v: string) => v.replace(/[^\d.]/g, "").slice(0, 14);
  return (
    <section className="ux-card" aria-label="Payout settings">
      <div className="ux-card-head">
        <h2>Payout settings</h2>
      </div>
      <div className="ux-card-body cr-twofactor-form">
        <TextField
          id="pos-min"
          label="Smallest payout (LKR)"
          inputMode="decimal"
          value={s.minimum}
          onChange={(e) => setS({ ...s, minimum: num(e.target.value) })}
          help="A smaller balance carries forward."
        />
        <TextField
          id="pos-limit"
          label="Second approval above (LKR)"
          inputMode="decimal"
          value={s.secondApprovalAbove}
          onChange={(e) =>
            setS({ ...s, secondApprovalAbove: num(e.target.value) })
          }
          help="A run above this needs a second operator."
        />
        <TextField
          id="pos-exp"
          label="Commission expense account"
          value={s.expenseAccountCode}
          onChange={(e) =>
            setS({
              ...s,
              expenseAccountCode: e.target.value.trim().slice(0, 20),
            })
          }
          help="In the billing company; made on first use."
        />
        <TextField
          id="pos-support"
          label="Support share expense account"
          value={s.supportAccountCode}
          onChange={(e) =>
            setS({
              ...s,
              supportAccountCode: e.target.value.trim().slice(0, 20),
            })
          }
          help="In the billing company; made on first use."
        />
        <TextField
          id="pos-bank"
          label="Bank account paid from"
          value={s.bankAccountCode}
          onChange={(e) =>
            setS({ ...s, bankAccountCode: e.target.value.trim().slice(0, 20) })
          }
          help="Account code in the billing company."
        />
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={() =>
            void write(savePayoutSettingsAction, s, "Settings saved")
          }
        >
          Save
        </Button>
      </div>
    </section>
  );
}
