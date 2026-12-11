import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ONBOARDING_OPEN,
  isOnboardingBucketOpen,
} from '../../../apps/web/src/lib/onboarding-availability';

const web = join(__dirname, '../../../apps/web/src');

// Registration offers Company (Pvt Ltd) only; personal finance and sole proprietor show "Coming soon" (owner, 2026-12-11).
describe('first-time registration choices', () => {
  it('only Company is open', () => {
    expect(ONBOARDING_OPEN).toEqual({ personal: false, sole_prop: false, company: true });
    expect(isOnboardingBucketOpen('company')).toBe(true);
    expect(isOnboardingBucketOpen('personal')).toBe(false);
    expect(isOnboardingBucketOpen('sole_prop')).toBe(false);
    expect(isOnboardingBucketOpen('pending')).toBe(false);
  });

  it('the server action refuses a closed choice', () => {
    const src = readFileSync(join(web, 'app/actions/entity-onboarding.ts'), 'utf8');
    expect(src).toMatch(/if \(!isOnboardingBucketOpen\(entityKind\)\)/);
  });

  it('the tiles use icons, not emoji, and mark closed choices Coming soon', () => {
    const src = readFileSync(join(web, 'components/onboarding/onboarding-client.tsx'), 'utf8');
    expect(src).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(src).toMatch(/Coming soon/);
    expect(src).toMatch(/from 'lucide-react'/);
  });
});
