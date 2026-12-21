"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  approveAttributionAction,
  closeAttributionAction,
  decideDisputeAction,
  proposeAttributionAction,
} from "@/app/actions/referrals";
import { pushStatusToast } from "@/components/layout/status-toast";
import { askText } from "@/components/ui/ask";
import { Badge, Button } from "@/components/ui/bookone-ui";
import { withFormPending } from "@/components/ui/form-busy";
import { PagedTable } from "@/components/ui/paged-table";
import { SelectField } from "@/components/ui/select-field";
import { SearchField, TextAreaField } from "@/components/ui/text-field";
import type {
  AttributionRow,
  CommissionEntryRow,
  CommissionTotals,
  DisputeRow,
} from "@/lib/referrals";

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

const STATUS: Record<string, { label: string; tone: Tone }> = {
  proposed: { label: "To approve", tone: "warning" },
  pending: { label: "Not paid yet", tone: "info" },
  active: { label: "Locked", tone: "success" },
  ended: { label: "Ended", tone: "neutral" },
  void: { label: "Void", tone: "neutral" },
};
const SOURCE: Record<string, string> = {
  lead: "Registered lead",
  code: "Code",
  link: "Link",
  manual: "Manual",
};
const END_REASON: Record<string, string> = {
  dispute_upheld: "Dispute upheld",
  replaced_by_lead: "A registered lead came first",
  self_referral: "Self-referral",
};
const ENTRY: Record<string, string> = {
  accrue: "Earned",
  release: "Released",
  clawback: "Taken back",
  adjust: "Adjustment",
  payout: "Paid out",
  payout_return: "Payout returned",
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
        pushStatusToast({ kind: "success", message: done });
        after?.();
        router.refresh();
      });
    } finally {
      setBusy(false);
    }
  }
  return { write, busy };
}

