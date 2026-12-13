import { redirect } from 'next/navigation';
import { ecommercePath } from '@/lib/ecommerce-routes';

/**
 * CommerceBridge moved to the E-commerce menu in v2.66.0, one screen per old tab. Old links and bookmarks
 * (/company/commerce?tab=prices&connection=…) land on the matching screen with the rest of their query.
 */
export default async function OldCommercePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const q = await searchParams;
  const one = (k: string) => {
    const v = q[k];
    return Array.isArray(v) ? v[0] : v;
  };
  const rest: Record<string, string | undefined> = {};
  for (const k of Object.keys(q)) if (k !== 'tab') rest[k] = one(k);
  redirect(ecommercePath(one('tab'), rest));
}
