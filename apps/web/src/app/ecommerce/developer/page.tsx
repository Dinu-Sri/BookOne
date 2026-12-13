import { CommerceScreen, type CommerceQuery } from '../commerce-screen';

export const metadata = { title: 'Developer API' };

export default async function EcommerceDeveloperPage({ searchParams }: { searchParams: Promise<CommerceQuery> }) {
  return <CommerceScreen screen="developer" query={await searchParams} />;
}
