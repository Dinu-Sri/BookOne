import { CommerceScreen, type CommerceQuery } from '../commerce-screen';

export const metadata = { title: 'Channels' };

export default async function EcommerceChannelsPage({ searchParams }: { searchParams: Promise<CommerceQuery> }) {
  return <CommerceScreen screen="channels" query={await searchParams} />;
}
