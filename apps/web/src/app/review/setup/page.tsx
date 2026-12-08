import { ReviewerSetupForm } from '@/components/review/reviewer-setup-form';
import { BrandLockup } from '@/components/ui/bookone-ui';
import { requireSetupExpert } from '@/lib/review-session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Set up your reviewer account · BookOne' };

export default async function ReviewSetupPage() {
  const expert = await requireSetupExpert();
  return (
    <div className="review-app">
      <header className="review-top">
        <BrandLockup compact />
        <div className="review-who">
          <span>{expert.email}</span>
        </div>
      </header>
      <main className="review-body ux-page">
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">Set up your reviewer account</h1>
              <p>Your account is tied to {expert.email}. Choose your own password and tell us your qualifications.</p>
            </div>
          </div>
        </header>
        <ReviewerSetupForm editing={false} />
      </main>
    </div>
  );
}
