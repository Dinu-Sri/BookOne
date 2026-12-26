import type { Metadata } from 'next';
import { CardPaymentResult } from '@/components/card-payment-result';
import { openShop } from '@/lib/shop';

export const metadata: Metadata = { title: 'Payment', robots: { index: false } };

/** Where PayHere sends the shopper back to. What it says comes from BookOne, never from the address. */
export default async function PaidPage({ searchParams }: { searchParams: Promise<{ stopped?: string }> }) {
  const open = await openShop();
  if (!open) return null;
  return (
    <div className="sh-narrow">
      <CardPaymentResult stopped={(await searchParams).stopped === '1'} shopName={open.shop.displayName} />
    </div>
  );
}
