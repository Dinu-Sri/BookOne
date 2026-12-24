import { redirect } from "next/navigation";
import { getTenantInfo } from "@/app/actions/workspace";
import { BookOneShell } from "@/components/layout/bookone-shell";
import { SubscriptionHistory } from "@/components/company/subscription-history";
import { LegalLink } from "@/components/layout/legal-links";
import { ChoosePlan } from "@/components/company/choose-plan";
import { BuyAiCredits } from "@/components/company/buy-ai-credits";
import { ReferralCard } from "@/components/company/referral-card";
import { CompanyResellerCard } from "@/components/resellers/company-reseller";
import { companyReferral } from "@/lib/referrals";
import { companyPackage } from "@/lib/reseller-work";
import { moduleName } from "@/lib/reseller-words";
import { companyReseller } from "@/lib/resellers";
import { pgClient, withTenantContext } from "@bookone/db";
import { aiMonth } from "@/lib/ai-budget";
import { creditMeter, dayLabel, fmtCredits, readCredits } from "@/lib/ai-credits";
import { Badge } from "@/components/ui/bookone-ui";
import {
  daysUntil,
  formatPriceText,
  invoiceStatusLabel,
  invoiceStatusTone,
  longDate,
  periodLabel,
  periodSpan,
  subscriptionStatusLabel,
  subscriptionStatusMeaning,
  subscriptionStatusTone,
} from "@/lib/billing-words";
import { isPlatformAdmin } from "@/lib/platform-admin";
import { billingSettings, listPrices, subscriptionForTenant } from "@/lib/platform-billing";
import { aiPackOptions, invoiceSettings, listAiCreditLots, listPlatformInvoices } from "@/lib/platform-invoices";
import Link from "next/link";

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
 * includes, its trial and the companies on it. P0c (6.3, 6.12): the owner chooses monthly or yearly and gets the first
 * invoice; BookOne's invoices, how to pay them, and a printable copy. BookOne keeps the subscription. Owners and admins.
 * AI credits (6.7, 6.13): what is left, the credits and their expiry, and buying packs (an invoice; added when paid).
 */
