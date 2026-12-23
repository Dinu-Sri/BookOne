# CHG-20261223-website — bookone.lk website, first version

Status: built and checked locally; not public.

- Author/agent and date: Claude, 2026-12-23
- Product version and base: 2.90.0 on `b532183`, master
- Before/after: BookOne had no public website. `website/` now builds nine static pages. Example: on the Prices page, 85 people, 3 companies and 2 websites give LKR 17,500 a month or 175,000 a year.
- Must remain correct: the product. No product code is changed.
- Changed paths: `website/**`, `docs/WEBSITE_PLAN.md`, project records, `.claude/launch.json` (local preview)
- Accounting, stock, tenant and customer-data effects: none. No database, no secrets, no form is sent.
- Migrations: none
- Deployment: none yet. Planned: its own repository and Cloudflare Pages.
- Checks executed (Node 22, Windows):
  - `npm test` in `website/`: 7 passed, 0 failed (links and anchors, security headers, ids, claims, no internal prices, price settings, release stop).
  - `npm run release`: refuses, naming the four unfinished items, as intended.
  - Layout check in the browser at 375, 768, 1024 and 1440 px on all nine pages: nothing outside the page, no overlap, nothing close to the edge, no control under 43 px. The only flag was the arrow drawn between two cards on purpose.
  - Contrast of 15 text and background pairs: one miss (opening text), fixed to 4.93.
  - Used by hand: suggestions, tabs, phone menu, price, cheque.
- Not run: product lint, type check and test suites (no product code changed); Safari, Firefox and real phones; a screen reader; the email button with a real mail app.
- Second pass, same day (owner: more premium, glass, shadows, animation):
  - Glass panels, layered shadows, window frames around the product screens, dark sections, on all pages.
  - Motion: a pointer marked "You" plays the approval demo until the visitor takes over; tabs play through until one is chosen; the cheque steps play once; light sweeps, rises and a drawn tick. **Pause motion** (opening panel and footer) and the device's reduced-motion setting stop it.
  - Repeated: `npm test` 7 passed; layout check on nine pages at four widths clean; demo loop, tab play, take-over and pause tried in the browser; contrast on glass worked out against the brightest colours behind it.
  - Not measured: smoothness on a low-cost phone.
- Third pass, same day (owner: calmer opening, moving background, a better finish, AI mascot, map, search and AI readiness, standards):
  - Opening: the tick behind the panel is gone; the grid drifts and light runs along its lines; the end is a blooming tick with "All done" and "Watch it again".
  - New: Orbit section, map on Sri Lanka, Standards and Questions pages, schema.org facts, `llms.txt`, plain-text copies.
  - Wording corrected: the site no longer says a tax invoice has "every detail" or what "the law asks for", because the invoice number differs from gazette 2481/22 (see `docs/HANDOFF.md` section 3).
  - `npm test`: 10 passed, three runs in a row. One earlier run failed on one test while the preview server was rebuilding the same folder; the likely cause is that overlap.
  - Layout check: 11 pages at 375, 768, 1024 and 1440 px, clean. Demo, finish, Orbit and map looked at in the browser.
  - Also written: `docs/DEMO_ACCESS_DESIGN.md` (design only).
- v2.90.1: published at https://bookone.lk from `Dinu-Sri/bookone-website`; `website/` removed from this repository. 11 site tests pass; ten pages, headers, `www` and crawler access checked live.
- Open: W1 to W8 in `docs/WEBSITE_PLAN.md`.

## UI/UX impact

Not a product screen. The registry primitives and `.ux-*` kit belong to the app and are not used; colours and logo follow the BookOne brand, with violet for AI as in the app.

## CoreGuard impact

None: no financial file touched. The withholding tax example on the site follows the help page (5 % on the month's total once it is above LKR 100,000) and says it is an example.
