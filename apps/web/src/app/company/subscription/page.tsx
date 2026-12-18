import { redirect } from "next/navigation";
import { getTenantInfo } from "@/app/actions/workspace";
import { BookOneShell } from "@/components/layout/bookone-shell";
import { SubscriptionHistory } from "@/components/company/subscription-history";
import { Badge } from "@/components/ui/bookone-ui";
import {
  daysUntil,
  formatPriceText,
  periodLabel,
  subscriptionStatusLabel,
  subscriptionStatusMeaning,
  subscriptionStatusTone,
} from "@/lib/billing-words";
import { isPlatformAdmin } from "@/lib/platform-admin";
import { listPrices, subscriptionForTenant } from "@/lib/platform-billing";

export const metadata = { title: "Subscription" };
export const dynamic = "force-dynamic";

const day = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Colombo",
      })
    : "";

/**
 * Settings → Subscription (P0b, docs/PARTNER_PROGRAMME_DESIGN.md 6.5, 6.11): the company's BookOne licence, what it
 * includes, its trial and the companies on it. Read only: BookOne keeps the subscription. Owners and admins.
 */
export default async function CompanySubscriptionPage() {
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect("/login?from=/company/subscription");
  }
  if (
    tenant.userRole !== "owner" &&
    tenant.userRole !== "admin" &&
    !isPlatformAdmin(tenant)
  )
    redirect("/?denied=1");

  const [sub, prices] = await Promise.all([
    subscriptionForTenant(tenant.id),
    listPrices().catch(() => []),
  ]);
  const current = (code: string, period: string) =>
    prices.find(
      (p) =>
        p.productCode === code &&
        p.audience === "public" &&
        p.period === period &&
        p.standing === "current",
    );
  const licenceMonth = current("licence", "month");
  const licenceYear = current("licence", "year");
  const extraMonth = current("extra_company", "month");
  const isExtra = Boolean(sub && sub.tenantId !== tenant.id);
  const openExtras = (sub?.items ?? []).filter(
    (i) => i.productCode === "extra_company" && !i.endsAt,
  );
  const left = sub?.status === "trial" ? daysUntil(sub.trialEndsAt) : null;

  return (
    <BookOneShell active="Subscription" tenant={tenant}>
      <div className="workspace ux-page">
        <header className="ux-head">
          <div className="ux-head-text">
            <h1 className="page-title">Subscription</h1>
            <p>
              Your BookOne licence: what it includes, its status and the
              companies on it.
            </p>
          </div>
        </header>

        <section className="ux-card">
          <div className="ux-card-head">
            <h2>Status</h2>
            {sub ? (
              <Badge tone={subscriptionStatusTone(sub.status)}>
                {subscriptionStatusLabel(sub.status)}
              </Badge>
            ) : null}
          </div>
          <div className="ux-card-body">
            {!sub ? (
              <div className="ux-empty">
                <p>
                  This company has no BookOne subscription yet. Everything
                  works. BookOne will set it up with you.
                </p>
              </div>
            ) : (
              <div className="ux-rows">
                <div className="ux-row">
                  <div className="ux-row-text">
                    <strong>{subscriptionStatusLabel(sub.status)}</strong>
                    <span>{subscriptionStatusMeaning(sub.status)}</span>
                  </div>
                </div>
                {sub.status === "trial" && sub.trialEndsAt ? (
                  <div className="ux-row">
                    <div className="ux-row-text">
                      <strong>Trial ends {day(sub.trialEndsAt)}</strong>
                      <span>
                        {left !== null && left > 1
                          ? `${left} days left. `
                          : "Ends today. "}
                        Then the company becomes read-only until it subscribes.
                        Nothing is deleted.
                      </span>
                    </div>
                  </div>
                ) : null}
                {isExtra ? (
                  <div className="ux-row">
                    <div className="ux-row-text">
                      <strong>
                        Extra company on {sub.tenantName}&apos;s licence
                      </strong>
                      <span>
                        This company is billed with {sub.tenantName}, and
                        follows its status.
                      </span>
                    </div>
                  </div>
                ) : null}
                {sub.status !== "complimentary" && !isExtra ? (
                  <div className="ux-row">
                    <div className="ux-row-text">
                      <strong>
                        Billed{" "}
                        {sub.billingPeriod === "year" ? "yearly" : "monthly"}
                      </strong>
                      <span>
                        {licenceMonth
                          ? `${formatPriceText(licenceMonth.amount)} ${periodLabel("month")}`
                          : ""}
                        {licenceYear
                          ? ` or ${formatPriceText(licenceYear.amount)} ${periodLabel("year")} (two months free)`
                          : ""}
                        , plus VAT.
                      </span>
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </section>

        <section className="ux-card">
          <div className="ux-card-head">
            <h2>What the licence includes</h2>
            <span>One licence, everything included</span>
          </div>
          <div className="ux-card-body">
            <ul className="subscription-includes">
              <li>
                One company with every module: accounting, sales, purchases,
                tax, inventory, POS, rental, assets and e-commerce
              </li>
              <li>Unlimited users, brands, locations and POS terminals</li>
              <li>One brand website</li>
              <li>
                AgentBridge, the Commerce API, CoreGuard checks, backups and
                updates
              </li>
              <li>
                Another company is an extra company
                {extraMonth
                  ? ` (${formatPriceText(extraMonth.amount)} ${periodLabel("month")} plus VAT)`
                  : ""}{" "}
                on this licence
              </li>
            </ul>
          </div>
        </section>

        {openExtras.length > 0 ? (
          <section className="ux-card">
            <div className="ux-card-head">
              <h2>Companies on this licence</h2>
              <span>{openExtras.length + 1}</span>
            </div>
            <div className="ux-card-body">
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Company</th>
                      <th>On the licence</th>
                      <th>Since</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>{sub?.tenantName}</td>
                      <td>Licence company</td>
                      <td>{day(sub?.createdAt ?? null)}</td>
                    </tr>
                    {openExtras.map((i) => (
                      <tr key={i.id}>
                        <td>{i.relatedTenantName ?? "Company"}</td>
                        <td>Extra company</td>
                        <td>{day(i.startsAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        ) : null}

        {sub?.status === "complimentary" ? null : (
          <section className="ux-card">
            <div className="ux-card-head">
              <h2>Paying BookOne</h2>
            </div>
            <div className="ux-card-body">
              <p className="ux-muted">
                Invoices and online payment are coming. To subscribe, change how
                you are billed or ask about your account, contact BookOne
                support. If a BookOne partner set BookOne up for you, contact
                them first.
              </p>
            </div>
          </section>
        )}

        {sub && sub.history.length > 0 ? (
          <section className="ux-card">
            <div className="ux-card-head">
              <h2>History</h2>
              <span>Every change of status</span>
            </div>
            <div className="ux-card-body">
              <SubscriptionHistory
                rows={sub.history.map((h) => ({ ...h, actor: null }))}
              />
            </div>
          </section>
        ) : null}
      </div>
    </BookOneShell>
  );
}
