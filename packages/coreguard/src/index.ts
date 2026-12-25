/** CoreGuard: Sentinel checks, registry and the per-company runner (guide Step 3). */
export { COREGUARD_VERSION } from './version';
export type { CheckArea, CheckDefinition, CheckFinding, CheckSeverity } from './types';
export * from './constants';
export { REGISTRY, checkById, validateRegistry } from './registry';
export { FINANCIAL_SURFACE } from './surface';
export {
  applies,
  fingerprint,
  loadTenantContext,
  recordRun,
  runChecks,
  summarize,
  type CheckOutcome,
  type CheckResult,
  type FindingRow,
  type TenantContext,
  type TenantRunResult,
} from './sentinel/run-tenant';
export { MANIFEST_CONSTRAINTS, MANIFEST_FUNCTIONS, MANIFEST_INDEXES, MANIFEST_TRIGGERS } from './guards/manifest';
export {
  REQUIRED_APPROVALS,
  INVITE_VALIDITY,
  QUALIFICATION_TYPES,
  EXPERTISE_AREAS,
  MIN_PASSWORD_LENGTH,
  goldenEventFingerprint,
  eventReviewStatus,
  companyReviewStatus,
  inviteValidUntil,
  inviteState,
  registerFailedAttempt,
  temporaryPasswordProblem,
  decisionProblem,
  expertSetupProblem,
  loadGoldenReview,
  type InviteValidity,
  type EventReviewStatus,
  type ReviewDecision,
  type GoldenReviewCompany,
  type GoldenReviewEvent,
  type QualificationInput,
  type CitationInput,
} from './golden/review';
export { profitLinesSql } from './sql/profit-lines';
