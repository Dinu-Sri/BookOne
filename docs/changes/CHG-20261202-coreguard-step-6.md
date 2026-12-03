# CHG-20261202-coreguard-step-6 — CI gate, lab runner and build certificate

Status: implemented; CI passed on `e29e6c0` (Production Check 46913320824, Docker web image 46913320836), local results below. Pushed directly to master. Version: 2.39.0.

- Author/agent and date: Claude Code (Opus 5.5), 2026-12-02. Owner instruction: "work on step 6,7,8 all 3 together".
- Product version and base: 2.38.1 → **2.39.0** (minor); base `924dce1`.
- QA repository revision and companion change: none. No business rule changes.
- Before/after with an example: before, a commit that changed `packages/accounting` without naming a check passed CI. After, CI-1 fails it. Before, the Health check screen said "Uncertified build" always. After, it says "Certified" when the images come from a commit whose gate and lab passed.
- Must remain correct: no posting code, guard or check changed.
- Deployment: the job AgentBridge CoreGuard now needs the new job "CoreGuard gate, lab and certificate", and both image jobs need AgentBridge CoreGuard. (Two publication contract tests fix `needs: [quality, coreguard]` for the images; they are unchanged.) A failed gate or lab means no new image.

## What was added

| Part | File |
| --- | --- |
| Gate, rules CI-1 to CI-11 | `scripts/coreguard/gate.ts`, `pnpm coreguard:gate` |
| Lab | `apps/coreguard/src/lab/run.ts`, `pnpm coreguard:lab` |
| Certificate rules | `apps/coreguard/src/lab/certificate.ts` |
| Import into `coreguard.certificates` at worker start | `apps/coreguard/src/jobs/certificate-import.ts` |
| CI jobs "CoreGuard gate" and "CoreGuard lab" | `production-check.yml` |
| Certificate job; certificate copied into both images | `docker-web.yml`, both Dockerfiles |
| Build certificate card (folded) | Health check screen |

## Decisions and differences from the guide

- **No lab inside the staging container.** The guide asks for it (D14, §6.8.3). The worker image has no migrations, test tools or web code, and the lab login may not create databases or roles, which the guard suites need. The lab runs in CI only; "lab" requests stay unpicked. `COREGUARD_LAB_ENABLED` has no effect yet. **Open: owner decision** whether the container lab is still wanted.
- Suites golden, restore-agreement (Step 9) and properties (Step 10) are reported as `blocked`. The browser lane is `blocked` in the lab because it runs in the AgentBridge CoreGuard job, which the images also need. A skipped test makes its suite `blocked`. A certificate needs migrate, guards, flows, detectors and pilot to have passed.
- CI-3 takes "checks or guards changed" from the ruleset hash. CI-5 allows a new key file; changing or deleting a released one needs the trailer. CI-7 looks at code only: compose files and docs must name the variable. CI-12 is "not applicable" until Step 12.
- CI-1 also fails when the impact section names a check that does not exist, and the surface list before the change counts too, so a change cannot take its own file off the list.
- CI-6 keeps today's limit of 11 writer files; Step 7 lowers it.
- The gate reads a waiver file from the commit itself. That the owner approved it is checked by a person, not by the gate.

## "Done when"

| Item | Status |
| --- | --- |
| A change to the financial surface without an impact section fails CI-1 (throwaway branch) | Done locally on a detached throwaway commit, not as a GitHub PR (owner rule: no branches). Output below. |
| The certificate of the running staging build shows on the screen | **Not done**: needs the stack update after CI publishes the images. |
| Branch protection with the required checks (B3) | **Not done**: owner. Required checks would block direct pushes to `master`, which is how this project works today, so the owner must choose. |

CI-1 demonstration (one comment line added to `packages/accounting/src/index.ts` in a detached worktree, never pushed; exit code 1):

```
CoreGuard gate 7daf12a..4523343: 1 files changed, 1 on the financial surface (52 entries)
CI-1   failed
       The diff touches the financial surface (packages/accounting/src/index.ts), but no CHG in the diff has a "CoreGuard impact" section naming an existing check or guard.
```

## Checks executed (throwaway `postgres:16-alpine`, Windows 11)

- `packages/coreguard/test/gate.test.ts` 16/16: each rule passes on a clean change and fails on the change it exists for. The gate was written together with its tests; there is no red run.
- `@bookone/coreguard-worker` 28/28, with the import on the real writer login.
- Gate on `65e041b..924dce1` (today's repair): CI-1 to CI-11 passed.
- Typecheck of `apps/coreguard`, `packages/coreguard` and `apps/web`: no error in source files.
- Publication contract test (`release-gate-workflow.test.ts`) 4/4.
- Worker image built without and with a certificate file; the worker modules load.
- `pnpm coreguard:lab` ran twice locally and **never passed completely in one run**:
  - Run 1: migrate, guards 50/50, flows 6/6, detectors 49/49 passed. Pilot failed: two publication contract tests (real, caused by my first version of `docker-web.yml`, fixed there) and two database tests at the known local 5 s limit while image builds ran at the same time.
  - Run 2: migrate, guards, flows and pilot passed. Detectors failed with `connect EADDRINUSE`, 45 passed and 4 skipped. Cause not proven; Windows local ports are likely.
  - After that, all of `@bookone/coreguard` passed, 160/160.
- CI is the first complete lab run; it passed (see Status).

## UI/UX impact and existing-design compatibility

- One folded card on the Health check overview, shown only when the build has a certificate. Reuses `ux-disclosure`, `table cg-table`, `Badge`. No new class, control or shared component. Plain words; "Did not run" is never green.
- External QA: `bookone-qa` `a319fb28abc003f618e64966a5f626f6f51cec72`, rules UX-001, 002, 013, 021; not run by QA.
- Not checked yet: how the card looks on a screen. It needs a certificate, so it is checked on staging.

## CoreGuard impact (required when the diff touches the financial surface)

- Financial surface files touched: `scripts/coreguard/**`, `packages/coreguard/test/**`.
- Behaviour before → after: none for the books.
- Guards/checks that cover this: CG-P01 and CG-P02 (lab suite migrate); all others are exercised, unchanged.
- Guards/checks added or changed: none. Golden events, properties: none. Tolerances: none.
- Waivers used: none. CoreGuard version: 2.1.0 (unchanged).
