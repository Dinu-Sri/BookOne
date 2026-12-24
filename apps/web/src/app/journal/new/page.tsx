import { redirect } from 'next/navigation';
import { journalFormData } from '@/app/actions/general-journal';
import { getTenantInfo } from '@/app/actions/workspace';
import { JournalEntryForm } from '@/components/journal/journal-entry-form';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';
import { sriLankaToday } from '@/lib/opening-stock-date';

export default async function NewJournalEntryPage() {
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/journal/new');
  }
  await assertScreenAccess('/journal', 'read');
  if (!jobCanWrite(tenant, 'Journal')) redirect('/journal');
  const { accounts, brands } = await journalFormData();
  return (
    <BookOneShell active="Journal" tenant={tenant}>
      <div className="workspace party-workspace">
        <JournalEntryForm accounts={accounts} brands={brands} today={sriLankaToday()} />
      </div>
    </BookOneShell>
  );
}
