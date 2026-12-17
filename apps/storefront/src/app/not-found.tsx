import Link from 'next/link';
import { strings } from '@/templates/mobile-shop/strings';

export default function NotFound() {
  const t = strings();
  return (
    <div className="sh-narrow sh-empty-box">
      <h1>{t.notFound}</h1>
      <Link className="sh-btn" href="/products">
        {t.continueShopping}
      </Link>
    </div>
  );
}
