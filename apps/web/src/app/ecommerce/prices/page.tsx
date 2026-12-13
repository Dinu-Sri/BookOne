import { CommerceScreen, type CommerceQuery } from '../commerce-screen';

export const metadata = { title: 'Online prices' };

export default async function EcommercePricesPage({ searchParams }: { searchParams: Promise<CommerceQuery> }) {
  return <CommerceScreen screen="prices" query={await searchParams} />;
}
