import { CommerceScreen, type CommerceQuery } from './commerce-screen';

export const metadata = { title: 'E-commerce' };

export default async function EcommerceOverviewPage({ searchParams }: { searchParams: Promise<CommerceQuery> }) {
  return <CommerceScreen screen="overview" query={await searchParams} />;
}
