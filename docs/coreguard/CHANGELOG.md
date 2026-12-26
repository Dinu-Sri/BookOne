# CoreGuard changelog

One entry per CoreGuard version (guide §6.6). The version is `packages/coreguard/package.json → version`.

## 2.50.0

- Guard **G21**, new (migration `125_deferred_revenue.sql`, docs/DEFERRED_REVENUE_DESIGN.md): a schedule keeps its invoice, line, months, accounts and amount; one release for each month, in order; releases and credits never exceed the amount; nothing is deleted.
- Guard **G34**, new (migration `126_foreign_currency.sql`, docs/FOREIGN_CURRENCY_DESIGN.md): a posted document keeps its currency, rate and foreign total; a foreign document is cleared only together with its foreign amount and rate; settlements never exceed the document and never change; a month-end revaluation is saved with its reversal on the first of the next month.
- New checks **CG-A14** (critical) and **CG-A15** (high): deferred revenue agrees with its schedules; a closed month has its release.
- New checks **CG-A20** (critical), **CG-A21** (critical) and **CG-A22** (high): foreign payments agree with the books; the revaluation accounts hold only revaluations still standing; a closed month has its revaluation.
- Golden: the modules "deferred revenue schedules" and "foreign currency" are built. GC-006 runs in full and GC-008 up to manufacturing. The replay holds back an entry dated after its event (a revaluation is taken back on the next day) and compares it on that day.
- Tests: detector tests of the five checks, `deferred-revenue-g21.postgres.test.ts`, `foreign-currency-g34.postgres.test.ts`, `deferred-revenue-postgres.test.ts`, `foreign-currency-postgres.test.ts`. 97 checks.

## 2.49.0

- Guard **G23**, new (migration `123_settlements.sql`, docs/ECOMMERCE_SETTLEMENT_DESIGN.md): payouts of gateways and couriers. A payout is orders less fee and VAT, to the cent; an order is paid out once; a posted payout never changes and is undone once; a clearing account belongs to one channel and stays with it.
- Guard **G25**, extended (migration `124_shop_domains_and_cards.sql`): a website's card gateway stays with its website and waits in a gateway channel of Payouts; what a gateway signed never changes, is recorded once and names an order of that website.
- New check **CG-A18** (high): a posted payout matches its entry, and what waits in a clearing account is explained by open orders.
- New check **CG-A19** (warning): money of a gateway or courier is overdue.
- New check **CG-C04** (high): a posted card order has a signed, real payment of its amount; a real payment has a posted order within an hour; money that fits no order is dealt with within a day.
- **CG-A05** revision 4: a customer debit note (a chargeback) is read from its receivable line only.
- **CG-T02** revision 3: input VAT on a payout's fee counts as input VAT.
- **CG-T06** revision 3: an order that mixes taxed and exempt goods is a commercial invoice with VAT on the taxed part only.
- Tests: detector tests of the three checks, `payouts-g23.postgres.test.ts`, `brand-websites-g25.postgres.test.ts`, `settlements-postgres.test.ts`, `shop-cards-postgres.test.ts`; golden company GC-005 has no waiting event left. 92 checks.

## 2.48.0

- New check **CG-P06** (critical, platform): BookOne wrote no measurement of itself for more than 5 minutes (docs/SERVER_MONITORING_DESIGN.md, check 13). The worker asks every 5 minutes and mails it at once, because a dead web app cannot. Quiet while measuring is switched off (`SERVER_MONITOR=off`) or never began.
- Migration `122_server_measurements.sql`: platform tables only. No posting rule and no result of a company's books changes.
- The mail about the platform names its critical findings and no longer says "books disagree".
- Tests: detector tests of CG-P06, `worker.postgres.test.ts`. 89 checks.

## 2.47.0

- Guard **G28**, new (migration `120_marketplace.sql`, docs/PARTNER_PROGRAMME_DESIGN.md section 12, partner programme P4): the services marketplace.
  - Approved listing versions and category fee terms never change; a new version instead.
  - An order names the live version of a listing, from a provider that may sell, in an open marketplace. It moves only along its states: paid and refunded follow from payments and refunds.
  - A charge equals the version's price or the accepted quote. A payment goes to the provider's own verified bank account or gateway, once per gateway payment. A refund gives its exact share of VAT and fee back.
  - Fee statements add up to their invoice and hold each fee and credit once. One review per accepted order, by the ordering company.
  - The access grant of an order exists only for a paid order whose listing named the job, and ends with it.
- New check **CG-R07** (high): works the same out again from the rows, and compares the provider's invoices and credit notes with the order.
- Tests: `market-g28.postgres.test.ts`, detector tests of CG-R07. 88 checks.

## 2.46.0

- New check **CG-S05** (high): an amount on a heading account, or on an account of a type the statements do not know, which is on no line of any layout.
- New check **CG-S06** (warning): an account used in a year reported under SLFRS 18 whose category no person confirmed (roadmap item 20, docs/SLFRS18_PRESENTATION_DESIGN.md). It follows the company's own financial year, else the year from 1 April.
- Migration `119_statement_presentation.sql`: the setting, the category of an account, and three `CHECK` rules in the guard manifest. Presentation only: no posting rule changes.
- Tests: detector tests of both checks; `slfrs18.test.ts` proves that every account is on one line and that both layouts give the ledger's profit. 87 checks.

## 2.45.0

- Guard **G33**: moves between departments (migration `118_department_moves.sql`, docs/DEPARTMENTS_DESIGN.md, roadmap item 14, release DP3). Per account, location and brand the entry adds up to nothing; income and expense accounts only; no stock.
- New check **CG-D05** (high): a move that changed an account, written past the guard.
- **CG-D02 revision 2**: does not list the moves themselves, and is quiet for an account and month once nothing is left without a department.
- Posting: `departmentRule: 'as_given'` keeps exactly the departments a move names, so no usual department fills the empty side.
- Tests: `department-moves-g33.postgres.test.ts`, detector tests of CG-D05 and CG-D02. 85 checks.

## 2.44.0

- Migration `117_coreguard_missing_rules.sql` (roadmap item 21): 20 `CHECK` rules and 19 unique rules that were written inside `CREATE TABLE IF NOT EXISTS` and never reached a real installation, because the schema push makes the table first. Cheques, stocktakes, advances, opening balance runs, rental kits, online orders, connected AI tools and bank reconciliation. Old rows never stop a start.
- **CG-P01 revision 2** also watches these rules and the four of departments: missing, or broken by old rows. The guard manifest has a new list, `MANIFEST_CONSTRAINTS`.
- The lab compares every rule written in a migration with the database a first start makes, and fails when one is not there (`apps/coreguard/src/lab/written-rules.ts`).
- New check **CG-D01** (high, roadmap items 14 and 19): month by month, the profit of all locations, brands and departments together is the company's profit. The reports and the check read the same text, `src/sql/profit-lines.ts`.
- Tests: `missing-rules.postgres.test.ts` (6), `written-rules.test.ts` (4), detector tests of CG-D01 and CG-P01. 84 checks.

## 2.43.1

- Database functions take "today" from Sri Lanka instead of the UTC clock (migration `116_sri_lankan_day.sql`, roadmap item 22): the price guard `trg_g26_prices`, trials, extra companies, renewals, overdue days, reminders, partner roles and payout accounts. From 00:00 to 05:30 in Sri Lanka the UTC day is the day before.
- No check, severity or tolerance changes. Test: `sri-lanka-day.postgres.test.ts`.

## 2.43.0

