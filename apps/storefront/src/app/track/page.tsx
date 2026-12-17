import type { Metadata } from 'next';
import { TrackForm } from '@/components/track-form';
import { openShop } from '@/lib/shop';
import { strings } from '@/templates/mobile-shop/strings';

export const metadata: Metadata = { title: 'Track order' };

export default async function TrackPage() {
  if (!(await openShop())) return null;
  return (
    <div className="sh-narrow">
      <h1>{strings().trackTitle}</h1>
      <TrackForm />
    </div>
  );
}
