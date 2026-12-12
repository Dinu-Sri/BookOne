/**
 * Which models answer for a role (docs/AI_AGENTS_DESIGN.md section 8.4): the company's own list if it set one, else the
 * platform's, in order, keeping only models still approved for the role, not retired, whose provider is on and has a key.
 * The first is the model; the rest are fallbacks.
 */
import type { AdapterKind, ModelOptions, ModelSpec, Prices, Provider, Role } from './types';

export type CatalogModel = {
  id: string;
  provider: Provider;
  modelId: string;
  displayName: string;
  prices: Prices;
  maxOutputTokens: number;
  approvedRoles: Role[];
  retired: boolean;
  options: ModelOptions;
};

export type ProviderConfig = {
  provider: Provider;
  adapter: AdapterKind;
  enabled: boolean;
  baseUrl: string;
};

export type RoleLists = Partial<Record<Role, string[]>>;

export type Unavailable = { modelId: string; reason: 'unknown' | 'not_approved' | 'retired' | 'provider_off' | 'no_key' };

export function resolveRole(
  role: Role,
  input: {
    platformRoles: RoleLists;
    companyRoles?: RoleLists | null;
    models: CatalogModel[];
    providers: ProviderConfig[];
    keyFor: (provider: Provider) => string | null;
  },
): { specs: ModelSpec[]; skipped: Unavailable[] } {
  const ids = input.companyRoles?.[role]?.length ? input.companyRoles[role]! : (input.platformRoles[role] ?? []);
  const specs: ModelSpec[] = [];
  const skipped: Unavailable[] = [];
  for (const id of ids) {
    const model = input.models.find((m) => m.id === id);
    if (!model) {
      skipped.push({ modelId: id, reason: 'unknown' });
      continue;
    }
    const provider = input.providers.find((p) => p.provider === model.provider);
    const reason: Unavailable['reason'] | null = !model.approvedRoles.includes(role)
      ? 'not_approved'
      : model.retired
        ? 'retired'
        : !provider?.enabled
          ? 'provider_off'
          : null;
    if (reason) {
      skipped.push({ modelId: model.modelId, reason });
      continue;
    }
    const key = input.keyFor(model.provider);
    if (!key) {
      skipped.push({ modelId: model.modelId, reason: 'no_key' });
      continue;
    }
    if (specs.some((s) => s.catalogId === model.id)) continue;
    specs.push({
      catalogId: model.id,
      provider: model.provider,
      adapter: provider!.adapter,
      modelId: model.modelId,
      displayName: model.displayName,
      baseUrl: provider!.baseUrl,
      apiKey: key,
      maxOutputTokens: model.maxOutputTokens,
      prices: model.prices,
      options: model.options,
    });
  }
  return { specs, skipped };
}

/** The server environment's key for a provider, used when Control Room holds none. */
export const PROVIDER_ENV_KEYS: Record<Provider, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
};
