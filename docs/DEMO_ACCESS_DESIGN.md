# Demo access: a private BookOne for each visitor

Written 2026-12-23. **Design confirmed by the owner the same day; nothing here is built.** The owner's request: a page where a visitor gives their name, business name and email, receives a username and password by email, tries BookOne and a demo website, may enter any transaction, never sees another visitor's changes, and everything returns to our default after about a day.

## 1. The decision in short

**Every visitor gets their own copy of the demo company, on a separate demo system. After 24 hours the copy is closed and erased.**

One shared login cannot do what is asked: two people in the same company see the same books, and a reset would wipe one person's work while another is using it. With a copy each, there is nothing to separate and nothing to reset. A visitor who wants a fresh start gets a new copy.

## 2. What the visitor sees

1. On bookone.lk they press **Try the demo**. It opens `demo.bookone.lk/start`.
2. They enter name, business name and email. An unticked box asks whether we may contact them afterwards.
3. The email arrives with a **Open my demo** button, and the username (their email) and a password made for this copy.
4. They land in the demo company: a trading business with a year of sales, stock, cheques, VAT and a bank statement to reconcile. A bar at the top says "Demo. Erased in 23 h 10 min" with **Start again** and **Start my own company**.
5. A short list suggests what to try: make a VAT invoice, bank a post-dated cheque, match the bank statement, ask Orbit for the profit, take an order from the demo shop.
6. They do what they like. Nobody else sees it.
7. After 24 hours the login stops working and the copy is erased. A last email offers a free trial.

## 3. What exists, and what is missing

Read from the code on 2026-12-23.

| Need | Today |
|---|---|
| Copy a company with new ids | **Exists.** `packages/db/src/archive`: `restoreTenantDataArchive` fills an empty company, checks journals, stock and balances, and compares the trial balance |
| Keep companies apart | **Exists.** Row-level security per company, with the limited database login |
| Copy the brand website | **Missing.** `storefront_sites` and `storefront_site_hosts` are left out of an archive on purpose, because addresses are unique |
| Erase a company | **Missing, on purpose.** Posted entries cannot be deleted. Real companies are only archived |
| Demo data | **Missing.** `packages/coreguard/golden/gc-001-lanka-traders` is a good starting story, but it is test input, not a finished company |
| Email | **Exists.** Resend and the notification outbox |

## 4. Why a separate system

- Erasing books must never be possible in the database that holds customers' books.
- Strangers will type anything and upload anything. It should not reach the server customers depend on.
- A busy demo day must not slow the real product.

So `demo.bookone.lk` runs the same BookOne image as its own stack, with its own database, file storage and secrets. It is **not** on the production server: it runs on the staging VPS, beside testing (DM-D5).

**The lock:** the demo database is marked as a demo when it is created. The erase routine checks that mark and a demo setting, and refuses otherwise. A database holding a company that was not made as a demo can never receive the mark.

**On the staging VPS (DM-D5).** Its own stack, database, storage bucket, secrets and tunnel address, with nothing shared with testing. Memory and CPU limits on both stacks keep a busy demo and a test from slowing each other; the pool size and the limit on live copies come from the free memory measured in D0. The demo follows the released version, like production, and never a version still being tested.

**Beside `app.bookone.lk`.** The two addresses share a domain, but BookOne's sign-in cookie is tied to one exact address (`__Host-`, `packages/auth/src/session-cookie.ts`), so a demo login cannot act on the real system. D1 tests this.

## 5. How a copy is made and erased

1. **Master company.** A script builds it every night through BookOne's own actions, with dates counted back from today, so it never looks old. CoreGuard must pass on it before it is used. If not, yesterday's master stays.
2. **Ready copies.** A few copies wait in a pool, so a visitor does not wait for one to be built. Taking one sets the business name to theirs and creates their login.
3. **Clock.** 24 hours from the first sign-in, and at most 3 days from the request if they never sign in.
4. **Close, then erase.** At the end the login and sessions stop at once. An hourly job then erases the rows, files, shop and user.
5. **Weekly rebuild.** The whole demo database is made again from nothing once a week, which catches anything the hourly job missed. New requests wait during it; copies in use finish first.

