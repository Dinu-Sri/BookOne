# CHG-20261210-design-system-recheck-2 — Second staging recheck: tables in tabs wrap on tablets

Status: implemented; to be checked again on staging after the image is published.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10. Owner instruction: "Redeployed, recheck".
- Product version: 2.57.1 → 2.57.2. CoreGuard unchanged (2.14.0).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## Staging (v2.57.1 · 50b19ca)

Fixed in v2.57.1 and confirmed: tabs on their own sideways-scrolling row at 768; red attention count; statements at most 640 px at 1920; titles "Health check | BookOne", "Fixed asset | BookOne".

| # | Screen and size | Finding | Fix |
|---|---|---|---|
| 1 | Health check → Companies, tablet 768 | Open findings column cut at the right edge (table scrolled sideways) | Tables inside any `ScreenTabs` tab wrap their text under 1100 px; money stays on one line |
| 2 | Asset → Where and who, tablet 768 | Section heading "Where and who" broken over two lines beside its meta | Section headings in tabs never break; the meta wraps below instead |

## Effect on existing data

None.

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] Tablet: no sideways scroll in tab tables; headings intact
- [ ] Rechecked on staging after the image is published

Shared consumers: every `ScreenTabs` screen.

## CoreGuard impact (required)

None: CSS only.

## Evidence

- Web typecheck, full lint, typecheck and tests before push.
