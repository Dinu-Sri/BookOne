import type { ReactNode } from 'react';
import Link from 'next/link';
import { reviewerLogout } from '@/app/actions/review-portal';
import { BrandLockup, Button } from '@/components/ui/bookone-ui';
import type { ReviewExpert } from '@/lib/review-session';

/** The reviewer's frame: no company navigation, only the golden companies, the library and their profile. */
export function ReviewShell({ expert, active, children }: { expert: ReviewExpert; active: 'companies' | 'library' | 'profile'; children: ReactNode }) {
  const link = (key: typeof active, href: string, label: string) => (
    <Link href={href} aria-current={active === key ? 'page' : undefined}>
      {label}
    </Link>
  );
  return (
    <div className="review-app">
      <header className="review-top">
        <BrandLockup compact href="/review" />
        <nav aria-label="Expert review">
          {link('companies', '/review', 'Golden companies')}
          {link('library', '/review/library', 'Standards library')}
          {link('profile', '/review/profile', 'My profile')}
        </nav>
        <div className="review-who">
          <span title={expert.email}>{expert.fullName ?? expert.email}</span>
          <form action={reviewerLogout}>
            <Button type="submit" variant="ghost">
              Sign out
            </Button>
          </form>
        </div>
      </header>
      <main className="review-body ux-page">{children}</main>
    </div>
  );
}

export const lkr = (cents: number) =>
  (cents / 100).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
