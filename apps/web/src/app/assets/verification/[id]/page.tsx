import { notFound, redirect } from 'next/navigation';
import { getVerificationRound } from '@/app/actions/asset-verification';
import { getTenantInfo } from '@/app/actions/workspace';
import { RoundScreen } from '@/components/assets/verification-forms';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { assertScreenAccess } from '@/lib/access';

export const metadata = { title: 'Verification round' };

export default async function VerificationRoundPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let tenant;
  let view;
  try {
    [tenant, view] = await Promise.all([getTenantInfo(), getVerificationRound(id)]);
  } catch {
    redirect(`/login?from=/assets/verification/${encodeURIComponent(id)}`);
  }
  await assertScreenAccess('/assets', 'read');
  if (!view) notFound();
  return (
    <BookOneShell active="Asset verification" tenant={tenant}>
      <h1 className="sr-only">
        {view.number} {view.name}
      </h1>
      <RoundScreen view={view} />
    </BookOneShell>
  );
}
