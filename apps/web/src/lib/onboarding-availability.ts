/**
 * Which first-time registration choices are open. Personal finance and sole proprietor books are shown on the
 * onboarding screen as "Coming soon" and refused by `completeEntityOnboarding` until they are switched on here.
 */
export type OnboardingBucket = 'personal' | 'sole_prop' | 'company';

export const ONBOARDING_OPEN: Readonly<Record<OnboardingBucket, boolean>> = {
  personal: false,
  sole_prop: false,
  company: true,
};

export const ONBOARDING_COMING_SOON_MESSAGE =
  'Personal finance and sole proprietor books are coming soon. Choose Company (Pvt Ltd) for now.';

export function isOnboardingBucketOpen(bucket: string): boolean {
  return (ONBOARDING_OPEN as Record<string, boolean>)[bucket] === true;
}
