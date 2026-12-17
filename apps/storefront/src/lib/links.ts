/**
 * Contact links of template 1 (design 5.4 "Phone-first"): a WhatsApp button with the product filled in, and call buttons.
 * Numbers are Sri Lankan; WhatsApp needs the international form without a plus.
 */
export function internationalNumber(raw: string | null | undefined): string | null {
  const digits = (raw ?? '').replace(/[^\d+]/g, '');
  if (!digits) return null;
  if (digits.startsWith('+94')) return digits.slice(1);
  if (digits.startsWith('94') && digits.length === 11) return digits;
  if (digits.startsWith('0') && digits.length === 10) return `94${digits.slice(1)}`;
  return /^\d{9,15}$/.test(digits.replace('+', '')) ? digits.replace('+', '') : null;
}

export function whatsappLink(number: string | null | undefined, text: string): string | null {
  const n = internationalNumber(number);
  if (!n) return null;
  return `https://wa.me/${n}?text=${encodeURIComponent(text.slice(0, 500))}`;
}

export function telLink(number: string | null | undefined): string | null {
  const digits = (number ?? '').replace(/[^\d+]/g, '');
  return digits.length >= 9 ? `tel:${digits}` : null;
}

/** Directions to the shop's address in the phone's map app. */
export function mapsLink(address: string | null | undefined): string | null {
  const a = (address ?? '').trim();
  return a ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a)}` : null;
}
