# CHG-20261209-stocktake-help-mdx — Stocktake help page builds again

Status: ready-for-QA.

- Author/agent and date: Claude (Opus 5.5), 2026-12-09.
- Product version: 2.51.1; base 3294354 (v2.51.0) on master. CoreGuard unchanged (2.11.0).
- QA repository revision and companion PR/change ID: none.
- Intended behaviour: the v2.51.0 help page `inventory/stocktake.mdx` wrote the quarantine name as `"<location> · Damaged"`; MDX reads `<location>` as a tag, so the web build failed in CI ("Expected a closing tag for `<location>`") and no image was built. The text now reads "(location name) · Damaged". No other change.
- Existing behaviour that must remain correct: every other docs page; the v2.51.0 features (unchanged).
- Changed paths: `apps/web/content/docs/inventory/stocktake.mdx`.
- Checks executed: MDX compile of the page with `@mdx-js/mdx` 3.1.1 — the v2.51.0 file fails with the CI error, the fixed file compiles; CoreGuard gate; workspace lint, typecheck and test.
- Not run: the full `next build` locally (the dev server on port 3210 uses the same `.next` folder); CI builds it.
- Known gaps: none new.

## UI/UX impact

- Help text only. Checklist: [x] plain words, [x] no layout change.

## CoreGuard impact

- None: no financial-surface path changed (docs content only).
