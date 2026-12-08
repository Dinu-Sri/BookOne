# Expert certification of the golden companies — design

> Status: plan, not built. Written 2026-12-08 at the owner's request. Next in the roadmap (before cheques and withholding tax).
> Companions: `packages/coreguard/golden/README.md`, `docs/coreguard/`, `docs/UI_DESIGN_RULEBOOK.md`, `docs/ACCESS_CONTROL_DESIGN.md`.

## 1. Why

The 12 golden companies hold **334 events** and **55 questions for a chartered accountant**. Every answer key is still `draft`.
BookOne now matches all 12 keys to the cent, but that only proves BookOne agrees with the key. It does not prove the key is right.
Qualified people (chartered accountants, CIMA, ACCA, AAT and similar) must read each event and approve it or not, citing the Sri Lankan standard or law they rely on.
Only then can a key be called **certified**, and the CoreGuard health page say so.

## 2. Who uses it

| Person | Where | What they do |
|---|---|---|
| Owner (platform admin) | Control room → ERP health → **Expert reviews** | Invites experts, sets their temporary password and how long it is valid, uploads the standards library, follows progress, settles disputes, marks a key signed |
| Expert | A separate review area (`/review`) | Completes a profile with qualifications, reads the companies and events, approves or does not approve each event with citations, answers the CA questions |

An expert is **not** a user of any company. They cannot see real company data, only the fictional golden companies, the standards library and other experts' reviews.

## 3. User flow

### 3.1 Owner invites an expert

Control room → ERP health → Expert reviews → **Invite an expert**.

| Field | Control | Notes |
|---|---|---|
| Email | TextField | Required. One expert account per email |
| Name (optional) | TextField | Used in the email greeting |
| Temporary password | TextField with **Generate** and **Show** | At least 12 characters. Stored only as a hash |
| Password valid for | SelectField | 24 hours, 3 days, 7 days (default), 30 days, **No time limit** |
| Message | TextAreaField | A default text the owner can edit |
| Preview | — | Shows the email before it is sent |

- **Send** emails a login link and the temporary password through the existing Resend sender (`packages/auth/src/email.ts`).
- When outbound email is off (staging without `RESEND_API_KEY`), the screen says so and offers **Copy link** to send by hand.
- **No time limit** needs a second confirmation: the password stays usable until the expert first logs in or the owner revokes it.
- Every invite can be **revoked**, **re-sent with a new password** or **extended**.

Security rules:
- The temporary password works **once**. On first login the expert must set their own password.
- Five wrong attempts lock the invite for 15 minutes.
- The email contains no company data.

### 3.2 Expert creates the account

1. They open the link, then enter their email and the temporary password.
2. **Create your reviewer account.** The email is fixed and can't be changed. They fill in:
   - full name, mobile number, a new password (twice);
   - **Qualifications** as a list of entries. They add as many as apply. Each entry has a type, its details, the year and an optional certificate upload (PDF or image). The types:

| Type | Examples | Extra fields |
|---|---|---|
| Degree | BSc Accounting, BBA | Institution |
| Masters | MBA, MSc Finance | Institution |
| PhD | — | Institution, field |
| CA Sri Lanka | ACA, FCA, exam levels passed | Membership no. |
| CIMA | ACMA, CGMA, levels passed | Membership no. |
| ACCA | ACCA, FCCA | Membership no. |
| AAT Sri Lanka | Levels, MAAT, SAT | Membership no. |
| CMA Sri Lanka | — | Membership no. |
| Other | Tax diploma, SLIA | Free text |

   - main areas of expertise as tick boxes: VAT, income tax, SLFRS for SMEs, full SLFRS, inventory, payroll, audit, industries;
   - a confidentiality and honesty declaration to tick.
3. **Submit**, then go to the review home. The owner sees the new expert with their qualifications. Uploaded certificates stay private, visible only to the owner.

### 3.3 Review home

- One card per golden company: name, what kind of business it is, events, and progress. Progress shows reviewed by me, approved, not approved, and disputed.
- A "Standards library" link and a "CA questions" count per company.

### 3.4 Company page

- **About the company:** profile, VAT status, financial year, accounts used, products, opening balances.
- **Events** by month, each row showing date, type, a plain-language summary, my decision, and other experts' decisions.
- Filters: not reviewed by me, disputed, all.
- **CA questions** of the company, answered as text with citations.

### 3.5 Event review screen

The main screen. It must read clearly for an accountant, with no codes on the main surface.

Left side, **what happened and what the books must show**:
- The summary in plain words, the date and the documents (for example INV-0002).
- Inputs as a small table: party, quantities, prices, VAT category, payment account.
- **Expected entry** as a debit/credit table with account code **and name**, party and memo. Totals are shown.
- Stock effect, if any: product, location, lot, quantity, cost.
- Computed figures: net, VAT, total, and other workings.
- The rules the key applied (for example "VAT due when an advance is received"), in words.

Right side, **reviews**:
- **Earlier reviews**, newest first. Each shows the expert's name and qualifications, the decision and date, the reasoning, and the citations (source, page, section). The expert can read these before deciding, as the owner asked.
- **Your decision:**
  - **Approve** or **Do not approve**.
  - Reasoning: required, at least one sentence.
  - If not approved: "What should the entry be?", as free text or a corrected debit/credit table.
  - **Citations**, at least one per decision. Each citation has:
    - source: SelectField from the standards library;
    - page(s): e.g. 12–13;
    - section, paragraph or clause: e.g. LKAS 16 para 7, VAT Act s. 5(1);
    - a short quote or note (optional, at most 300 characters).
  - **Save and next event.**

An expert can change their own decision. Every change is kept, and the history shows on the event.

### 3.6 Standards library

