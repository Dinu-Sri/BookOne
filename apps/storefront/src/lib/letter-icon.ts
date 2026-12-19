/**
 * The browser icon a website shows until it has its own (Design → Logo and browser icon): the first letter or digit of the
 * shop name, in white or black, on a rounded square of the shop's main colour.
 */
const COLOR = /^#[0-9a-f]{6}$/i;

export function iconLetter(name: string): string {
  const ch = Array.from(name.normalize('NFC')).find((c) => /[\p{L}\p{N}]/u.test(c));
  return (ch ?? 'S').toLocaleUpperCase('en');
}

function onColor(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.36 ? '#111111' : '#ffffff';
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function letterIconSvg(name: string, color: string): string {
  const bg = COLOR.test(color) ? color.toLowerCase() : '#1f5fbf';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">` +
    `<rect width="64" height="64" rx="14" fill="${bg}"/>` +
    `<text x="32" y="33" text-anchor="middle" dominant-baseline="central" font-family="Poppins,Inter,Segoe UI,Arial,sans-serif" font-size="38" font-weight="700" fill="${onColor(bg)}">${esc(iconLetter(name))}</text>` +
    `</svg>`
  );
}