export default async function CompanySubscriptionPage() {
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect("/login?from=/company/subscription");
  }
  // A partner's person in the books never sees the subscription or buys AI credits (access grants, design 8.7).
  if (tenant.externalAccess) redirect("/?denied=1");
  if (
    tenant.userRole !== "owner" &&
    tenant.userRole !== "admin" &&
    !isPlatformAdmin(tenant)
  )
    redirect("/?denied=1");

  const month = aiMonth();
  const [sub, prices, invoicing, packs, credits] = await Promise.all([
    subscriptionForTenant(tenant.id),
    listPrices().catch(() => []),
    invoiceSettings().catch(() => null),
    aiPackOptions().catch(() => []),
    // Gives this month's allowance first when it is due, so the list below shows it.
    withTenantContext(tenant.id, () => readCredits(pgClient(), tenant.id, month)).catch(() => null),
  ]);
  const lots = await listAiCreditLots(tenant.id);
  // BookOne names VAT beside its prices only while it charges VAT (Control Room → Billing → Settings).
  const vatted = (await billingSettings().catch(() => null))?.vatRateBp !== 0;
  const plusVat = vatted ? " + VAT" : "";
  // P1: who the company joined through (design 9.3); an extra company follows its licence company.
  const referral = await companyReferral(tenant.id).catch(() => null);
  // P3: who bills the company when a reseller does (design 11.9); an extra company follows its licence company.
  const reseller = sub && sub.tenantId === tenant.id ? await companyReseller(tenant.id) : null;
  const viaReseller = Boolean(sub?.reseller);
  const pack = viaReseller ? await companyPackage(tenant.id) : null;
  const leftOut = pack?.off ?? [];
  // A company sees the invoices addressed to it: its licence (an extra company's go to its licence company) and its own AI
  // credits.
  const invoices = sub ? await listPlatformInvoices({ tenantId: tenant.id }) : [];
  const openInvoices = invoices.filter((i) => i.status === "open");
  const openPlanInvoices = openInvoices.filter((i) => i.kind === "subscription");
  const openCreditInvoice = openInvoices.find((i) => i.kind === "ai_credits");
  const meter = credits ? creditMeter(credits, { usedLkr: 0, limitLkr: null }, month) : null;
  const canBuyCredits =
    Boolean(sub) && sub?.status !== "cancelled" && Boolean(invoicing?.billingTenantId) && !openCreditInvoice;
  const buyReason = !invoicing?.billingTenantId
    ? "BookOne cannot take AI credit orders yet."
    : openCreditInvoice
      ? `Invoice ${openCreditInvoice.documentNumber} for AI credits is waiting to be paid.`
      : "AI credits cannot be bought for this company.";
  const lotLabel: Record<string, string> = {
    allowance: "Monthly allowance",
    trial: "Trial allowance",
    purchase: "Bought",
    adjustment: "Given by BookOne",
  };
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
  const everPaid = invoices.some((i) => i.status === "paid");
  const canChoosePlan =
    Boolean(sub) &&
    !isExtra &&
    !viaReseller &&
    Boolean(invoicing?.billingTenantId) &&
    openPlanInvoices.length === 0 &&
    (sub?.status === "trial" ||
      (sub?.status === "read_only" && sub?.reason === "trial_ended") ||
      (sub?.status === "active" && !everPaid));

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
                    <span>
                      {viaReseller && sub.status === "trial"
                        ? "Everything works, and goes on working after the trial."
                        : subscriptionStatusMeaning(sub.status)}
                    </span>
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
                        {viaReseller
                          ? `Then ${sub.reseller?.name} bills you.`
                          : "Then the company becomes read-only until it subscribes. Nothing is deleted."}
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
                {sub.status !== "complimentary" && !isExtra && !viaReseller ? (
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
                        {vatted ? ", plus VAT" : ""}.
                      </span>
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </section>

        {reseller ? (
          <CompanyResellerCard
            data={reseller}
            publicPrice={licenceMonth ? `${formatPriceText(licenceMonth.amount)} a month${plusVat}` : null}
            canDecide={tenant.userRole === "owner" || tenant.userRole === "admin"}
          />
        ) : null}

        <section className="ux-card">
          <div className="ux-card-head">
            <h2>What the licence includes</h2>
            <span>{leftOut.length ? "Your reseller chose your package" : "One licence, everything included"}</span>
          </div>
          <div className="ux-card-body">
            {pack && leftOut.length ? (
              <p style={{ marginBottom: 12 }}>
                Not in your package now: <strong>{leftOut.map(moduleName).join(", ")}</strong>. Ask {pack.reseller} to add it. What you entered there is kept.
              </p>
            ) : null}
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
                {extraMonth && !viaReseller
                  ? ` (${formatPriceText(extraMonth.amount)} ${periodLabel("month")}${vatted ? " plus VAT" : ""})`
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

        {sub?.status === "complimentary" || isExtra || !sub || (viaReseller && openInvoices.length === 0) ? null : (
          <section className="ux-card">
            <div className="ux-card-head">
              <h2>Paying BookOne</h2>
              {openInvoices.length > 0 ? (
                <Badge tone="warning">{openInvoices.length} to pay</Badge>
              ) : null}
            </div>
            <div className="ux-card-body stack" style={{ gap: 14 }}>
              {canChoosePlan && licenceMonth && licenceYear ? (
                <>
                  <p className="ux-muted">
                    Choose how you want to be billed. BookOne issues your first
                    invoice now
                    {sub.status === "trial" ? ", for the period that starts when your trial ends" : ""}
                    ; paying it keeps everything working. How to cancel and
                    when money is returned: <LegalLink page="refunds" />.
                  </p>
                  <ChoosePlan
                    monthly={`${formatPriceText(licenceMonth.amount)}${plusVat}`}
                    yearly={`${formatPriceText(licenceYear.amount)}${plusVat}`}
                    canChoose={tenant.userRole === "owner" || isPlatformAdmin(tenant)}
                  />
                </>
              ) : null}
              {openInvoices.map((i) => (
                <div className="ux-row" key={i.id}>
                  <div className="ux-row-text">
                    <strong>
                      Invoice {i.documentNumber}: {formatPriceText(i.balance)} due{" "}
                      {longDate(i.dueDate)}
                    </strong>
                    <span>
                      {i.kind === "ai_credits"
                        ? "AI credits. They are added as soon as BookOne records your payment."
                        : i.daysOverdue > 0
                          ? `${i.daysOverdue} days overdue. After ${invoicing?.readOnlyAfterDays ?? 30} days the company becomes read-only; nothing is ever deleted.`
                          : "Pay by the due date to keep everything working."}
                    </span>
                  </div>
                  <Link className="button secondary" href={`/company/subscription/invoices/${i.id}`}>
                    View invoice
                  </Link>
                </div>
              ))}
              {openInvoices.length > 0 && invoicing?.howToPay ? (
                <div>
                  <h3 className="billing-invoice-subtitle">How to pay</h3>
                  <p className="billing-how-to-pay">{invoicing.howToPay}</p>
                  <p className="ux-muted">
                    Quote the invoice number as the reference. BookOne records
                    your payment and the company stays (or becomes) active.
                  </p>
                </div>
              ) : null}
              {!canChoosePlan && openInvoices.length === 0 ? (
                <p className="ux-muted">
                  {everPaid
                    ? "Nothing to pay. BookOne sends the next invoice when this period ends."
                    : "To subscribe, change how you are billed or ask about your account, contact BookOne support. If a BookOne partner set BookOne up for you, contact them first."}
                </p>
              ) : null}
            </div>
          </section>
        )}

        {credits ? (
          <section className="ux-card" aria-label="AI credits">
            <div className="ux-card-head">
              <h2>AI credits</h2>
              {meter && meter.state !== "ok" ? (
                <Badge tone={meter.state === "over" ? "danger" : "warning"}>
                  {meter.state === "over" ? "Used up" : "Running low"}
                </Badge>
              ) : null}
            </div>
            <div className="ux-card-body stack" style={{ gap: 14 }}>
              <div className="ux-rows">
                <div className="ux-row">
                  <div className="ux-row-text">
                    <strong>{fmtCredits(credits.available)} credits left</strong>
                    <span>
                      1 credit = LKR 1 of AI use. The{" "}
                      {credits.trial ? "trial's" : "monthly"} allowance is used
                      first ({fmtCredits(credits.allowanceLeft)} of{" "}
                      {fmtCredits(credits.allowance)} left
                      {credits.trial ? "" : `, renewed ${dayLabel(credits.renewsOn)}`}
                      ), then bought credits, oldest first (
                      {fmtCredits(credits.purchasedLeft)} left).
                    </span>
                  </div>
                </div>
              </div>
              {meter?.message ? <p className="ux-muted">{meter.message}</p> : null}
              {packs.length > 0 ? (
                <>
                  <p className="ux-muted">
                    Need more? Buy a pack: BookOne issues an invoice now and adds
                    the credits when it is paid. Bought credits stay valid for 12
                    months and are not refundable, except as{" "}
                    <LegalLink page="refunds" /> says.
                  </p>
                  <BuyAiCredits
                    packs={packs.map((p) => ({
                      code: p.code,
                      label: `${p.credits.toLocaleString("en-LK")} credits · ${formatPriceText(p.price)}${plusVat}`,
                    }))}
                    canBuy={canBuyCredits}
                    reason={buyReason}
                  />
                </>
              ) : null}
              {lots.length > 0 ? (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Credits</th>
                        <th className="th-num">Given</th>
                        <th className="th-num">Left</th>
                        <th>Valid until</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lots.slice(0, 10).map((l) => (
                        <tr key={l.id}>
                          <td className="asset-wrap">
                            {lotLabel[l.source] ?? l.source}
                            {l.documentNumber ? ` · ${l.documentNumber}` : ""}
                            {l.source === "adjustment" && l.note ? ` · ${l.note}` : ""}
                          </td>
                          <td className="td-num">{fmtCredits(l.credits)}</td>
                          <td className="td-num">{fmtCredits(l.credits - l.used)}</td>
                          <td className="billing-nowrap">{longDate(l.expiresAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {referral && sub && !viaReseller && sub.tenantId === tenant.id && sub.status !== "complimentary" ? (
          <ReferralCard
            attribution={referral.attribution}
            canEnterCode={referral.canEnterCode}
            canEdit={tenant.userRole === "owner" || tenant.userRole === "admin" || isPlatformAdmin(tenant)}
          />
        ) : null}

        {invoices.length > 0 ? (
          <section className="ux-card subscription-invoices">
            <div className="ux-card-head">
              <h2>Invoices</h2>
              <span>{invoices.length}</span>
            </div>
            <div className="ux-card-body">
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Invoice</th>
                      <th>Period</th>
                      <th>Due</th>
                      <th className="th-num">Total</th>
                      <th>Status</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {invoices.map((i) => (
                      <tr key={i.id}>
                        <td className="billing-nowrap">{i.documentNumber}</td>
                        <td className="asset-wrap">{i.kind === "ai_credits" ? "AI credits" : periodSpan(i.periodStart, i.periodEnd) || "—"}</td>
                        <td className="billing-nowrap">{longDate(i.dueDate)}</td>
                        <td className="td-num">{formatPriceText(i.total)}</td>
                        <td>
                          <Badge tone={invoiceStatusTone(i.status, i.daysOverdue)}>
                            {invoiceStatusLabel(i.status, i.daysOverdue, i.paidAmount)}
                          </Badge>
                        </td>
                        <td className="cr-billing-row-actions">
                          <Link className="button ghost cr-billing-row-btn" href={`/company/subscription/invoices/${i.id}`}>
                            View
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        ) : null}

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
