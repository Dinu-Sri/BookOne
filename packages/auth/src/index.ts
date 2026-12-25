export { auth } from './auth';
export { sendAuthEmail } from './email';
export { expertInviteEmail, noticeEmail, shopOrderEmail } from './email-messages';
export { migrateLegacyCredentials } from './legacy-login';
export { createCredentialLogin, setCredentialPassword } from './create-login';
export { signOut } from './sign-out';
export {
  getSession,
  requireTenantContext,
  withTenantAuth,
  getAuthIdentity,
  getSignInIdentity,
  getSignInStep,
  requiresTwoFactor,
  INVITE_COOKIE,
  REFERRAL_COOKIE,
} from './session';
export type { Session, SessionUser, AuthIdentity, SignInIdentity, SignInStep } from './session';
export {
  secondFactorState,
  twoFactorPolicy,
  setTwoFactorPolicy,
  skipDaysLeft,
  skipTwoFactorSetup,
  type TwoFactorPolicy,
  twoFactorOverview,
  beginTwoFactorSetup,
  confirmTwoFactorSetup,
  confirmSignInCode,
  replaceRecoveryCodes,
  confirmSecondFactor,
  turnOffTwoFactor,
  resetTwoFactorByOperator,
  twoFactorOnForEmails,
  authUserIdForEmail,
  MAX_WRONG_CODES,
  LOCK_MINUTES,
  type SecondFactorState,
  type TwoFactorOverview,
} from './two-factor';
export { isPlatformAdminEmail, platformAdminEmails } from './platform-admin-email';
export {
  CATALOG_VERSION,
  PERMISSION_KEYS,
  PRIVILEGED_KEYS,
  SCREEN_DEFS,
  ACTION_PERMISSIONS,
  navHrefToPermissionPrefix,
  screenKeyFromHref,
  isPrivilegedKey,
  isActionPermissionKey,
  permissionGrantAliases,
  canonicalPermissionKey,
  type PermissionKey,
  type AccessLevel,
} from './permissions/catalog';
export { JOB_TEMPLATES, templateByKey, type JobTemplateKey } from './permissions/templates';
export { getRequestAccess, loadAccessForUser, type LoadedAccess } from './permissions/load';
export { grantsFromTemplateKey } from './permissions/grants';
export { allows, resolveLevel, isReadOnlyJob, externalDenied } from './permissions/resolve';
export {
  persistedGrantsFromJobForm,
  actionPermissionLevel,
  jobMatrixActionRows,
} from './permissions/job-matrix';
export {
  inDimensionScope,
  isUnrestrictedScope,
  scopeIgnoresJob,
  unrestrictedDimensionScope,
  type DimensionScope,
} from './permissions/scope';
export { seedJobsForTenant, ensureOwnerMembership } from './permissions/seed-jobs';
export { shouldRepairOwnerJob } from './permissions/owner-repair';
export {
  canViewModule,
  canWriteModule,
  entityCanReadModularHistory,
  effectiveModules,
  modulesForPlan,
  parseEntityKind,
} from './permissions/ceiling';
