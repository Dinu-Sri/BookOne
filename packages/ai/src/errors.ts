/** Provider failures, sorted into what the harness can do about them. */
export type ProviderErrorKind =
  | 'auth' // key missing, wrong or not allowed: try the next provider
  | 'rate_limit' // too many requests: retry once, then the next model
  | 'overloaded' // provider busy or down: retry once, then the next model
  | 'bad_request' // our request was wrong for this model: next model (another may accept it)
  | 'too_large' // the conversation is over the model's limit
  | 'network' // could not reach the provider
  | 'stream'; // the stream broke or reported an error mid-way

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly provider: string;

  constructor(provider: string, kind: ProviderErrorKind, message: string, opts: { status?: number; retryAfterMs?: number } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.provider = provider;
    this.kind = kind;
    this.status = opts.status;
    this.retryAfterMs = opts.retryAfterMs;
  }

  /** Worth one more try on the same model. */
  get retryable(): boolean {
    return this.kind === 'rate_limit' || this.kind === 'overloaded' || this.kind === 'network';
  }
}

export function kindForStatus(status: number): ProviderErrorKind {
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate_limit';
  if (status === 413) return 'too_large';
  if (status === 408 || status === 409 || status >= 500) return 'overloaded';
  return 'bad_request';
}

function retryAfter(headers: Headers): number | undefined {
  const raw = headers.get('retry-after');
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(raw);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : undefined;
}

/** Read a failed response into a ProviderError. The message keeps only the provider's own error text, never the request. */
export async function errorFromResponse(provider: string, res: Response): Promise<ProviderError> {
  let detail = '';
  try {
    const text = await res.text();
    try {
      const body = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
      detail = typeof body.error === 'string' ? body.error : (body.error?.message ?? body.message ?? '');
    } catch {
      detail = text.slice(0, 300);
    }
  } catch {
    detail = '';
  }
  return new ProviderError(provider, kindForStatus(res.status), `${provider} ${res.status}${detail ? `: ${detail.slice(0, 300)}` : ''}`, {
    status: res.status,
    retryAfterMs: retryAfter(res.headers),
  });
}

export function networkError(provider: string, cause: unknown): ProviderError {
  const text = cause instanceof Error ? cause.message : String(cause);
  return new ProviderError(provider, 'network', `${provider}: could not connect (${text.slice(0, 200)})`);
}
