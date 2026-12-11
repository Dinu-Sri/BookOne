# CHG-20261211-assets-phase-c-staging-check — v2.61.0 checked on staging

Status: checked on staging; one wording fix for the next version.

- Author/agent and date: Claude (Opus 5.5), 2026-12-11. Owner: "2.61.0 is live now. u can check and proceed to our remaining works."
- Staging v2.61.0 · fcc7090, company ZZ-TEST v2.46 VAT (40 assets), signed in as the owner.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.
- Owner decision recorded: the AI module (roadmap item 9, docs/AI_AGENTS_DESIGN.md) is built after item 8 (decision D2).

## Checked

| Step | Result |
|---|---|
| Migration 082 on start | Verification screen loads; Due tab shows 40 |
| Start a round (one location, 1 asset) | AVR-2026-0001 started; the scope count updated as places were chosen (Kandy 0, Colombo 1) |
| Count by scan (AST-000040) | Marked found; 1 of 1 counted; scan field stays ready |
| Hand over, approve with signature | The signature pad takes ink inside the Summary tab (v2.61.0 fix live); confirm says "Nothing is posted"; round closed, owner approval of own count noted, signature shown |
| Report | Signature image served; facts correct |
| Due count | 40 → 39 |
| Layout | 1366×768: list, start page and round page do not page-scroll; tables fit their cards. 768: closed list stacks into labelled rows, no sideways scroll |

The round closed with no write-offs or moves, so nothing was posted on the test company.

## Not checked

- The Company-only sign-up tiles (v2.60.3): they show only to a company that has not chosen its type, so checking them needs a fresh sign-up or a new company on staging. Left for the owner or a later check with permission to create a test account.

## Finding

| # | Screen | Finding | Fix |
|---|---|---|---|
| 1 | Round report | "1 assets: 1 found …" | Singular for one (in the next version) |
