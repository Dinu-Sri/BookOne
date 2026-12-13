import { CommerceScreen, type CommerceQuery } from '../commerce-screen';

export const metadata = { title: 'Payments and delivery' };

export default async function EcommercePaymentsPage({ searchParams }: { searchParams: Promise<CommerceQuery> }) {
  return <CommerceScreen screen="payments" query={await searchParams} />;
}
