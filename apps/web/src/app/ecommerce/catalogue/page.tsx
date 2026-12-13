import { CommerceScreen, type CommerceQuery } from '../commerce-screen';

export const metadata = { title: 'Online catalogue' };

export default async function EcommerceCataloguePage({ searchParams }: { searchParams: Promise<CommerceQuery> }) {
  return <CommerceScreen screen="catalogue" query={await searchParams} />;
}
