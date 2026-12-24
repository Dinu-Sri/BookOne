import { redirect } from 'next/navigation';
import { TicketForm } from '@/components/support/ticket-form';
import { hubContext } from '@/lib/partner-hub-session';
import { answeredCompanies } from '@/lib/reseller-work';

export const metadata = { title: 'New ticket · Partner Hub' };
export const dynamic = 'force-dynamic';

/** A partner raises a ticket for a company it supports or bills: the company phoned, or the partner found something. */
export default async function HubNewTicketPage() {
  const ctx = await hubContext();
  if (!ctx) redirect('/login?from=/hub/tickets/new');
  if (!ctx.current || !ctx.user.twoFactor) redirect('/hub/tickets');
  const companies = (await answeredCompanies(ctx.current.partnerId)).map((c) => ({ value: c.tenantId, label: c.name }));
  if (companies.length === 0) redirect('/hub/tickets');
  return (
    <div className="hub-page">
      <TicketForm side="partner" base="/hub/tickets" companies={companies} partnerName={ctx.current.name} />
    </div>
  );
}
