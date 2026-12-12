import 'server-only';

/**
 * Reading the platform's AI providers and models (migration 087) into the shapes @bookone/ai uses, and a provider's key:
 * the one saved in Control Room (decrypted with PLATFORM_SECRETS_KEY), else the server environment's. No database access
 * here: callers read the rows on their own connection (Control Room on the platform login, a company run in its context).
 */
import {
  openSecret,
  parseSecretsKey,
  PROVIDER_ENV_KEYS,
  ROLES,
  type AdapterKind,
  type CatalogModel,
  type ModelOptions,
  type Provider,
  type ProviderConfig,
  type Role,
} from '@bookone/ai';

export type ProviderRow = {
  provider: string;
  adapter: string;
  display_name: string;
  enabled: boolean;
  base_url: string;
  key_ciphertext: Buffer | null;
  key_nonce: Buffer | null;
  key_tag: Buffer | null;
  key_last4: string | null;
  key_set_at: Date | string | null;
  data_location: string;
  retention_note: string;
  updated_at: Date | string;
};

export type ModelRow = {
  id: string;
  provider: string;
  model_id: string;
  display_name: string;
  price_input: string | number;
  price_output: string | number;
  price_cache_read: string | number;
  price_cache_write: string | number;
  context_tokens: number;
  max_output_tokens: number;
  supports_tools: boolean;
  options: ModelOptions | null;
  approved_roles: string[] | null;
  approved_at: Date | string | null;
  retired_at: Date | string | null;
};

export const PROVIDERS: readonly Provider[] = ['anthropic', 'openai', 'deepseek', 'openrouter'];

const asProvider = (p: string): Provider => ((PROVIDERS as readonly string[]).includes(p) ? (p as Provider) : 'anthropic');
export const asRoles = (r: unknown): Role[] => (Array.isArray(r) ? r.filter((x): x is Role => (ROLES as readonly string[]).includes(String(x))) : []);

export function providerConfig(row: ProviderRow): ProviderConfig {
  return {
    provider: asProvider(row.provider),
    adapter: row.adapter as AdapterKind,
    enabled: Boolean(row.enabled),
    baseUrl: row.base_url,
  };
}

export function catalogModel(row: ModelRow): CatalogModel {
  const options = (row.options ?? {}) as ModelOptions;
  const input = Number(row.price_input);
  return {
    id: row.id,
    provider: asProvider(row.provider),
    modelId: row.model_id,
    displayName: row.display_name,
    prices: {
      input,
      output: Number(row.price_output),
      cacheRead: Number(row.price_cache_read),
      cacheWrite: Number(row.price_cache_write),
      ...(options.long_price
        ? {
            long: {
              aboveTokens: Number(options.long_price.above_tokens),
              input: Number(options.long_price.input),
              output: Number(options.long_price.output),
            },
          }
        : {}),
    },
    maxOutputTokens: Number(row.max_output_tokens),
    approvedRoles: asRoles(row.approved_roles),
    retired: row.retired_at !== null,
    options,
  };
}

/** Whether PLATFORM_SECRETS_KEY is set and the right size, so keys can be saved in Control Room. */
export function secretsKeyReady(): boolean {
  try {
    parseSecretsKey(process.env.PLATFORM_SECRETS_KEY);
    return true;
  } catch {
    return false;
  }
}

export function envKey(provider: Provider): string | null {
  const v = process.env[PROVIDER_ENV_KEYS[provider]]?.trim();
  return v ? v : null;
}

export type KeyState =
  | { state: 'saved'; last4: string; setAt: string | null }
  /** Saved, but PLATFORM_SECRETS_KEY is missing or changed, so it cannot be opened: save it again. */
  | { state: 'unreadable'; last4: string }
  | { state: 'env' }
  | { state: 'missing' };

function opens(row: ProviderRow): boolean {
  try {
    openSecret(
      {
        ciphertext: row.key_ciphertext!,
        nonce: row.key_nonce!,
        tag: row.key_tag!,
      },
      row.provider,
      parseSecretsKey(process.env.PLATFORM_SECRETS_KEY),
    );
    return true;
  } catch {
    return false;
  }
}

export function keyState(row: ProviderRow): KeyState {
  if (row.key_ciphertext && row.key_nonce && row.key_tag && row.key_last4) {
    if (!opens(row)) return { state: 'unreadable', last4: row.key_last4 };
    const at = row.key_set_at instanceof Date ? row.key_set_at.toISOString() : row.key_set_at;
    return { state: 'saved', last4: row.key_last4, setAt: at ?? null };
  }
  return envKey(asProvider(row.provider)) ? { state: 'env' } : { state: 'missing' };
}

/** The key to call a provider with: saved (if it opens) before the environment's. Never logged, never returned to a screen. */
export function providerKey(row: ProviderRow): string | null {
  if (row.key_ciphertext && row.key_nonce && row.key_tag) {
    try {
      return openSecret(
        {
          ciphertext: row.key_ciphertext,
          nonce: row.key_nonce,
          tag: row.key_tag,
        },
        row.provider,
        parseSecretsKey(process.env.PLATFORM_SECRETS_KEY),
      );
    } catch {
      // The server key changed or is missing: fall back to the environment, and Control Room shows the key needs saving again.
    }
  }
  return envKey(asProvider(row.provider));
}

export function roleLists(raw: unknown): Partial<Record<Role, string[]>> {
  const out: Partial<Record<Role, string[]>> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const role of ROLES) {
    const list = (raw as Record<string, unknown>)[role];
    if (Array.isArray(list)) out[role] = list.map(String);
  }
  return out;
}
