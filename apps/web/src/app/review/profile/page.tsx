import { ReviewShell } from '@/components/review/review-shell';
import { ReviewerSetupForm } from '@/components/review/reviewer-setup-form';
import { expertProfile } from '@/lib/golden-review';
import { requireReviewExpert } from '@/lib/review-session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'My profile · Expert review · BookOne' };

export default async function ReviewProfilePage() {
  const expert = await requireReviewExpert();
  const p = await expertProfile(expert.id);
  return (
    <ReviewShell expert={expert} active="profile">
      <header className="ux-head">
        <div className="ux-head-text">
          <div>
            <h1 className="page-title">My profile</h1>
            <p>Signed in as {expert.email}. Changes show next to all your decisions, old and new.</p>
          </div>
        </div>
      </header>
      <ReviewerSetupForm
        editing
        initial={{
          fullName: p?.fullName ?? '',
          mobile: p?.mobile ?? '',
          expertise: p?.expertise ?? [],
          qualifications: (p?.qualifications ?? []).map((q) => ({
            kind: q.kind,
            title: q.title,
            institution: q.institution ?? '',
            year: q.year ? String(q.year) : '',
            membershipNo: q.membershipNo ?? '',
          })),
        }}
      />
    </ReviewShell>
  );
}
