import { redirect } from 'next/navigation';
import { ReviewLoginForm } from '@/components/review/review-login-form';
import { currentReviewExpert } from '@/lib/review-session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Expert review sign in · BookOne' };

export default async function ReviewLoginPage() {
  const expert = await currentReviewExpert();
  if (expert) redirect(expert.setupOnly || expert.status !== 'active' ? '/review/setup' : '/review');
  return <ReviewLoginForm />;
}
