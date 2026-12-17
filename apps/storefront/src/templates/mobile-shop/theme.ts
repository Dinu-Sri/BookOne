/**
 * Template 1's look from the website's settings (packages/commerce/src/site-builder.ts holds the schema the ERP's editor
 * uses). Values are checked again here: only #rrggbb colours and fonts from the fixed list reach the page.
 */
export const TEMPLATE_ID = 'mobile-shop';
export const FONTS: Record<string, string> = {
  Inter: 'Inter, "Segoe UI", system-ui, -apple-system, sans-serif',
  Poppins: 'Poppins, "Segoe UI", system-ui, -apple-system, sans-serif',
  Roboto: 'Roboto, "Segoe UI", system-ui, -apple-system, sans-serif',
  'Noto Sans': '"Noto Sans", "Noto Sans Sinhala", "Noto Sans Tamil", system-ui, sans-serif',
};

const COLOR = /^#[0-9a-f]{6}$/i;

export type Settings = Record<string, string | number | boolean>;

export function str(s: Settings, key: string, fallback = ''): string {
  const v = s[key];
  return typeof v === 'string' ? v : fallback;
}

export function bool(s: Settings, key: string, fallback = true): boolean {
  const v = s[key];
  return typeof v === 'boolean' ? v : fallback;
}

export function num(s: Settings, key: string, fallback: number, min: number, max: number): number {
  const v = s[key];
  return typeof v === 'number' && Number.isInteger(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

/** Text colour that reads on a background: dark on light colours, white on dark ones. */
export function onColor(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const x = c / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.4 ? '#111827' : '#ffffff';
}

export function themeVars(s: Settings): Record<string, string> {
  const primary = COLOR.test(str(s, 'primaryColor')) ? str(s, 'primaryColor').toLowerCase() : '#1f5fbf';
  const accent = COLOR.test(str(s, 'accentColor')) ? str(s, 'accentColor').toLowerCase() : '#f59e0b';
  const font = FONTS[str(s, 'font', 'Inter')] ?? FONTS.Inter!;
  return {
    '--shop-primary': primary,
    '--shop-on-primary': onColor(primary),
    '--shop-accent': accent,
    '--shop-on-accent': onColor(accent),
    '--shop-font': font,
  };
}
