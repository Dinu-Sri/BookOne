import { redirect } from 'next/navigation';
import { getAiConsole } from '@/app/actions/platform-ai';
import { getTenantInfo } from '@/app/actions/workspace';
import { AiCompanies, AiDefaults, AiModels, AiOverview, AiProviders } from '@/components/control-room/ai-console';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2 } from '@/components/module/list-page';
import { Badge } from '@/components/ui/bookone-ui';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { aiMonthLabel } from '@/lib/ai-budget';
import { isPlatformAdmin } from '@/lib/platform-admin';

export const metadata = { title: 'AI · Control Room' };

/** Control Room → AI (docs/AI_AGENTS_DESIGN.md section 8.5): the platform's AI switch, providers, models, defaults and companies. */
export default async function ControlRoomAiPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/control-room/ai');
  }
  if (!isPlatformAdmin(tenant)) redirect('/');
  const data = await getAiConsole();
  const spent = data.byAgent.reduce((s, r) => s + r.costLkr, 0);
  const keyIssues = data.providers.filter((p) => p.enabled && (p.key.state === 'missing' || p.key.state === 'unreadable')).length;
  const over = data.companies.filter((c) => c.moduleOn && c.budget === 'over').length;
  const withModule = data.companies.filter((c) => c.moduleOn).length;

  return (
    <BookOneShell active="AI" tenant={tenant}>
      <div className="workspace ux-page cr-ai">
        <h1 className="sr-only">AI</h1>
        <ScreenTabs
          label="AI"
          initial={tab}
          head={
            <div className="screen-head">
              <p className="cr-ai-head-sum">
                <span>{data.settings.enabled ? <Badge tone="success">AI on</Badge> : <Badge tone="danger">AI off for every company</Badge>}</span>
                <span>
                  {withModule} {withModule === 1 ? 'company has' : 'companies have'} the AI module
                </span>
                <span>
                  {aiMonthLabel(data.month)}: <strong>{formatLKR2(spent)}</strong>
                </span>
              </p>
            </div>
          }
          tabs={[
            {
              id: 'overview',
              label: 'Overview',
              count: over || undefined,
              tone: over ? 'danger' : undefined,
            },
            {
              id: 'providers',
              label: 'Providers',
              count: keyIssues || undefined,
              tone: keyIssues ? 'warning' : undefined,
            },
            {
              id: 'models',
              label: 'Models',
              count: data.models.filter((m) => !m.retired).length,
            },
            { id: 'defaults', label: 'Defaults' },
            {
              id: 'companies',
              label: 'Companies',
              count: data.companies.length,
            },
          ]}
          panels={{
            overview: <AiOverview data={data} />,
            providers: <AiProviders data={data} />,
            models: <AiModels data={data} />,
            defaults: <AiDefaults data={data} />,
            companies: <AiCompanies data={data} />,
          }}
        />
      </div>
    </BookOneShell>
  );
}
