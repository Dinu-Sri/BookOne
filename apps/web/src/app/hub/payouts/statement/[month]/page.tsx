import { notFound, redirect } from "next/navigation";
import { PrintButton } from "@/components/billing/print-button";
import { FormBackLink } from "@/components/ui/form-shell";
import { formatPriceText } from "@/lib/billing-words";
import { hubContext } from "@/lib/partner-hub-session";
import { partnerStatement } from "@/lib/partner-payouts";

export const metadata = { title: "Commission statement · Partner Hub" };
export const dynamic = "force-dynamic";

const monthName = (m: string) =>
  new Date(`${m}-15T12:00:00`).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
  });

/**
 * Partner Hub → Payouts → a month's commission statement, printable (the browser saves it as a PDF), beside the CSV
 * (docs/PARTNER_PROGRAMME_DESIGN.md 9.5, 9.11). Members who can see money, signed in with two-factor.
 */
export default async function HubStatementPage({
  params,
}: {
  params: Promise<{ month: string }>;
}) {
  const { month } = await params;
  if (!/^\d{4}-\d{2}$/.test(month)) notFound();
  const ctx = await hubContext();
  if (!ctx) redirect(`/login?from=/hub/payouts/statement/${month}`);
  if (!ctx.current) redirect("/hub");
  if (!ctx.user.twoFactor) redirect("/hub/security");
  let st;
  try {
    st = await partnerStatement(ctx.current.partnerId, ctx.user.userId, month);
  } catch {
    notFound();
  }
  return (
    <div className="hub-page hub-statement">
      <div className="billing-invoice-actions">
        <FormBackLink href="/hub/payouts" parent="Payouts" />
      </div>
      <header className="ux-head billing-invoice-actions">
        <div className="ux-head-text">
          <h1 className="page-title">
            Commission statement, {monthName(month)}
          </h1>
          <p>Print it, or save it as a PDF from the print window.</p>
        </div>
        <PrintButton />
      </header>
      <article
        className="ux-card billing-invoice"
        aria-labelledby="statement-title"
      >
        <div className="ux-card-body stack" style={{ gap: 20 }}>
          <header className="billing-invoice-head">
            <div>
              <h2 id="statement-title">Commission statement</h2>
              <p>
                <strong>{st.partner}</strong>
                <br />
                {monthName(month)}
              </p>
            </div>
            <div>
              <p>
                From <strong>BookOne</strong>
              </p>
            </div>
          </header>
          <dl className="billing-invoice-totals">
            <dt>Opening payable balance</dt>
            <dd>{formatPriceText(st.opening)}</dd>
          </dl>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">What</th>
                  <th scope="col">Company</th>
                  <th scope="col" className="th-num">
                    Basis
                  </th>
                  <th scope="col" className="th-num">
                    Rate
                  </th>
                  <th scope="col" className="th-num">
                    Amount
                  </th>
                  <th scope="col" className="th-num">
                    Withholding tax
                  </th>
                </tr>
              </thead>
              <tbody>
                {st.rows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="muted-line">
                      Nothing this month.
                    </td>
                  </tr>
                ) : (
                  st.rows.map((r, i) => (
                    <tr key={i}>
                      <td>{r.date}</td>
                      <td className="asset-wrap">
                        {r.what}
                        {r.note ? (
                          <span className="muted-line"> · {r.note}</span>
                        ) : null}
                      </td>
                      <td className="asset-wrap">{r.company || "—"}</td>
                      <td className="td-num">
                        {r.basis ? formatPriceText(r.basis) : "—"}
                      </td>
                      <td className="td-num">
                        {r.ratePct ? `${r.ratePct} %` : "—"}
                      </td>
                      <td className="td-num">{formatPriceText(r.amount)}</td>
                      <td className="td-num">
                        {r.withholding ? formatPriceText(r.withholding) : "—"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <dl className="billing-invoice-totals">
            <dt className="is-total">Closing payable balance</dt>
            <dd className="is-total">{formatPriceText(st.closing)}</dd>
          </dl>
          <p className="muted-line">
            Companies that asked not to be named are shown without their name.
            Withholding tax kept on a payout is paid to the Inland Revenue
            Department on your behalf.
          </p>
        </div>
      </article>
    </div>
  );
}
