/** The staff preview cookie (design section 8): host-only, http-only, and gone after the link's four hours. */
export const PREVIEW_PARAM = 'preview';
export const PREVIEW_MAX_AGE = 4 * 3600;

export function previewCookieName(production: boolean): string {
  return production ? '__Host-bookone-preview' : 'bookone-preview';
}

/** A token's shape only; the ERP checks the signature and the time. */
export function looksLikeToken(raw: string | null | undefined): raw is string {
  return typeof raw === 'string' && raw.length > 20 && raw.length <= 512 && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(raw);
}
