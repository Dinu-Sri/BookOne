# CoreGuard changelog

One entry per CoreGuard version (guide §6.6). The version is `packages/coreguard/package.json → version`.

## 2.2.0

- Migration `064_coreguard_operations.sql`: `coreguard.claim_operation()` (operation keys bound to the request), `cg_post_once_live` (a document has one live posting) and `cg_movement_once` (Step 7a, product 2.40.0). CG-P01 also expects these. No check changed.

## 2.1.0

- Migration `068_coreguard_housekeeping.sql`: `coreguard.expire_waivers()` and `coreguard.apply_retention()`, for the worker (Step 4, product 2.38.0). CG-P01 also expects these two functions. No check or guard changed.

## 2.0.0

- Database guards G01–G07 and G09 (Step 2, product 2.36.0).
- Sentinel: 18 checks at revision 1 — CG-L01, L02, L03, L04, L05, L07, L08, L10, L14, S01, S03, A01, A02, A03, I01, I02, P01, P02 — each with a detector test; per-company runner, registry, ratchet, ruleset lock and command line (Step 3, product 2.37.0). The guide fixes the version at 2.0.0 for this step.