The owner uploads and manages the documents (Control room → Expert reviews → Library). Experts **download** them from the review screen.

Each document records title, issuer, version or effective date, the file (R2 storage, as product images use), and the official web page.

Suggested first set; the owner decides and uploads:
- **Financial reporting:** SLFRS for SMEs; LKAS and SLFRS, especially LKAS 2, 7, 16, 37, 38 and SLFRS 15 (CA Sri Lanka).
- **VAT:** Value Added Tax Act No. 14 of 2002 and its amendments, with the IRD VAT guides.
- **Income tax:** Inland Revenue Act No. 24 of 2017 and its amendments (capital allowances, WHT/AIT).
- **Other law and levies:**
  - Companies Act No. 7 of 2007;
  - Social Security Contribution Levy Act;
  - Tourism Development Levy;
  - Stamp Duty.

Copyright: CA Sri Lanka's standards may limit redistribution. Where BookOne can't share a file, the library entry links to the official page instead of hosting it. Acts and IRD guides are public documents.

## 4. Status rules

| Level | Status | When |
|---|---|---|
| Event | Not reviewed | No decision yet |
| Event | **Certified** | At least the required number of experts approved (default **1**, settable by the owner), and no open "not approved" |
| Event | **Disputed** | At least one expert did not approve. The owner decides: correct the key (the event goes back to review) or accept the approvals and record why |
| Event | Changed since review | The answer key for this event changed after decisions were made. Earlier decisions are kept but no longer count |
| Company | Certified | All events certified and all CA questions answered. The owner can then **Mark key signed**. This records the experts, their membership numbers and the date, sets `answerKeyStatus: "signed"` in the key through a normal commit, and the golden suite reports "passed against a SIGNED answer key" |

Each decision is tied to a **fingerprint (hash) of the event** in that answer key version: its inputs, expected journal, stock lines and computed figures. A key regenerated by `_model/build_all.py` with a different result for an event changes the fingerprint, so the old approval no longer counts.

## 5. Data (new tables, platform level, not per company)

| Table | Holds |
|---|---|
| `review_experts` | email (unique), full name, mobile, password hash, status (invited, active, suspended), created/activated dates |
| `review_invites` | expert, temporary password hash, valid until (null = no time limit), used at, revoked at, sent by, failed attempts |
| `review_qualifications` | expert, type, title, institution, year, membership no., certificate file key |
| `review_sources` | title, issuer, version, effective date, file key or URL, uploaded by, archived |
| `golden_event_fingerprints` | company code, key version, event id, hash. Filled from the keys of the running build |
| `golden_event_reviews` | expert, company code, event id, fingerprint, decision, reasoning, proposed entry, created at. **Append only:** a change is a new row |
| `golden_review_citations` | review, source, pages, section, note |
| `golden_event_resolutions` | owner's decision on a disputed event, with reason |
| `golden_ca_answers` | expert, company, question no., answer, citations (append only) |
| `golden_key_signoffs` | company, key version, experts, signed by owner, date |

## 6. Access and security

- **Two roles, kept apart.** A reviewer session is separate from company users: its own cookie, and only the `/review` pages and their actions. The middleware refuses everything else.
- **Owner pages** stay behind the existing platform-admin check.
- **Passwords:**
  - Temporary passwords are hashed like normal passwords and work once.
  - Experts set their own password, with the same reset flow as users.
  - Two-factor login is optional for experts in the first version.
- **Throttling** on login and invite use. All invite, login, decision and sign-off actions go to the audit log.
- **Expert profiles** (mobile, certificates) are personal data: only the owner sees them. Other experts see name and qualification titles only.

## 7. CoreGuard (rules before code)

1. **Guard:** review, citation, answer and sign-off rows are append only. A database trigger refuses UPDATE and DELETE, as for posted entries.
2. **Gate rule CI-13:** a commit that changes an `expected.v1.json` event whose fingerprint has decisions must carry the trailer `CoreGuard-Expected-Change`. The release notes then list the events that go back to review.
3. **Golden report:** the health page and lab certificate show, per company, "certified events / all events, signed or draft", and name a key as signed only when a sign-off row exists for the **same** key version.
4. **Tests:**
   - a decision on an old fingerprint does not count;
   - a disputed event is not certified;
   - an expert session cannot open company pages or actions;
   - an expired, used or revoked temporary password is refused;
   - "no time limit" works until first use.

## 8. Screens and UI rules

- New pages:
  - Control room: Expert reviews list, Invite, Expert profile, Library, Disputes.
  - Review area: `/review/login`, `/review/setup`, `/review`, `/review/companies/[code]`, `/review/companies/[code]/events/[id]`, `/review/library`.
- Registry controls only: TextField, SelectField, DateField, TextAreaField, FormBackLink. Writes use `withFormPending`.
- Follow `UI_DESIGN_RULEBOOK.md`:
  - one primary action per screen;
  - money with 2 decimals;
  - accounts shown with their names;
  - no raw ids;
  - checked at 1920, 1366×768 and tablet.
- The event screen must work on a tablet, since experts may review away from a desk.

## 9. Build order

1. Data, guard and tests (CoreGuard first).
2. Owner side: invite, email, revoke, library upload.
3. Expert login, account setup and qualifications.
4. Review home, company page, event review with earlier reviews and citations.
5. Status rules, disputes, sign-off and the golden report.
6. CA questions.

Estimated as one release (v2.47.0), possibly two (owner side, then the review side).

## 10. Decisions for the owner

- Required approvals per event: 1 (default) or more?
- Are experts paid or volunteers? Do they need a signed agreement before access? The declaration in 3.2 covers honesty and confidentiality only.
- Which standards may be uploaded, and which only linked.
