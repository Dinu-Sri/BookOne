/** BookOne's legal pages live on the website (docs/changes/CHG-20261224-exempt-goods-and-legal-pages.md). One list for the whole app. */
export const LEGAL = {
  terms: { href: 'https://bookone.lk/terms/', label: 'Terms of Service' },
  privacy: { href: 'https://bookone.lk/privacy/', label: 'Privacy Policy' },
  cookies: { href: 'https://bookone.lk/cookies/', label: 'Cookie Policy' },
  refunds: { href: 'https://bookone.lk/refunds/', label: 'Billing and Refunds' },
} as const;

/** A legal page, in a new tab so that a half-filled form is not lost. */
export function LegalLink({ page }: { page: keyof typeof LEGAL }) {
  return (
    <a className="legal-link" href={LEGAL[page].href} target="_blank" rel="noopener">
      {LEGAL[page].label}
    </a>
  );
}