/** Control Room → Partners → Attributions (design 9.3): who brought each company, manual attributions with four eyes. */
export function AttributionsPanel({
  rows,
  companies,
  partners,
  me,
}: {
  rows: AttributionRow[];
  companies: Array<{ id: string; name: string }>;
  partners: Array<{ id: string; name: string }>;
  me: string;
}) {
  const { write, busy } = useWrite();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [form, setForm] = useState({
    tenantId: "",
    partnerId: "",
    reason: "",
    evidence: "",
  });
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (!status || r.status === status) &&
        (!q ||
          r.company.toLowerCase().includes(q) ||
          r.partner.toLowerCase().includes(q)),
    );
  }, [rows, query, status]);

  async function close(r: AttributionRow) {
    const reason = await askText({
      title:
        r.status === "active"
          ? `End ${r.company}'s attribution?`
          : `Void ${r.company}'s attribution?`,
      message:
        r.status === "active"
          ? "Commission stops for payments from today. Commission already earned stays; correct it with an adjustment if it was wrong."
          : "The company is no longer attributed to this partner. A stronger source or another code can then attribute it.",
      label: "Reason",
      placeholder: "self_referral, moved_to_reseller, company_closed…",
      confirmLabel: r.status === "active" ? "End" : "Void",
      tone: "warning",
    });
    if (reason !== null)
      await write(
        closeAttributionAction,
        { attributionId: r.id, reason },
        r.status === "active" ? "Attribution ended" : "Attribution void",
      );
  }

  return (
    <div className="stack" style={{ gap: 12 }}>
      <form
        className="ux-card cr-attribution-form"
        onSubmit={(e) => {
          e.preventDefault();
          void write(
            proposeAttributionAction,
            form,
            "Proposed. A second operator approves it.",
            () =>
              setForm({
                tenantId: "",
                partnerId: "",
                reason: "",
                evidence: "",
              }),
          );
        }}
      >
        <div className="ux-card-head">
          <h2>Record a referral</h2>
          <span>Needs a second operator</span>
        </div>
        <div className="ux-card-body">
          <div className="hub-grid">
            <SelectField
              id="attr-company"
              label="Company"
              value={form.tenantId}
              onChange={(v) => setForm({ ...form, tenantId: v })}
              options={[
                { value: "", label: "Choose a company" },
                ...companies.map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
            <SelectField
              id="attr-partner"
              label="Referrer"
              value={form.partnerId}
              onChange={(v) => setForm({ ...form, partnerId: v })}
              options={[
                { value: "", label: "Choose a live referrer" },
                ...partners.map((p) => ({ value: p.id, label: p.name })),
              ]}
            />
          </div>
          <div className="hub-grid">
            <TextAreaField
              id="attr-reason"
              label="Reason"
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
              rows={2}
              maxLength={500}
            />
            <TextAreaField
              id="attr-evidence"
              label="Evidence"
              value={form.evidence}
              onChange={(e) => setForm({ ...form, evidence: e.target.value })}
              rows={2}
              maxLength={1000}
              placeholder="The introduction email of 3 March, from … to …"
            />
          </div>
          <div className="hub-form-actions">
            <span className="muted-line">
              Before the company&apos;s first payment only; it locks at the
              first cleared payment like any other.
            </span>
            <Button
              variant="primary"
              type="submit"
              disabled={
                busy ||
                !form.tenantId ||
                !form.partnerId ||
                form.reason.trim().length < 5 ||
                form.evidence.trim().length < 5
              }
            >
              Propose
            </Button>
          </div>
        </div>
      </form>
      <div className="cr-filters">
        <SearchField
          id="attr-q"
          label="Search"
          value={query}
          onChange={setQuery}
          placeholder="Company or partner"
        />
        <SelectField
          id="attr-status"
          label="Status"
          value={status}
          onChange={setStatus}
          options={[
            { value: "", label: "All statuses" },
            ...Object.entries(STATUS).map(([value, s]) => ({
              value,
              label: s.label,
            })),
          ]}
        />
      </div>
      {shown.length === 0 ? (
        <div className="ux-empty">
          <p>No attributions.</p>
        </div>
      ) : (
        <PagedTable
          head={
            <tr>
              <th>Company</th>
              <th>Referrer</th>
              <th>Status</th>
              <th>Since</th>
              <th className="th-num">Earned</th>
              <th aria-label="Actions" />
            </tr>
          }
          rows={shown.map((r) => {
            const s = STATUS[r.status] ?? {
              label: r.status,
              tone: "neutral" as Tone,
            };
            return (
              <tr key={r.id}>
                <td className="asset-wrap">{r.company}</td>
                <td className="asset-wrap">
                  {r.partner}
                  <div className="muted-line">
                    {SOURCE[r.source] ?? r.source}
                    {r.source === "manual" && r.reason ? ` · ${r.reason}` : ""}
                  </div>
                </td>
                <td>
                  <Badge tone={s.tone}>{s.label}</Badge>
                  {r.endReason ? (
                    <div className="muted-line">
                      {END_REASON[r.endReason] ?? r.endReason}
                    </div>
                  ) : null}
                </td>
                <td className="billing-nowrap">
                  {date(r.lockedAt ?? r.startedAt)}
                </td>
                <td className="td-num billing-nowrap">
                  {lkr(r.earned)}
                  <div className="muted-line">at {r.ratePct}%</div>
                </td>
                <td className="hub-row-actions">
                  {r.status === "proposed" ? (
                    <Button
                      variant="secondary"
                      type="button"
                      disabled={busy || r.createdBy === me}
                      title={
                        r.createdBy === me
                          ? "Another operator approves what you proposed."
                          : undefined
                      }
                      onClick={() =>
                        void write(
                          approveAttributionAction,
                          { attributionId: r.id },
                          "Attribution approved",
                        )
                      }
                    >
                      Approve
                    </Button>
                  ) : null}
                  {["proposed", "pending", "active"].includes(r.status) ? (
                    <Button
                      variant="ghost"
                      type="button"
                      disabled={busy}
                      onClick={() => void close(r)}
                    >
                      {r.status === "active" ? "End" : "Void"}
                    </Button>
                  ) : null}
                </td>
              </tr>
            );
          })}
        />
      )}
    </div>
  );
}

/** Control Room → Partners → Disputes (design 9.10): "I wasn't referred by them" and partner claims. */
export function DisputesPanel({ rows }: { rows: DisputeRow[] }) {
  const { write, busy } = useWrite();
  async function decide(d: DisputeRow, verdict: "upheld" | "rejected") {
    const decision = await askText({
      title:
        verdict === "upheld"
          ? `Uphold: ${d.company} was not referred by ${d.partner}`
          : `Reject: ${d.company} stays with ${d.partner}`,
      message:
        verdict === "upheld"
          ? "The attribution is void (before the first payment) or ends (after it). Commission already earned stays until you adjust it."
          : "The attribution stays as it is.",
      label: "Decision and why",
      confirmLabel: verdict === "upheld" ? "Uphold" : "Reject",
      tone: verdict === "upheld" ? "warning" : "primary",
    });
    if (decision !== null)
      await write(
        decideDisputeAction,
        { disputeId: d.id, verdict, decision },
        verdict === "upheld" ? "Dispute upheld" : "Dispute rejected",
      );
  }
  return rows.length === 0 ? (
    <div className="ux-empty">
      <p>No disputes.</p>
    </div>
  ) : (
    <PagedTable
      head={
        <tr>
          <th>Company</th>
          <th>Referrer</th>
          <th>Raised by</th>
          <th>What they say</th>
          <th>Status</th>
          <th aria-label="Actions" />
        </tr>
      }
      rows={rows.map((d) => (
        <tr key={d.id}>
          <td className="asset-wrap">{d.company}</td>
          <td className="asset-wrap">{d.partner}</td>
          <td>
            {d.raisedByKind === "customer" ? "The company" : "A partner"}
            <div className="muted-line">{date(d.createdAt)}</div>
          </td>
          <td className="asset-wrap cr-dispute-text">
            {d.statement}
            {d.decision ? (
              <div className="muted-line">Decision: {d.decision}</div>
            ) : null}
          </td>
          <td>
            <Badge
              tone={
                d.status === "open"
                  ? "warning"
                  : d.status === "upheld"
                    ? "success"
                    : "neutral"
              }
            >
              {d.status === "open"
                ? "Open"
                : d.status === "upheld"
                  ? "Upheld"
                  : "Rejected"}
            </Badge>
          </td>
          <td className="hub-row-actions">
            {d.status === "open" ? (
              <>
                <Button
                  variant="secondary"
                  type="button"
                  disabled={busy}
                  onClick={() => void decide(d, "upheld")}
                >
                  Uphold
                </Button>
                <Button
                  variant="ghost"
                  type="button"
                  disabled={busy}
                  onClick={() => void decide(d, "rejected")}
                >
                  Reject
                </Button>
              </>
            ) : null}
          </td>
        </tr>
      ))}
    />
  );
}

/** Control Room → Partners → a partner → Commission: the ledger (read-only; adjustments and payouts come with payout runs). */
export function PartnerCommissionPanel({
  totals,
  entries,
}: {
  totals: CommissionTotals;
  entries: CommissionEntryRow[];
}) {
  return (
    <div className="stack cr-commission" style={{ gap: 12 }}>
      <div className="hub-stats">
        <div className="hub-stat">
          <span>Earned</span>
          <strong>{lkr(totals.accrued)}</strong>
        </div>
        <div className="hub-stat">
          <span>In the hold</span>
          <strong>{lkr(totals.held)}</strong>
        </div>
        <div className="hub-stat">
          <span>Taken back</span>
          <strong>{lkr(totals.clawedBack)}</strong>
        </div>
        <div className="hub-stat">
          <span>Paid out</span>
          <strong>{lkr(totals.paidOut)}</strong>
        </div>
        <div className="hub-stat">
          <span>Payable now</span>
          <strong>{lkr(totals.balance)}</strong>
        </div>
      </div>
      {entries.length === 0 ? (
        <div className="ux-empty">
          <p>No commission yet.</p>
        </div>
      ) : (
        <PagedTable
          head={
            <tr>
              <th>Date</th>
              <th>What</th>
              <th>Company</th>
              <th className="th-num">On</th>
              <th className="th-num">Amount</th>
              <th>Released on</th>
            </tr>
          }
          rows={entries.map((e) => (
            <tr key={e.id}>
              <td className="billing-nowrap">{date(e.createdAt)}</td>
              <td>{ENTRY[e.kind] ?? e.kind}</td>
              <td className="asset-wrap">{e.company}</td>
              <td className="td-num">
                {e.basis ? `${lkr(e.basis)} × ${e.ratePct}%` : ""}
              </td>
              <td className="td-num">
                {e.kind === "clawback" ? `−${lkr(e.amount)}` : lkr(e.amount)}
              </td>
              <td className="billing-nowrap">
                {e.kind === "accrue" ? date(e.releaseOn) : ""}
              </td>
            </tr>
          ))}
        />
      )}
    </div>
  );
}