**To prove first (D0):** erasing goes through the ledger guards with the maintenance login, as restore does for an empty company. Later guards (cheques, stocktakes, withholding, assets) have their own rules. If a clean erase is not possible, the copy is only closed, and the rebuild does the erasing.

## 6. The demo website

Each copy gets its own shop at an address such as `garden-7k2f.<shop domain>`, showing the copy's own products and stock. An order placed there appears in that visitor's BookOne, which is the best moment of the demo.

It needs one new piece: making a site and its sales channel from a template, with products matched to the copy's new ids. It also needs the shops' server (launch phase L5), so it comes second. Demo shops carry a "Demo shop, nothing is sold" bar, are hidden from search engines, take no card payment and close with the copy.

## 7. Limits that protect us and the visitor

| Risk | Rule |
|---|---|
| Used to send spam | Nothing leaves the demo: emails and messages are shown on a "Would have been sent" screen |
| AI cost | 100 AI credits per copy and a monthly cap for all demos; when it is reached, Orbit shows recorded answers |
| Robots asking for demos | Turnstile, a limit per address, one live demo per email |
| The password in an email | It opens only this copy, is stored only as a hash and dies with it. The button asks for one press, so mail scanners do not use it up |
| Harmful or huge uploads | Small size, few types, erased with the copy |
| Real customer details typed in | A notice on first sign-in: use made-up details, it is erased tomorrow |
| Doors to the outside | No team invitations, API keys, webhooks, connectors or partner access |
| Too many at once | A limit on live copies; after that a visitor is told when to expect the email |

## 8. What we keep

Only the request: name, business name, email, date, whether they signed in, which screens they opened (counts, not content), and whether we may contact them. Shown in Control Room → Demo requests, with a way to delete one. Nothing they typed inside the demo is kept. The Privacy page must say this, and the lawyer should check it against the Personal Data Protection Act (W2 of the website plan).

## 9. Work, in slices

| Slice | What | Done when |
|---|---|---|
| **D0** | Trial on this PC: copy a year of data and erase it; measure time and size; write the CoreGuard rules | We know the seconds per copy, the space per copy and that erase leaves no row |
| **D1** | Master company, pool, request page, email, demo bar, 24-hour end, erase, limits, Control Room list, demo stack file | Two people use demos at the same time and see nothing of each other; after the end no row, file or login is left |
| **D2** | A demo shop for each copy | An order in the shop reaches only its own copy |
| **D3** | Suggested tasks, last email, "Start my own company" carrying name and email to sign-up, figures on how many go on to a trial | The owner can see requests, first sign-ins and trials started |

**Place in the plan:** after launch phase L3, because the demo uses the same production stack and mail. D2 waits for L5. D0 can be done at any time.

### Rules and tests that come first (Rule Zero)

- Erase refuses on a database without the demo mark, and the mark cannot be set where another company exists.
- After an erase, a count over every table that carries a company id is zero for that company. The table list comes from the database, so a new table cannot be forgotten.
- The other copies' trial balances are the same before and after an erase.
- The master passes every CoreGuard check before a copy is made from it.
- Copy A's session, files, shop and numbers never answer for copy B.

## 10. Decisions

**All confirmed by the owner on 2026-12-23**, with the address `demo.bookone.lk` on the staging VPS.

| # | Question | Decision |
|---|---|---|
| DM-D1 | One shared demo login, or a copy each? | **A copy each** (section 1) |
| DM-D2 | How long? | **24 hours from the first sign-in**, as a setting |
| DM-D3 | Sign in how? | **Button in the email, with username and password beside it** |
| DM-D4 | Which business? | **A shop with stock, cheques, VAT and an online shop.** An event-hire demo can follow |
| DM-D5 | Where does it run? | **The staging VPS, as its own stack, at `demo.bookone.lk`.** Never on production |
| DM-D6 | May we contact them afterwards? | **Only if they tick the box**, apart from the one email when the demo ends |
| DM-D7 | Before D1 is ready? | The website offers "Get early access", and we show BookOne in a call |