- Guard **G32**: departments (migration `115_departments.sql`, docs/DEPARTMENTS_DESIGN.md, roadmap item 14, release DP1). A department goes on income and expense lines only, belongs to the same company, is in use when posted and stays afterwards. One level of sub-departments; archived, never deleted.
- New check **CG-D02** (warning): an income or expense line without a department where one is needed.
- New check **CG-D03** (high): a department of another company, or on a balance sheet line.
- Every posting path: `packages/ledger-core/src/tags.ts` gives each new income and expense line its brand, location and department.

## 2.42.0

- Guards **G26 part 6** and **G27** for a reseller's daily work (migration `114_reseller_daily_work.sql`, docs/PARTNER_PROGRAMME_DESIGN.md 11.10, partner programme P3b):
  - A reseller manages a client only once an owner or admin of the company agreed (`trg_g27_reseller_manages`); an access grant for a reseller admin is refused.
  - A package leaves a module out only through the reseller in force, never with an open cashier shift or a live website; its history is kept, and everything is on again when the link ends (`trg_g27_reseller_modules_off`, `trg_g27_reseller_link_over`).
  - On a subscription a reseller pays for, only the reseller adds an extra company or website (`trg_g26_reseller_items`).
  - A person a reseller asks for joins only after the company approves; never an owner, an admin or one of the reseller's own people (`trg_g27_partner_invites`).
  - A ticket goes to the support partner, else the managing reseller; it leaves a reseller that no longer answers (`trg_g27_support_tickets`, 107, changed).
  - What a reseller did is never changed or deleted (`trg_g27_reseller_client_events`).
- New check **CG-R14** (high): a module still off after the reseller left, a person who joined without the company's approval, an add-on the reseller did not add, a ticket with a partner that no longer answers.
- Tests: `reseller-daily-g27.postgres.test.ts` (21) and `CG-R14.test.ts` (5).
- 81 checks.

## 2.41.0

- Guard **G31** (migration `113_general_journal.sql`, roadmap item 18): an entry of the general journal may not use an account BookOne keeps itself (money, customers, suppliers, advances, deposits, stock, VAT, registered fixed assets, withholding tax, loyalty points) and moves no stock. The form lists accounts with the same function, `coreguard.general_journal_refusal`. Its reversal is always allowed. Tests: `general-journal-g31.postgres.test.ts`.
- 80 checks.

## 2.40.0

- Index `cg_original_number_uidx` (migration `112_original_number.sql`, roadmap item 18): the number of a paper sales invoice is used once in a company, whatever its capitals and spaces; a voided invoice frees it. Three tests (`original-number.postgres.test.ts`).
- 80 checks.

## 2.39.0

- Guard **G30** (migration `111_tax_invoice_exempt_goods.sql`, gazette 2481/22 rule 4.2, roadmap item 16): a line of a sales invoice or POS sale with a tax invoice number may not name a product exempt from VAT. Numbers in the old form and restores are left alone. Four tests (`tax-invoice-goods-g30.postgres.test.ts`).
- **CG-T06** revision 2: also finds exempt goods on a tax invoice, and accepts a POS bill with exempt goods that has no number. Three new detector cases.
- 80 checks.

## 2.38.0

- Guard **G29** (migration `110_tax_invoice_number.sql`, gazette 2481/22, roadmap item 16): a new tax invoice number is `YYMMM_CODE_SERIAL` for the month of its issue date, at most 40 characters, and used once in a company, voided documents included (`cg_tax_invoice_number_uidx`). A given number and its date never change. Numbers in the old form stay as issued, and a restore brings them back. Six tests (`tax-invoice-number-g29.postgres.test.ts`).
- New check **CG-T06** (high): a posted tax invoice without a number, with a number of another form or month, with an old-form number given after the company's first new one, with a number used twice, or without a date of supply. Six detector cases.
- 80 checks.

## 2.37.0

- Guard G26, part 6 (migration `109_resellers.sql`, docs/PARTNER_PROGRAMME_DESIGN.md 11.9, partner programme P3a):
  - Links (`trg_g26_reseller_links`): proposed by an owner or admin of a live reseller; accepted by an owner or admin of the company, never by the reseller; one in force and one planned per company; not for the billing company, a complimentary company, an extra company or one a member of the partner owns; not while the company owes BookOne an invoice; ends planned for the 1st of a coming month; never deleted.
  - Who bills a company (`trg_g26_subscription`, redefined; `trg_g26_reseller_owner`, checked at commit): `reseller` exactly while a link to that partner is in force, monthly. BookOne's own subscription invoice to such a company is refused (`trg_g26_reseller_billed`).
  - Wholesale invoices (`trg_g26_reseller_invoices`, `trg_g26_reseller_invoice_lines`, `trg_g26_reseller_invoice_whole`): one per reseller and month, a posted sales invoice of the billing company with its amounts; its lines are exactly what `reseller_charges()` gives, written with the invoice and never changed; void only while nothing is settled.
  - Payments (`trg_g26_reseller_payments`) name a receipt of the billing company allocated to that invoice; credits (`trg_g26_reseller_credits`) are the unused days of a moved client and name a posted sales return; overdue steps (`trg_g26_reseller_overdue`) are kept.
  - Twenty-two tests (`reseller-g26.postgres.test.ts`).
- New check **CG-R13** (high): a company billed by a reseller without a link in force, or the other way round; a BookOne invoice to a reseller's client; a client or month charged twice; a month begun and not invoiced; a line, sum or settled amount that differs; a moved client without its credit. Six detector cases.

## 2.36.0

- Guard G26, part 5 (migration `108_support_share.sql`, docs/PARTNER_PROGRAMME_DESIGN.md 10.3, partner programme P2b-2):
  - The commission ledger takes the programme `support` (`trg_g26_commission_entries`, redefined): an accrual names a cleared payment, a support link and a month of service, and is exactly what `support_share_due()` gives: the month's part of the commissionable amount at the link's rate; one per payment and month; released whole after the hold; taken back by the refunded part, never more than is left.
  - The rate (`support_share_rate()`): the link's terms, the lower share while the partner's last review in effect says so, and never more than the cap leaves after the referral commission of the same payment.
  - The start day (`trg_g26_support_share_start`): today or later, and never moved once it has begun. Nothing is earned for a month before it.
  - Links (`trg_g26_support_link_terms`): a link keeps the support terms it started under; a partner is not the support partner of a company one of its members owns.
  - Quality reviews (`trg_g26_quality_reviews`): one per partner and ended quarter, in order, with the figures and outcome the database computes; never changed or deleted.
  - Bookings (`trg_g26_commission_bookings`, redefined): one per partner, month and programme, each on its own document. Adjustments and their ledger entry are for the same programme (`trg_g26_adjustment_programme`).
  - Seventeen tests (`support-share-g26.postgres.test.ts`).
