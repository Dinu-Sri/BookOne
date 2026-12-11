import { redirect } from 'next/navigation';
import { getVerificationStartData } from '@/app/actions/asset-verification';
import { getTenantInfo } from '@/app/actions/workspace';
import { StartRoundForm } from '@/components/assets/verification-forms';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { todayString } from '@/components/module/list-page';
import { FormBackLink } from '@/components/ui/form-shell';
import { assertScreenAccess } from '@/lib/access';

export const metadata = { title: 'Start a verification round' };

export default async function StartVerificationRoundPage() {
  let tenant;
  let data;
  try {
    [tenant, data] = await Promise.all([getTenantInfo(), getVerificationStartData()]);
  } catch {
    redirect('/login?from=/assets/verification/new');
  }
  await assertScreenAccess('/assets', 'write');
  return (
    <BookOneShell active="Asset verification" tenant={tenant}>
      <div className="workspace ux-page">
        <FormBackLink href="/assets/verification" parent="Asset verification" />
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">Start a verification round</h1>
              <p>Choose what to count. The assets in use there are listed the moment the round starts; later moves do not change the list.</p>
            </div>
          </div>
        </header>
        <div className="ux-split">
          <StartRoundForm brands={data.brands} locations={data.locations} categories={data.categories} people={data.people} today={todayString()} />
          <aside className="ux-guide" aria-label="Before you start">
            <h2>Before you start</h2>
            <p>
              <strong>Nothing is held:</strong> assets can still be moved, assigned and depreciated while they are counted.
            </p>
            <p>
              <strong>Labels:</strong> print labels first under Asset register so counters can scan them with a phone.
            </p>
            <p>
              <strong>Write-offs:</strong> run depreciation up to last month before the round closes, so assets leave at their book value.
            </p>
          </aside>
        </div>
      </div>
    </BookOneShell>
  );
}
