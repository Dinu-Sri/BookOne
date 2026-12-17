import type { Metadata } from 'next';
import { ChatIcon, MailIcon, PhoneIcon, PinIcon } from '@/components/icons';
import { mapsLink, telLink, whatsappLink } from '@/lib/links';
import { openShop } from '@/lib/shop';
import { strings } from '@/templates/mobile-shop/strings';
import { str } from '@/templates/mobile-shop/theme';

export const metadata: Metadata = { title: 'Contact us' };

/** Contact (design 5.4): call, WhatsApp, email and directions buttons. */
export default async function ContactPage() {
  const open = await openShop();
  if (!open) return null;
  const { shop } = open;
  const t = strings();
  const tel = telLink(shop.contact.phone);
  const wa = whatsappLink(str(shop.settings, 'whatsappNumber'), t.whatsappHello(shop.displayName));
  const map = mapsLink(shop.contact.address);
  return (
    <div className="sh-narrow">
      <h1>{t.contact}</h1>
      {shop.contact.address ? <p className="sh-prose-line">{shop.contact.address}</p> : null}
      <div className="sh-contact">
        {tel ? (
          <a className="sh-btn sh-btn-block" href={tel}>
            <PhoneIcon size={20} /> {t.call} {shop.contact.phone}
          </a>
        ) : null}
        {wa ? (
          <a className="sh-btn sh-btn-block sh-btn-whatsapp" href={wa} target="_blank" rel="noopener noreferrer">
            <ChatIcon size={20} /> {t.whatsapp}
          </a>
        ) : null}
        {shop.contact.email ? (
          <a className="sh-btn sh-btn-block sh-btn-secondary" href={`mailto:${shop.contact.email}`}>
            <MailIcon size={20} /> {t.emailUs} {shop.contact.email}
          </a>
        ) : null}
        {map ? (
          <a className="sh-btn sh-btn-block sh-btn-secondary" href={map} target="_blank" rel="noopener noreferrer">
            <PinIcon size={20} /> {t.directions}
          </a>
        ) : null}
      </div>
    </div>
  );
}