- New check **CG-R08** (high): support share missing for a month that earned it, different from its payment, outside a link or the start day, clawbacks that differ from the refunds, or a partner supporting its own company. Six detector cases.
- **CG-R02**, **CG-R04**, **CG-R12** revision 2: they know the programme (support clawbacks are CG-R08's; bookings and adjustments compare per programme).

## 2.35.0

- Guard G27, part 2 (migration `107_support.sql`, docs/PARTNER_PROGRAMME_DESIGN.md 8.6 and section 10, partner programme P2b-1):
  - Support links (`trg_g27_support_links`, `trg_g27_support_links_end`): proposed by an owner or admin of one side and answered by the other side's; one active and one planned partner per company; only a live support partner; moves only in order, with who and why. When a link ends, the partner's support and ticket access ends and its open tickets go to the next partner or BookOne. A partner, or its support role, that is suspended or terminated (`trg_g27_support_partner_stopped`) ends its links.
  - Tickets (`trg_g27_support_tickets`): raised by the company's own people or its support partner's; billing and complaints about the partner go to BookOne only; the times are computed by the database; what was raised, the first answer and the rating never change; the status moves in order; a ticket reaches BookOne by an escalation with a summary. Messages and files (`trg_g27_ticket_history`) are append-only and written by the people of the ticket.
  - Access grants: purpose `ticket` needs an open ticket of that company and partner, `support` a live link, `bookone_support` a ticket BookOne works on or an approved emergency request. They end when the ticket closes or moves (`trg_g27_support_tickets_end`).
  - Emergency access (`trg_g27_emergency`, `trg_g27_emergency_acks`): asked for by one operator and approved by another within 24 hours; the Viewer job, read-only, at most 24 hours; a change in the books under it is refused (`trg_g27_audit_via_grant`).
  - BookOne's own members (`trg_g27_bookone_members`) are its operators, and lose access when they stop being operators.
  - Twelve tests (`support-tickets-g27.postgres.test.ts` 8, `emergency-access-g27.postgres.test.ts` 4).
- **CG-R05** revision 2: also a live grant whose ticket is closed or no longer the partner's, emergency access without two operators, over 24 hours or able to write, and a change made under emergency access. Two more detector cases.

## 2.34.0

- Guard G27, new (migration `106_access_grants.sql`, docs/PARTNER_PROGRAMME_DESIGN.md section 8, partner programme P2a):
  - Access grants (`trg_g27_access_grants`): a grant is inserted as a request (`requested`, by an active owner, admin or agent of an active partner) or as access the company gives (`active`, by a person `access_grant_can_decide` allows: the owner; an admin or a team manager when the job is not sensitive), starting now and no longer than its purpose's maximum (`access_grant_settings.max_days`). Only the status changes, in order: requested → active (may narrow the job and the length), declined (with a reason) or lapsed (after `request_days`); active → revoked (with when, who and why) or expired (once past its end). Never deleted.
  - When a grant is revoked or expires (`trg_g27_access_grants_end`), each of its memberships moves to another live grant of the same person and company, or ends.
  - External memberships (`trg_g27_external_memberships`): `tenant_memberships.kind` `external` needs a live grant of the same company covering the person, the grant's job, and room under the cap (`external_cap`); no switching kind, no deletes, an ended one stays ended.
  - Changes by a partner's person (`trg_g27_audit_via_grant` on `audit_log`): the row carries `via_grant_id`, writes a `write` row in the access log, and is refused when the grant is not live.
  - The access log (`trg_g27_access_log`): append-only; written only while its grant is live; its time is the database's.
  - Settings (`trg_g27_access_settings`): within limits; BookOne support at most 3 days; never deleted.
  - `access_grant_live()`, `access_grant_covers()`, `access_grant_can_decide()` and `access_grants_sweep()` (expire, lapse, revoke a suspended or terminated partner's grants, end memberships of people who left the partner). `partner_shares_member()` and `partner_fraud_scan()` now count only the company's own people.
  - Seven tests (`access-grants-g27.postgres.test.ts`).
- New check **CG-R05** (critical, tenant scope, area platform): an external membership live while its grant is not active or over an hour past its end; an active grant over an hour past its end; an access log row outside its grant's live window. Four detector cases.

## 2.33.0

- Guard G26 part 4, continued (migration `105_partner_slice_3b.sql`, docs/PARTNER_PROGRAMME_DESIGN.md 9.2, 9.8, 9.12, partner slice 3b):
  - BookOne invoice lines (`trg_g26_platform_invoice_lines`, replaced): a line is quantity × unit price less its discount. The welcome discount (`discount_kind` `referral_welcome`) is on the licence line of a subscription invoice, names the live (pending or active) attribution of the invoiced company, covers the months its terms have left (`welcome_months_used`: other invoices that are not void; a monthly invoice one, a yearly one up to twelve), and is the gross × the terms' rate × months ÷ months in the period, half a cent up (`welcome_discount_amount`). The commissionable amount already sums line amounts, so commission is on what is paid after the discount.
  - Fraud findings (`trg_g26_fraud_findings`, new): start open; a finding of a rule that holds payouts (`shared_member`, `email_domain`, `shell_pattern`) names an open fraud hold of its partner, one for review only (`shell_company`) names none; decided once (cleared or confirmed) with a note; never deleted. One per partner, rule and company, ever (unique index). Holds gain the source `fraud`.
  - Holds (`trg_g26_payout_holds`, replaced): 104's rules, and a fraud hold is released only when none of its findings is open.
  - Commission adjustments (`trg_g26_commission_adjustments`, new): start as a proposal; approved or rejected once, by another operator; a rejection has a note and no entry; an approval names its `adjust` ledger entry with the same partner, amount and company, created by the proposer and approved by the approver.
  - `partner_fraud_scan()` and `partner_fraud_hold()` (the scan the app runs before payout drafts, before the bank file and with the housekeeping).
  - Twelve tests (`partner-slice-3b.postgres.test.ts`).
- New checks (area platform, tenant scope): **CG-R11** (high, on the referred company): a welcome discount that differs from its terms, is on the wrong line or company, more months of discount than the terms give, or a subscription invoice issued after this release while months were left without the discount. **CG-R12** (high, on the billing company): a payout line paid while a fraud finding that holds payouts was open; an open holding finding with no open fraud hold; an approved adjustment whose ledger entry differs (or was approved by its proposer). Four and three detector cases.

## 2.32.0

- Guard G26 part 4 (migration `104_partner_payouts.sql`, docs/PARTNER_PROGRAMME_DESIGN.md 9.5-9.7, 13.1, roadmap item 12 release P1, payouts slice 3a): how BookOne books and pays partner commission.
  - The partner's supplier party in the platform billing company (`trg_g26_partner_billing_parties`): belongs to the billing company, never changed or removed.
  - Holds (`trg_g26_payout_holds`): released once, with a note; never deleted.
  - Monthly booking (`trg_g26_commission_bookings`): one per partner per ended Colombo month, for the month's net commission (`partner_month_commission`: accruals less clawbacks plus adjustments), as a posted purchase bill (or a purchase return when negative) of the partner's supplier party for the same amount; never changed or deleted.
  - Payout runs (`trg_g26_payout_runs`): start as an empty draft; one open at a time (unique index); approved with totals equal to the lines and every line within the payable balance; above the run's limit `checked`, then approved by another operator; paid only with the bank reference, the day and every line paid; paid and cancelled are final; a run with paid lines is not cancelled.
  - Payout lines (`trg_g26_payout_lines`): added to a draft, to the partner's verified account once its waiting time is over, to its supplier party in the billing company, never while a hold is open and never above the payable balance; partner, account and amounts never change; removed from a draft with a reason; paid only in an approved run with supplier payments adding up to its gross and withholding; returned only after those payments are reversed.
  - Line payments (`trg_g26_payout_line_payments`): a payment of the billing company for a commission bill of the same partner; never changed.
  - The commission ledger gains `payout` and `payout_return` (the gross of a paid, then returned, line; once each); the other kinds are unchanged.
  - `partner_payable_balance(_at)`: per accrual a clawback first takes back what is not yet released and only the rest comes out of what was; plus adjustments, less payouts, plus returned payouts. `partner_held_balance`. Before, the Hub subtracted every clawback from both held and payable.
  - Fourteen tests (`partner-payouts.postgres.test.ts`).
- New checks (area platform, tenant scope, run on the billing company): **CG-R03** (high): a payout above the payable balance just before it, or a balance below zero for more than 180 days (the design asks for a warning for the second; a check has one severity, so it is its own kind at high). **CG-R04** (critical): a paid payout line whose supplier payments do not add up, are voided or were reversed without a return; withholding that differs from the register or the partner's supplier rate and monthly threshold; a booking that differs from the month's ledger or whose bill was voided; and in the platform billing company an ended month with commission never booked (five days' grace). Three and five detector cases.

## 2.31.0

- New check **CG-I09** (area inventory, tenant scope, warning): a company that holds stock (any non-zero `inventory_stock_levels` row) and values it at last cost, which LKAS 2 Inventories paragraphs 23 to 27 (SLFRS for SMEs 13.18) does not allow. A company with no `inventory_settings` row counts as last cost, as BookOne has always read it. A warning, not high: the books add up; the valuation basis is not allowed. BookOne 2.82.0 starts every new company on FIFO (owner decision D1, `docs/ONBOARDING_DESIGN.md`); existing companies are not changed, so this check tells the ones on last cost. Four detector cases (`CG-I09.test.ts`). No guard changed.
- Golden: rules OB-01 to OB-08 and expert questions GC-001 CA-Q13 to CA-Q20 and GC-002 CA-Q2 and CA-Q3 (the onboarding facts for the experts to confirm, decision D7). No event or expected amount changed. `rules.v1.json` also gains ST-01 (stocktake), which the model already had.

## 2.30.0

- New check **CG-C03** (area commerce, tenant scope, high): a refund the website sent for an order BookOne has posted is booked as a credit note. It reports a `commerce_refunds` row of a posted order (invoice not voided) with no credit note, and a `refunded` event still `waiting` on a posted order, once either is more than an hour old (`not_booked`, `waiting`; the difference is the refund amount). Commerce API v1.5.0 (BookOne 2.81.0) makes a refund that arrives before its order is posted wait and applies it once right after the order posts; before, such a refund was accepted and never booked if the order was posted later. Orders that never post (held, cancelled) book nothing and are not reported. Seven detector cases (`CG-C03.test.ts`); the test fixture adds `commerce_order_events` and `commerce_refunds`. No guard changed.

## 2.29.1

- G26 part 2 and the commission job (migration `103_referrals.sql`), CG-R01 and CG-R02: "today" is the Colombo date (`(now() AT TIME ZONE 'Asia/Colombo')::date`) for the release day, the monthly release of a yearly payment and the checks' one-day grace, matching the Colombo date the attribution window already used. Before, a database in another time zone could take a payment cleared today as earlier than an attribution started minutes before. No rule changed. Referral tests and detectors pass with the database a day behind and a day ahead of Colombo.

## 2.29.0

- Guard G26 parts 2 and 3 (migration `103_referrals.sql`, docs/PARTNER_PROGRAMME_DESIGN.md 9.3, 9.4, 9.7, 9.10, roadmap item 12 release P1, referrals slice): who brought each company and the commission ledger.
  - Attributions (`trg_g26_referral_attributions`): one live attribution per company, to a live referrer, at the referral terms' rate; manual ones need a reason, evidence and a second operator; never the billing company, a partner the company's own people belong to (matched by sign-in email) or one with the company's registration number; company, partner, source, rate and terms never change; it locks at the first cleared payment; ended or void is final.
  - Commission ledger (`trg_g26_commission_entries`): append-only. Accrue: a cleared payment of the attributed company while the attribution is in force, basis = `platform_payment_commissionable` (payment × licence and add-on lines ÷ invoice total, before VAT; AI credits earn nothing), amount = basis × locked rate half a cent up (`coreguard.half_up_share`), released the terms' hold (45 days) after clearing. Release: never before the release day, never more than is left. Clawback: a refund or chargeback of the paid invoice, never more than the accrual earned. Adjust: a reason and a second operator.
  - The commission job (`referral_run_once`): locks (or voids a self-referral), accrues, releases (a yearly payment one twelfth a month), claws back, expires leads and deletes link visits older than 120 days. Codes, leads and disputes have their own rules (not money). Eighteen tests (`referrals.postgres.test.ts`).
- New checks (area platform, tenant scope): CG-R01 (commission missing, wrong or outside the attribution; high), CG-R02 (refund or chargeback without its clawback; high), CG-R06 (self-referral or two live attributions; high). CG-R03 (payouts beyond the released balance) comes with the payout runs.

## 2.28.0

- Guard G26 part 6 (migration `102_partner_registry.sql`, docs/PARTNER_PROGRAMME_DESIGN.md 7 and 9.1, roadmap item 12 release P0, registry slice): programme terms and their acceptance, which commission and payouts will rest on.
  - Terms (`trg_g26_programme_terms`): a version of a role's terms is never changed or deleted; its text hash is the SHA-256 of its text; versions of a role follow on (1, 2, 3 …) and a new version never takes effect before the one before it.
  - Acceptances (`trg_g26_terms_acceptances`): an acceptance is never changed or deleted, records the hash of the text accepted (which must match the terms), and is given by an active owner or admin of the partner.
  - The partner registry rules around them (not money, so not in the manifest; `partner-registry.postgres.test.ts`, 10 tests): a role goes live only for an active partner with a verified, unexpired identity document, the partner agreement and that role's terms accepted, and an owner with two-factor sign-in; a payout account is verified only against a verified bank letter by an operator who is not a partner member, details never change, and a changed account waits before payouts use it; a partner always keeps an active owner; partner history, documents and the email outbox are never deleted.
- No check changed.

## 2.27.0

- Guard G24 part 3 (migration `098_ai_credits.sql`, docs/PARTNER_PROGRAMME_DESIGN.md 6.7 and 6.13, roadmap item 12 release P0 AI credits): AI credits. 1 credit = LKR 1 of usage at BookOne's AI price list (the run's LKR cost × the markup, default 1.5).
  - Credits (`trg_g24_credit_lots`): a lot is this month's allowance (only for a company with full access, the size set in Control Room, one per month), a trial's allowance (once, for the trial), credits bought on a paid AI credits invoice of the same company (exactly its packs' credits, once per invoice) or an operator's adjustment (with a note and who). It starts unused; afterwards only what is used of it changes, and always to the sum of its draws. Never deleted; it expires.
  - Charges (`trg_g24_credit_usage`): a finished run is charged once, for its LKR cost × the markup in force; only what is covered of it changes, always to the sum of its draws. Never changed or deleted.
  - Draws (`trg_g24_credit_draws`): a draw takes credits of the same company that are valid at that moment, never more than the lot has left or the charge still owes. Never changed or deleted. `ai_credit_charge` draws the allowance first, then the credits that expire first; new credits pay what earlier runs still owe. `ai_credit_balance` answers only for the company in context.
  - AI credits invoices (`trg_g26_ai_credit_invoice_lines`, and 097's `trg_g26_platform_invoice`): an AI credits invoice sells AI packs only and may go to an extra company on the subscription; a subscription invoice never carries a pack. Paying one adds its credits for the purchase validity (default 12 months) and never reactivates a company. Dunning (`platform_run_dunning`, `platform_overdue_invoices`) chases subscription invoices only.
  - Twenty guard tests (`ai-credits-g24.postgres.test.ts`).
- CG-X03 revision 2: the old LKR budgets give way to credits. Finds a run started when the company had no credits left, a finished run never charged, credits or charges that are not the sum of their draws, and a charge left owing while unused credits could pay it; the owner's monthly limit still applies. Two new detector cases.
- CG-R10 revision 4: an unpaid AI credits invoice is not dunning.

## 2.26.0

- Guard G26 part 1 continued (migration `097_platform_invoices.sql`, docs/PARTNER_PROGRAMME_DESIGN.md 6.1, 6.3, 6.4 and 6.12, roadmap item 12 release P0c): BookOne's own invoices, payments and dunning.
  - Invoices (`trg_g26_platform_invoice`, `trg_g26_platform_invoice_lines_sum`, `trg_g26_platform_invoice_lines`): a platform invoice names a posted sales invoice of the platform billing company with the same amount before VAT, VAT and total; the total is the amount plus VAT; it is for the company that holds the subscription, never the billing company itself, never a complimentary or cancelled subscription; a subscription invoice names its billing period, one per period (a void one frees it); not due before it is issued; it starts open and unpaid. Once issued nothing changes but what has been paid (always the sum of its payments, less refunds and chargebacks; the status follows) and a void, which needs a reason, is final and is refused once anything was paid. Never deleted. Its lines add up to the amount before VAT at commit (a deferred constraint trigger), each is quantity × unit price, written only with the invoice, never changed or deleted.
  - Payments (`trg_g26_platform_payment`): a payment names a receipt (`transactions`) of the billing company allocated to the invoice's sales invoice (`settlement_allocations`) for the same amount, and never more than is due; refunds and chargebacks are their own rows, never more than was paid; the cleared date is set once, on or after the received date; nothing else changes and nothing is deleted. A void invoice takes no payment.
  - Dunning (`trg_g26_dunning_events`): `platform_dunning_events`, written by `platform_run_dunning`, is never changed or deleted. The steps are settings (`platform_billing_settings`: reminders 3, 7, 14 days; past due 14, read-only 30, suspended 60; kept in order by a CHECK). Dunning only moves a subscription forward, from active or a billing hold; an operator's decision is left alone. Paying an invoice in full moves a trial or a billing hold back to active once nothing else is overdue.
  - Thirty-five guard tests (`platform-invoices-g26.postgres.test.ts`), including GC-014 golden events #1 (a monthly licence invoiced and paid) and #11 (licence, extra company and extra website on one invoice).
- CG-R10 revision 3: also finds a BookOne invoice unpaid past the read-only step while the company still has full access. One new detector case.

## 2.25.0

- Guard G26 parts 1 and 7 (migration `096_platform_billing.sql`, docs/PARTNER_PROGRAMME_DESIGN.md 6.1, 6.5, 6.6 and 6.11, roadmap item 12 release P0b): the BookOne licence, prices and subscriptions.
  - Part 7, prices (`trg_g26_prices`): a price in `platform_prices` is never changed or deleted; a new version starts today or later (the first version of a product, audience and period may start earlier); an AI pack has only a public, one-off price (no wholesale price, so credits can never be resold); the licence and add-ons are priced by the month or year.
  - Part 1, subscriptions (`trg_g26_subscription`, `trg_g26_subscription_history`, `trg_g26_subscription_events`, `trg_g26_subscription_items`): one subscription per company, never deleted; a known status (trial, active, past_due, read_only, paused, suspended, cancelled, complimentary); a trial has an end date and happens once (never back to trial); complimentary, read-only, paused, suspended and cancelled record a known reason; billed directly until resellers exist (P3); a company that is an open extra company has no subscription of its own. Every status change is written to `platform_subscription_events` by the database, never changed or deleted. Add-ons are only add-on products; an extra company names one company that has no subscription and is not already an extra company; an add-on ends once, never before it started, nothing else on it changes, and it is never deleted. A company reads its own subscription; the app login cannot change it.
  - The access gate (`public.tenant_access_state`) now takes the stricter of the company's own status and its subscription's (`platform_subscription_state`: read_only, paused and cancelled are read-only; suspended is suspended), for the company and for its open extra companies (`tenant_subscription_id`). A company with no subscription stays full. `public.tenant_access_detail` says which one decided, with the reason and note. Thirty-three guard tests.
- CG-R10 revision 2: reads both histories (company and subscription) and takes the stricter at each moment; also finds a trial that ended more than a day ago and still gives full access. Two new detector cases.

## 2.24.0

- Guard G26 part 8 (migration `090_access_gate.sql`, docs/PARTNER_PROGRAMME_DESIGN.md 6.10, roadmap item 12 release P0a): the access gate. `public.tenant_access_state(tenant)` answers `full`, `read_only` or `suspended` (an unknown company is `suspended`; archived stays `full`, as before). No new transaction, journal entry, stock movement, settlement or document in a company that is not full (`trg_g26_gate`, triggers `cg_g00_gate_*` so they fire first). A company's status is active, read_only, suspended or archived, and read-only or suspended records a reason (`trg_g26_tenant_status`). Every status change is written to `tenant_access_events` by the database (`trg_g26_tenant_history`), which is never changed or deleted (`trg_g26_access_events`). Suspension no longer sets `tenants.voided_at`; the migration clears it on old suspensions. Nineteen guard tests. G26 parts 1–7 (platform money) come with release P0.
- CG-R10 (critical, area platform): a posting created while the company was read-only or suspended, judged against its access history. Three detector cases.

## 2.23.0

- CG-C01 revision 2 (VAT on delivery, migration `095_vat_on_delivery.sql`, BookOne v2.70.0): a company that charges VAT on delivery invoices a website's delivery fee as a taxable "Delivery" line without a product, on 4050 Delivery charges, instead of freight. The invoice's delivery fee is now its freight plus its lines without a product, and the line comparison is over product lines only; a fee posted the other way still differs in VAT and total from the quote. Three new detector cases: a VAT-on-delivery order invoiced with a delivery line (passes); one invoiced as freight with VAT on the goods only (VAT and total); a fee charged twice, as freight and as a line (delivery and total).
- New column `sales_settings.vat_on_delivery` ('1' default, CHECK in '0','1'); a website order's quote keeps the choice (`quote_json.vatOnDelivery`).

## 2.22.0

- Guard G25 (migration `089_brand_websites.sql`, docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md sections 6 and 10, roadmap item 11 release R2): brand websites. A channel with a brand (`commerce_connections.brand_id`) belongs to that company's brand and uses a location of that brand; its brand is set before its first posted order (so CG-C02 never judges older invoices); a website's channel keeps its brand and kind (`trg_g25_connections`). A location keeps its brand while a channel of a brand uses it (`trg_g25_locations`). A website stands on a `bookone_site` channel of its company and brand with a location, keeps its company, brand and channel, stays closed once closed and is never deleted (`trg_g25_sites`). An address belongs to a website of its company, keeps its host and website, stays removed once removed and is never deleted (`trg_g25_hosts`). An order's price quote (`commerce_orders.quote_json`) is written once (`trg_g25_order_quote`). Unique indexes: one open website per brand, a site name and a live host once across BookOne, one primary address per website. Twenty-three guard tests.
- New tables `storefront_sites` and `storefront_site_hosts` with row-level security; `storefront_resolve_host(host)` (SECURITY DEFINER: tenant, website and channel of an active address of a live or paused website, nothing else) and `storefront_site_name_taken(name)`.
- New family C (area `commerce`), revision 1: CG-C01 (high) a posted website order whose invoice does not match its price quote (no quote; a quote that does not add up; lines, delivery fee, VAT or total unlike the quote's; a price list the company lacks or that does not carry a product); CG-C02 (high) an invoice of an order from a channel with a brand without that brand or not sold from one of its locations. Twelve detector cases; the test schema gains the CommerceBridge tables (`fixtures/commerce_base.sql`).
- Financial surface: `apps/web/src/lib/commerce-runtime.ts`, which posts web-order invoices and now passes the channel's brand (84 entries).

## 2.21.0

- Guard G20 (migration `083_input_vat_apportionment.sql`, docs/INPUT_VAT_APPORTIONMENT_DESIGN.md, roadmap item 5): input VAT apportionment keeps its record. An apportionment row (one per apportioned purchase entry) is never deleted and changes only to record its undo, once, by an entry of the same company; its ratio is a share (0 ≤ num ≤ den, den > 0); claimable + blocked = VAT; exempt claims nothing, de-minimis claims all, otherwise claimable is the half-up share (`coreguard.half_up_share`); it names the company's document with the same use and its entry (`trg_g20_apportionments`). A year-end adjustment is never deleted, changes only to record its undo once, and is the year's common VAT at the year's share, half up, less what was claimed (`trg_g20_true_ups`). What a posted purchase's VAT is for (`business_documents.input_vat_use`) cannot change (`trg_g20_document_use`).
- New tables `input_vat_settings`, `input_vat_apportionments`, `input_vat_true_ups` with row-level security; `business_documents.input_vat_use` (taxable, exempt, common; default taxable, so nothing posted before changes).
- New checks (revision 1, area `tax`): CG-T04 (high) a posted exempt or shared-use purchase without its apportionment row, a row whose document is not posted that way, or an entry whose input VAT is not the row's claimable amount; CG-T05 (high) a live year-end adjustment that does not agree with the year's rows or is not posted as input VAT against the adjustment account.
- CG-T02 revision 2: the document side of an apportioned purchase is its tax less the blocked VAT (the blocked part is in the cost, not in input VAT).
- Financial surface: `apps/web/src/lib/input-vat-db.ts`, `apps/web/src/app/actions/input-vat.ts` (83 entries).

## 2.20.0

- New check CG-L15 (high, area `ledger`, revision 1): a confirmed reconciliation case (`match_1_1`, `group_match`, `transfer`, `create_entry`) whose bank lines do not add up to the ledger's movement on the session's bank account for its BookOne entries (linked entries and the entry it added). Found on staging (v2.64.0): a dishonoured cheque (`CHQ-RTN`, an `invoice_bill` row marked `money_in` against the bank, ledger Cr bank) was shown as money in, so the workbench offered the cheque deposit as its match and would have confirmed it. Two detector cases; the test schema gains the statement-line and case-link tables.
- The workbench, the statement import and the reconciliation agent now sign BookOne entries from their journal lines on the bank (`apps/web/src/lib/bank-ledger-sign.ts`, on the financial surface: 81 entries); the direction is used only for an entry with no line on that bank.

## 2.19.0

- Guard G24 extended (migration `088_ai_reconcile.sql`, docs/AI_AGENTS_DESIGN.md sections 5 and 7, roadmap item 9 Release B): the reconciliation agent only suggests. A reconciliation case written by the AI (`match_method = 'ai'`) names its run, and only AI cases do; it comes from a running reconcile run of the same company and reconciliation and keeps that run; it starts as suggested or needs review with nothing confirmed or added. A person confirms it (`confirmed_by`), in a later database transaction than the one that wrote it (`ai_xact`), and an entry is added from it only then (`trg_g24_ai_cases`). A run that works on a reconciliation is the reconcile agent's, on a reconciliation of the same company, and keeps it (`trg_g24_run_links`); one running reconcile run per reconciliation (`ai_runs_one_recon_uq`). Five guard tests.
- New tables `ai_recon_shadow` (trial mode: what the agent would have suggested, never shown on the board) and `bank_reconciliation_rules` (saved narration rules; a rule the agent proposes works only once a person saves it, CHECK `bank_recon_rules_decided_ck`), with row-level security. `ai_feedback.case_id` keeps a person's "Not right" on a suggestion. `ai_settings.reconcile_shadow`.
- New checks (revision 1, area `agents`): CG-X01 (critical) an entry added from an AI suggestion without a person confirming it, or an AI-proposed rule active without a person saving it; CG-X02 (high) an AI suggestion confirmed without a person, or confirmed while its run was running with no workbench record of the person; CG-X03 (warning) a finished AI run with no steps, or a run started after the company's monthly AI limit was reached. Six detector cases.
- Financial surface: `apps/web/src/lib/ai-reconcile-tools.ts`, `apps/web/src/app/actions/ai-reconcile.ts` (80 entries).

## 2.18.0

- Guard G24 (migration `087_ai_agents.sql`, docs/AI_AGENTS_DESIGN.md section 7, roadmap item 9 Release A): the built-in AI keeps its record. AI messages and steps are written once; a message is removed only with its archived chat (retention) and a step is added only to a running run, each of the same company. A run starts running, keeps who started it, for whom and when, only grows in steps, tokens and cost, finishes once and is never deleted. Monthly AI usage only grows. The platform's default AI roles and a company's overrides use only models approved for that role and not retired (`coreguard.g24_roles_ok`); a model cannot lose a role or be retired while it is used for it. A provider API key is stored only as AES-256-GCM ciphertext (12-byte nonce, 16-byte tag) with at most its last four characters (`trg_g24_roles`, `trg_g24_models`, `trg_g24_providers`, `trg_g24_messages`, `trg_g24_steps`, `trg_g24_runs`, `trg_g24_usage`). Eight guard tests.
- New platform tables `platform_ai_providers` (Anthropic, OpenAI, DeepSeek, OpenRouter), `platform_ai_models` (the three Claude models seeded and approved: Sonnet 5.5 for main and reconcile, Haiku 5.5 for light, Opus 5.5 for deep) and `platform_ai_settings`; company tables `ai_settings`, `ai_sessions`, `ai_messages`, `ai_runs`, `ai_steps`, `ai_feedback`, `ai_usage_month` with row-level security.

## 2.17.0

- Guard G22 (migration `085_loyalty_points.sql`, docs/LOYALTY_POINTS_DESIGN.md section 7, roadmap item 7): the loyalty points register. `loyalty_entries` and `loyalty_consumptions` are never changed or deleted (a correction is an `adjust` row with a reason). Kind and sign agree: earn and return_restore add points; redeem, return_clawback and expire take them; adjust goes either way. Points are never zero and the value moves the same way. The customer, document and entry belong to the company. An earn row records the amount, unit and rate the rule used. A consumption links a row that takes points to a lot of the same customer that added them, never uses more than the lot has left nor more than the row takes, and an expiry uses only lots on or after their expiry date (`trg_g22_entries`, `trg_g22_consumptions`).
- New check CG-A16 (high, revision 1): the points register against the books. Every entry that moves the liability account (2430 unless the company set another) has points rows of the same value and the reverse; an earn, take-back, expiry or adjustment moves the deferral account (4070) by its value; points with value and no entry. Three detector cases.
- New check CG-A17 (high, revision 1): the points arithmetic. A lot used more than it earned; a spend or expiry not matched to the points it used, or matched at another value; points expired early or left open more than a month after expiry; points earned on a sale different from the rule. Four detector cases.
- CG-A05 revision 3: loyalty points are a tender at the POS, so a POS sale's or return's lines on the points liability and deferral accounts count with its money lines against the document total. One detector case.
- New table `loyalty_settings` (one row per company: earn rate, point value, earn base, allocation method, breakage, expiry, VAT when points pay, accounts), with row-level security like the other two.

## 2.16.0

- Guard G19 (migration `082_asset_verification.sql`, docs/ASSETS_MODULE_DESIGN.md section 13, fixed assets phase C): asset verification rounds. A round is never deleted (cancel instead), starts in counting and moves counting → review → closed (review may go back to counting; counting or review may be cancelled); a closed or cancelled round and its items never change; its number, start and scope (this company's brand, locations and categories) are kept. Items, frozen at the start, are never removed and keep their asset, tag, name and expected place; results are entered only while counting and decisions with their entries only in review, each decision one its result allows (`coreguard.asset_verification_decision_ok`). A round goes to review only when every asset has a result, and closes only when every item is decided, every write-off is posted as a write-off disposal and every asset found elsewhere is at the place found (`trg_g19_rounds`, `trg_g19_items`). CHECK `asset_verification_rounds_closed_ck`: a closed round has its date, approver's name and signature.
- New check CG-F07 (warning, revision 1, as proposed in the design's section 10): a closed round with an asset not counted or not decided, or a write-off never posted; a write-off posted from a round not yet approved; an asset marked verified with no approved round that day. Three detector cases.
- `assets` gains `condition` and `last_verified_on`; `asset_settings.verify_every_months` (default 12); `asset_events` kinds `verified` and `condition`; `asset_files.round_id`.
- The pilot clean-up and the company backup include the round tables; a restored round keeps no counters (they were users of the original company).
- Financial surface: `apps/web/src/lib/asset-verification.ts`, `apps/web/src/lib/asset-writes.ts`, `apps/web/src/app/actions/asset-verification.ts`.

## 2.15.0

- Guard G15 extended (migration `080_stocktake_undo.sql`, docs/STOCKTAKE_DESIGN.md section 12, owner decision 2026-12-10, stocktake Release C): a posted stocktake can be undone once. Only `posted` becomes `reversed`, with `reversed_at`, `reversed_by`, `reversal_operation_key` (unique per company) and a `reversal_reason`; the undo changes nothing else (posting details never change); `reversed` is final; undo details are written only by the undo. Undo links in `stocktake_postings` (`undo_difference`, `undo_damaged_move`, `undo_write_down`) are written while the stocktake is still posted, in the step that undoes it; posting links stay only while awaiting posting. Migration 076 no longer narrows the state check on start once 080 has widened it. Eight guard tests.
- CG-I08 revision 2 (high, unchanged severity): also an undone stocktake whose undo documents do not move every posted quantity back (the difference, the damaged stock out of quarantine, the write-down's lots), or whose entry is not reversed. Five new detector cases (nine in all).

## 2.14.0

- Guard G18 (migration `079_asset_tracking.sql`, docs/ASSETS_MODULE_DESIGN.md phase B): where an asset is and who has it. An asset's brand, location, area and custodian (staff member or department) are its company's, its area is in its location, and an asset at a location of a brand belongs to that brand (`trg_g18_asset_places`). `asset_events` is append only and names only the company's assets, places, people, entries and acceptances; it goes with an asset added by mistake only when no brand transfer was posted for it (`trg_g18_asset_events`). Label codes (`asset_codes`, one live code per asset) keep their asset and text and a retired code stays retired (`trg_g18_asset_codes`). A signed acceptance stays as signed and is never deleted (`trg_g18_asset_acceptances`). CHECK `asset_events_transfer_ck`: a move between brands carries its transfer entry and amounts; any other event carries none.
- New checks (revision 1): CG-F08 (critical) an asset's place or custodian of another company, an area outside its location, or a brand other than its location's; CG-F09 (high) a move between brands whose brand transfer entry is undone or does not move exactly the recorded cost and depreciation between the two brands (and nothing else), or an asset not in the brand of its last move. Five detector cases.
- Owner decision 2026-12-10: a move between brands posts the zero-net brand transfer entry (ledger-core kind `asset_brand_transfer`); depreciation of the move month is charged to the brand the asset began the month in and sits under the new brand; disposals post in the asset's brand.
- Test fixtures: `brands` table and `locations.brand_id`; `postingSql` lines can carry a brand. The pilot clean-up deletes the new asset tables.
- Financial surface: `apps/web/src/lib/asset-tracking.ts`, `apps/web/src/app/actions/asset-tracking.ts` (73 entries).

## 2.13.0

- Guard G17 (migration `078_fixed_assets.sql`, docs/ASSETS_MODULE_DESIGN.md phase A): the fixed asset register. Depreciation runs, depreciation lines and disposals are never changed or deleted; an asset is depreciated from its first month, after the months its opening depreciation covers, while it is in use, once a month (`asset_depreciation_once`); no more units leave than it has; once it has depreciation or a disposal its cost, units, residual, life, method, rate, dates, category, source and opening depreciation never change and it is not deleted (nor is an asset with an opening entry); it becomes disposed only when all units have left, and stays disposed.
- New checks (revision 1): CG-F01 (critical) register cost = cost accounts; CG-F02 (critical) register accumulated depreciation = accumulated depreciation accounts; CG-F03 (high) depreciation after disposal, after the life or below the residual; CG-F04 (high) a closed month without the depreciation of an asset in use; CG-F05 (high) an asset whose purchase or opening entry was undone, or more added from one entry than it capitalised; CG-F06 (high) a disposed asset with cost or depreciation left, or a disposal whose entry does not take its cost off (or was undone). Eleven detector cases.
- Migration 077 now adds `withholding_amounts_ck` and `withholding_dates_ck` when the schema push created `withholding_deductions` first (production start order); test added.
- Golden GC-003 E02, E08b, E14 and E19 are no longer waiting for a module (answer key unchanged). The pilot clean-up deletes the withholding and asset tables.
- Financial surface: `apps/web/src/lib/{withholding-db,assets,assets-db}.ts`, `apps/web/src/app/actions/{withholding,assets}.ts` (71 entries).

## 2.12.0

- Guard G16 (migration `077_withholding_tax.sql`, docs/WITHHOLDING_TAX_DESIGN.md): the withholding tax register `withholding_deductions`. A deduction is never deleted; it starts not yet paid to the IRD; its payment, supplier, bill, account, dates, gross, rate, amount, kind and certificate never change; the IRD payment (entry, date, reference) is written once, on or after the day the tax was kept, and never changes. One deduction per payment entry (`withholding_payment_uq`), certificate numbers unique per company. Supplier rate 0–50 % and threshold ≥ 0 (`parties_wht_ck`).
- New check CG-T03 (high, revision 1): the withholding register agrees with the books (tax kept credited in the payment entry, the entry debits the full bill amount, an IRD payment debits the withholding account by what it paid, no supplier payment credits the withholding account without a deduction). Five detector cases.
- Golden GC-006 E12x, E12, E20 and E22 are no longer waiting for a module (answer key unchanged).
- Financial surface: `apps/web/src/lib/withholding.ts`, `packages/db/src/schema/withholding.ts` (66 entries).

## 2.11.0

- Stocktake Release B (migration `076_stocktake_posting.sql`, docs/STOCKTAKE_DESIGN.md 11). Guard G14: the stock with no location can be counted (holds and sessions may have no location; one open hold per place, the no-location place included, `stocktake_holds_one_place_uq`); while it is held, its stock rows and movements with both ends empty are refused. Guard G15: a new final state `posted`, reached only from `awaiting_posting` with when, by whom and the operation key (unique, `stocktake_sessions_posting_key_uq`); the place of a session never changes, also from no location; `stocktake_postings` and `stocktake_write_downs` are append-only and written only while the session awaits posting; a write-down's value is at most its cost and its amount is cost − value.
- Quarantine places: `locations.quarantine_for_location_id`, one `quarantine` place per place (`locations_quarantine_uq`).
- New check CG-I08 (high, revision 1): a posted stocktake's documents agree with its accepted count (difference, damaged move, write-down cost = cost of the lots issued). Four detector cases. CG-I07 revision 2: a hold of the stock with no location also finds movements with both ends empty written inside it (one new detector case); its subject shows no location as null.
- Golden GC-010 E22 and E23: 100 boxes of floor tiles, then a stocktake with 3 short and 5 damaged written down to 200 a box (owner's example). Answer key changed (`CoreGuard-Expected-Change: GC-010`).
- Financial surface: `apps/web/src/lib/stocktake-posting.ts`, `apps/web/src/lib/stock-moves.ts` (64 entries).

## 2.10.0

- Guard G14 (migration `075_stocktakes.sql`): the stocktake count hold. While a count holds a location, on-hand there does not change and no movement from or to it is written, whoever writes it (sales, purchases, POS, transfers, adjustments, rental, imports, workers). Writers take a shared advisory lock per (company, location); `coreguard.take_stock_hold` takes it exclusively and records the hold at that moment, so a count starts after running writes finish and none slips in before its baselines. One open hold per location (`stocktake_holds_one_open_uq`). Maintenance only.
- Guard G15 (migration 075): stocktake records. Sessions start counting and move only along the design's states; they leave counting only after the hold is released; closed and cancelled are final; location, type, scope and cut-off are fixed; never deleted. Baselines, count attempts and events are append-only; an attempt only while counting and for the line's current baseline; a hold changes once, when released.
- Check CG-I07 (high): stock moved at a location while a count held it.
- Financial surface: `apps/web/src/lib/stocktake.ts`, `apps/web/src/app/actions/stocktakes.ts`, `packages/db/src/schema/stocktakes.ts` (62 entries). Test fixture `inventory_base.sql` (locations, stock levels, products) is loaded for every suite, because 075 references them.

## 2.9.1

- The guard manifest lists G13: trigger `cg_g13_cheques` on `cheques` and function `trg_g13_cheques` (migration 074). CG-P01 now reports the G13 trigger if it is missing or disabled, and the Control Room Health check shows G13 as in place (2.9.0 showed "1 missing", which failed the CI browser test `coreguard-health.spec.ts`). No other check changed.
- Registry test: every guard in the ratchet has a trigger in the manifest, and new triggers exist in the migrations.

## 2.9.0

- Guard G13 (migration `074_cheques.sql`): the cheque register. A cheque is never deleted (it is cancelled); what is written on it (customer, number, bank, date, amount) never changes; it moves only pending → deposited → dishonoured or pending → cancelled; a post-dated cheque is not deposited before its date; a deposit carries its bank account, date and receipts and a dishonour its entry, returned-cheque item and date; the same bank and cheque number is in the register once unless the earlier one was cancelled (`cg_cheques_same_cheque_uq`).
- New check CG-A13 (high, revision 1): the cheque register agrees with the books (receipts of a deposited cheque, the return entry and returned-cheque item of a dishonoured one, no entries on a pending or cancelled one). Four detector cases.
- `returned_cheque` and `customer_debit_note` are AR invoice types (`AR_INVOICE_TYPES`), so CG-A01/A02/A03/A05/A07/A08/A12 and CG-T01 see them like a sales invoice. Their SQL text changed only by this list; their revisions stay, because no such document existed before and the verdicts on existing data are the same.
- CG-A05 revision 2: a returned cheque is read from its receivable line only. Its bank line is the cheque going back out of the bank, not money paid at the time of the document (as on a cash sale). One new detector case.
- Expert review fingerprints leave out `requiresModule`: building the feature an event waited for does not undo its reviews.
- Golden replay: GC-010 E07, E11, E12 and E13b no longer wait for a module; E16 runs after E12.

## 2.8.0

- Guard G12 (migration `073_expert_review.sql`): expert review records are append only. A decision, citation, owner resolution, CA answer or key sign-off cannot be changed or deleted; a changed mind is a new row and the newest decision of each expert counts. Maintenance may still clean up. The ten review tables have row-level security with no company policy, so only the platform login reads them.
- Expert review rules (`src/golden/review.ts`): event fingerprints (a changed answer key needs a fresh review), event and company status (one approval certifies an event), invite validity, lock-out after 5 wrong passwords, and what a decision, citation and expert profile need. `golden/rules.v1.json` gives every rule id its title, text and source for the review screens.

## 2.7.0

- CG-T01 revision 2: output VAT of the documents now includes the VAT of a customer advance in the month it was received, less the VAT moved to an invoice when the advance is applied (`party_advances.vat_amount`, `party_advance_allocations.vat_amount`, migration `072_advance_vat.sql`). Two new detector cases.
- Golden replay: the 9 open differences are closed (VAT on customer advances, VAT on a supplier's delivery charge, a counter sale paid two ways, a hire deposit used for an existing invoice, a settlement discount credit note, a supplier rebate credit note). Waiver CGW-0001 is closed. Ratchet: GC-001, GC-003, GC-006, GC-010 and GC-011 join the companies without an open difference.

## 2.6.0

- Golden replay (Step 9): the 12 golden companies run through the real actions and are compared with their answer keys to the cent, by CoreGuard's own SQL and by BookOne's own reports. Lab suites `golden` and `restore-agreement` are real. Ratchet: the 7 companies without an open difference. All keys are still drafts without the accountant's signature.
- Properties P01 to P13 (Step 10) against an independent integer-cent model (`src/golden/oracle.ts`), 200 runs each in the image workflow, with a fixed seed. Ratchet: all 13, 200 runs.
- Weekly mutation tests, report only. `mutationScore` stays empty for the first 4 weeks.
- No check or guard changed.

## 2.5.0

- Guard G08 (migration `067_coreguard_hash_chain.sql`, Step 11): every posted entry is sealed in a hash chain per company. Differences from Appendix A, all stricter: a deleted entry is reported, the web app may not run the backfill, the first start seals the entries that exist already, and an amount that is not a number can be sealed (and is found by CG-L01).
- Migration `070_coreguard_platform_checks.sql`: `coreguard.app_logins` and `coreguard.cross_company_refs()`.
- New checks at revision 1, each with a detector: CG-L06, L09, L11, L12, L13, S02, S04, A05, A06, A07, I03, I04, I05, T01, T02, P03, P04, P05. CG-P05 was code in the worker; it is a registry check now, with the same findings. All 43 checks of the guide exist.

## 2.4.0

- Migration `066_coreguard_allocations.sql` (Step 8): guard G11 (an allocation names its operation, payer and debtor; third-party payments need reason and reference), guard G04 for allocations (undo is a reversing row), `cg_allocation_once`, and the Step 8 columns.
- New checks at revision 1, each with a detector: CG-A04, CG-A09, CG-A10 (moved from Step 7), CG-A12.
- CG-A01, CG-A02 and CG-A08 revision 2: the part of a receipt or payment that is not allocated yet counts as an open item. Only payments with allocations written since G11, and never below zero, so they report everything they did before.

## 2.3.0

- Guard G10 (migration `065_coreguard_party_guard.sql`): lines on customer, supplier and advance control accounts name the party. Difference from Appendix A: the reversal of an entry from before the guard may mirror it without a party (Step 7i, product 2.40.8).
- `parties.merged_into_id`: whose the posted lines of a merged duplicate are now.
- New checks at revision 1, each with a detector: CG-A08, CG-A11, CG-I06. CG-A10 follows in Step 8, because it reads a column of Step 8.

## 2.2.0

- Migration `064_coreguard_operations.sql`: `coreguard.claim_operation()` (operation keys bound to the request), `cg_post_once_live` (a document has one live posting) and `cg_movement_once` (Step 7a, product 2.40.0). CG-P01 also expects these. No check changed.

## 2.1.0

- Migration `068_coreguard_housekeeping.sql`: `coreguard.expire_waivers()` and `coreguard.apply_retention()`, for the worker (Step 4, product 2.38.0). CG-P01 also expects these two functions. No check or guard changed.

## 2.0.0

- Database guards G01–G07 and G09 (Step 2, product 2.36.0).
- Sentinel: 18 checks at revision 1 — CG-L01, L02, L03, L04, L05, L07, L08, L10, L14, S01, S03, A01, A02, A03, I01, I02, P01, P02 — each with a detector test; per-company runner, registry, ratchet, ruleset lock and command line (Step 3, product 2.37.0). The guide fixes the version at 2.0.0 for this step.
