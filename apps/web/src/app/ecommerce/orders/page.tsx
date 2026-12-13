import { CommerceScreen, type CommerceQuery } from '../commerce-screen';

export const metadata = { title: 'Online orders' };

export default async function EcommerceOrdersPage({ searchParams }: { searchParams: Promise<CommerceQuery> }) {
  return <CommerceScreen screen="orders" query={await searchParams} />;
}
