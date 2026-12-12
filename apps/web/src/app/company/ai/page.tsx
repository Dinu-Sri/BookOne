import { redirect } from 'next/navigation';
import { getShadowSummary } from '@/app/actions/ai-reconcile';
import { getCompanyAi } from '@/app/actions/ai-settings';
import { getTenantInfo } from '@/app/actions/workspace';
import { AiSettingsForm } from '@/components/ai/ai-settings-form';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'AI settings' };

/** Company → AI Settings (docs/AI_AGENTS_DESIGN.md section 12). Shown when the company has the AI module. */
export default async function AiSettingsPage() {
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/company/ai');
  }
  await assertScreenAccess('/company/ai', 'read');
  if (!tenant.modules?.ai) redirect('/company/details');
  const view = await getCompanyAi();
  const shadow = view.reconcileShadow ? await getShadowSummary().catch(() => null) : null;

  return (
    <BookOneShell active="AI Settings" tenant={tenant}>
      <div className="workspace ux-page ai-settings-page">
        <h1 className="sr-only">AI settings</h1>
        <AiSettingsForm view={view} canWrite={jobCanWrite(tenant, 'AI Settings')} shadow={shadow} />
      </div>
    </BookOneShell>
  );
}
